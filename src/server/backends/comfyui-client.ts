/**
 * Universal ComfyUI Protocol Client (HTTP/HTTPS direct or ephemeral SSH port-forward tunnel).
 * Connects to any standard ComfyUI instance (localhost:8188, LAN GPU node, 246:8188, etc.)
 * with zero dependency on any website wrapper.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fetch as undiciFetch } from 'undici';
import { ensurePrivateDir, resolvePluginDataDir, scrubSecrets } from '../state/file-lock.js';

export interface ComfyNodeBackendConfig {
  id: string;
  name: string;
  kind: 'comfyui-node';
  enabled: boolean;
  baseUrl: string;
  apiKey?: string;
  sshTunnel?: {
    target: string;
    remoteHost?: string;
    remotePort?: number;
  };
  tags?: string[];
}

export interface ProbedGpuTelemetry {
  online: boolean;
  name: string;
  arch?: string;
  vramTotalGb: number;
  vramUsedGb: number;
  vramFreeGb: number;
  comfyStatus: string;
  comfyVersion?: string;
  queueRunning: number;
  queuePending: number;
  endpoint: string;
  error?: string;
}

export interface ComfyExecutionArtifact {
  filename: string;
  subfolder: string;
  type: string;
  storageLocation?: 'google_drive' | 'local';
  localPath?: string;
  thumbPath?: string;
  openUrl?: string;
  driveFileId?: string;
  drivePath?: string;
  accountEmail?: string;
  sizeBytes?: number;
  mimeType: string;
  viewUrl: string;
}

export interface ComfyExecutionResult {
  promptId: string;
  backendId: string;
  backendName: string;
  status: 'succeeded' | 'failed';
  artifacts: ComfyExecutionArtifact[];
  primaryStorageLocation?: 'google_drive' | 'local';
  primaryOutputPath?: string;
  primaryThumbPath?: string;
  primaryOpenUrl?: string;
  primaryDriveFileId?: string;
  primaryDrivePath?: string;
  primaryAccountEmail?: string;
  primarySizeBytes?: number;
  primaryViewUrl?: string;
  rawOutputs?: Record<string, unknown>;
  error?: string;
}

const BYTES_PER_GB = 1024 ** 3;

interface ActiveSshTunnel {
  key: string;
  localPort: number;
  proc: ChildProcess;
  expiresAtMs: number;
}

const activeTunnels = new Map<string, ActiveSshTunnel>();

export function closeAllComfySshTunnels(): void {
  for (const entry of activeTunnels.values()) {
    try {
      entry.proc.kill('SIGKILL');
    } catch {
      // ignore
    }
  }
  activeTunnels.clear();
}

process.once('exit', closeAllComfySshTunnels);

async function allocateFreeLocalPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
    srv.on('error', reject);
  });
}

async function waitPortOpen(port: number, timeoutMs = 8_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const ok = await new Promise<boolean>((resolve) => {
      const sock = net.connect({ host: '127.0.0.1', port });
      sock.once('connect', () => {
        sock.destroy();
        resolve(true);
      });
      sock.once('error', () => {
        sock.destroy();
        resolve(false);
      });
    });
    if (ok) return true;
    await new Promise((r) => setTimeout(r, 150));
  }
  return false;
}

async function resolveEffectiveBaseUrl(
  backend: ComfyNodeBackendConfig,
  overrideRemotePort?: number,
): Promise<string> {
  const tunnel = backend.sshTunnel;
  if (!tunnel?.target?.trim()) {
    const clean = backend.baseUrl.replace(/\/+$/, '');
    if (overrideRemotePort) {
      const u = new URL(clean);
      u.port = String(overrideRemotePort);
      return u.toString().replace(/\/+$/, '');
    }
    return clean;
  }

  const remoteHost = tunnel.remoteHost?.trim() || '127.0.0.1';
  const remotePort = overrideRemotePort || tunnel.remotePort || 8188;
  const key = `${tunnel.target.trim()}->${remoteHost}:${remotePort}`;
  const existing = activeTunnels.get(key);
  if (existing && existing.proc.exitCode === null && existing.expiresAtMs > Date.now()) {
    existing.expiresAtMs = Date.now() + 10 * 60_000;
    return `http://127.0.0.1:${existing.localPort}`;
  }
  if (existing) {
    try {
      existing.proc.kill('SIGTERM');
    } catch {
      // ignore
    }
    activeTunnels.delete(key);
  }

  const localPort = await allocateFreeLocalPort();
  const proc = spawn(
    'ssh',
    [
      '-N',
      '-o',
      'BatchMode=yes',
      '-o',
      'ExitOnForwardFailure=yes',
      '-o',
      'ConnectTimeout=8',
      '-L',
      `127.0.0.1:${localPort}:${remoteHost}:${remotePort}`,
      tunnel.target.trim(),
    ],
    { stdio: 'ignore' },
  );
  proc.unref();

  const opened = await waitPortOpen(localPort, 8_000);
  if (!opened || proc.exitCode !== null) {
    try {
      proc.kill('SIGTERM');
    } catch {
      // ignore
    }
    throw new Error(`SSH 隧道连接本地后端 (${tunnel.target}) 端口 ${remotePort} 失败`);
  }

  activeTunnels.set(key, {
    key,
    localPort,
    proc,
    expiresAtMs: Date.now() + 10 * 60_000,
  });
  return `http://127.0.0.1:${localPort}`;
}

function buildHeaders(backend: ComfyNodeBackendConfig, extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(extra ?? {}),
  };
  if (backend.apiKey?.trim()) {
    headers.Authorization = `Bearer ${backend.apiKey.trim()}`;
  }
  return headers;
}

export function inferMimeFromFilename(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  if (ext === '.mp4') return 'video/mp4';
  if (ext === '.webm') return 'video/webm';
  if (ext === '.mov') return 'video/quicktime';
  if (ext === '.wav') return 'audio/wav';
  if (ext === '.mp3') return 'audio/mpeg';
  if (ext === '.flac') return 'audio/flac';
  return 'application/octet-stream';
}

export async function probeComfyNode(backend: ComfyNodeBackendConfig): Promise<ProbedGpuTelemetry> {
  try {
    const base = await resolveEffectiveBaseUrl(backend);
    const [statsRes, queueRes] = await Promise.all([
      undiciFetch(`${base}/system_stats`, {
        headers: buildHeaders(backend),
        signal: AbortSignal.timeout(7_000),
      }),
      undiciFetch(`${base}/queue`, {
        headers: buildHeaders(backend),
        signal: AbortSignal.timeout(7_000),
      }).catch(() => null),
    ]);

    if (!statsRes.ok) {
      return {
        online: false,
        name: backend.name,
        vramTotalGb: 0,
        vramUsedGb: 0,
        vramFreeGb: 0,
        comfyStatus: `HTTP ${statsRes.status}`,
        queueRunning: 0,
        queuePending: 0,
        endpoint: backend.baseUrl,
        error: `ComfyUI /system_stats 返回 HTTP ${statsRes.status}`,
      };
    }

    const stats = (await statsRes.json()) as {
      system?: { comfyui_version?: string };
      devices?: Array<{
        name?: string;
        type?: string;
        vram_total?: number;
        vram_free?: number;
      }>;
    };
    const queue = queueRes?.ok
      ? ((await queueRes.json()) as { queue_running?: unknown[]; queue_pending?: unknown[] })
      : {};

    const dev = stats.devices?.[0] ?? {};
    const totalGb = typeof dev.vram_total === 'number' ? Number((dev.vram_total / BYTES_PER_GB).toFixed(1)) : 0;
    const freeGb = typeof dev.vram_free === 'number' ? Number((dev.vram_free / BYTES_PER_GB).toFixed(1)) : 0;
    const usedGb = Number(Math.max(0, totalGb - freeGb).toFixed(1));
    const version = stats.system?.comfyui_version || 'online';
    const qRun = Array.isArray(queue.queue_running) ? queue.queue_running.length : 0;
    const qPend = Array.isArray(queue.queue_pending) ? queue.queue_pending.length : 0;

    return {
      online: true,
      name: dev.name ? `${backend.name} · ${dev.name}` : backend.name,
      arch: dev.type?.toUpperCase(),
      vramTotalGb: totalGb,
      vramUsedGb: usedGb,
      vramFreeGb: freeGb,
      comfyVersion: version,
      comfyStatus: `ComfyUI v${version} (运行:${qRun} 排队:${qPend})`,
      queueRunning: qRun,
      queuePending: qPend,
      endpoint: backend.baseUrl,
    };
  } catch (err) {
    return {
      online: false,
      name: backend.name,
      vramTotalGb: 0,
      vramUsedGb: 0,
      vramFreeGb: 0,
      comfyStatus: 'offline',
      queueRunning: 0,
      queuePending: 0,
      endpoint: backend.baseUrl,
      error: scrubSecrets(err instanceof Error ? err.message : String(err)),
    };
  }
}

export async function freeComfyNodeVram(backend: ComfyNodeBackendConfig): Promise<void> {
  const base = await resolveEffectiveBaseUrl(backend);
  const res = await undiciFetch(`${base}/free`, {
    method: 'POST',
    headers: buildHeaders(backend, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ unload_models: true, free_memory: true }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    throw new Error(`释放 ${backend.name} 显存失败 (HTTP ${res.status})`);
  }
}

export function extractArtifactsFromComfyHistory(
  historyEntry: Record<string, unknown>,
  viewBaseUrl: string,
): ComfyExecutionArtifact[] {
  const outputs = (historyEntry.outputs as Record<string, Record<string, unknown>> | undefined) || {};
  const artifacts: ComfyExecutionArtifact[] = [];
  for (const nodeOut of Object.values(outputs)) {
    for (const key of ['images', 'gifs', 'videos', 'audio']) {
      const arr = nodeOut[key];
      if (!Array.isArray(arr)) continue;
      for (const item of arr) {
        if (!item || typeof item !== 'object') continue;
        const rec = item as Record<string, unknown>;
        const filename = typeof rec.filename === 'string' ? rec.filename : '';
        if (!filename) continue;
        const subfolder = typeof rec.subfolder === 'string' ? rec.subfolder : '';
        const type = typeof rec.type === 'string' ? rec.type : 'output';
        const qs = new URLSearchParams({ filename, subfolder, type }).toString();
        artifacts.push({
          filename,
          subfolder,
          type,
          mimeType: inferMimeFromFilename(filename),
          viewUrl: `${viewBaseUrl}/view?${qs}`,
        });
      }
    }

    // Support OBVPM H3ResultPreview (`ui.h3_result`: `[{ clip: "proj/clip_00001.mp4", ... }]`)
    const h3Res = nodeOut.h3_result;
    if (Array.isArray(h3Res)) {
      for (const item of h3Res) {
        if (!item || typeof item !== 'object') continue;
        const clipRel = typeof (item as Record<string, unknown>).clip === 'string'
          ? String((item as Record<string, unknown>).clip).replace(/^\/+/, '')
          : '';
        if (!clipRel) continue;
        const slashIdx = clipRel.lastIndexOf('/');
        const subfolder = slashIdx >= 0 ? clipRel.slice(0, slashIdx) : '';
        const filename = slashIdx >= 0 ? clipRel.slice(slashIdx + 1) : clipRel;
        if (!filename) continue;
        const qs = new URLSearchParams({ filename, subfolder, type: 'output' }).toString();
        artifacts.push({
          filename,
          subfolder,
          type: 'output',
          mimeType: inferMimeFromFilename(filename),
          viewUrl: `${viewBaseUrl}/view?${qs}`,
        });
      }
    }
  }
  return artifacts;
}

export async function uploadImageToComfyNode(
  backend: ComfyNodeBackendConfig,
  localFilePath: string,
  targetFilename?: string,
): Promise<string> {
  const base = await resolveEffectiveBaseUrl(backend);
  const bytes = await fs.readFile(localFilePath);
  const name = targetFilename || path.basename(localFilePath);
  const boundary = `----DirectorComfyUpload${crypto.randomBytes(8).toString('hex')}`;
  const head = Buffer.from(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="image"; filename="${name}"\r\n` +
      `Content-Type: ${inferMimeFromFilename(name)}\r\n\r\n`,
    'utf-8',
  );
  const tail = Buffer.from(
    `\r\n--${boundary}\r\nContent-Disposition: form-data; name="overwrite"\r\n\r\ntrue\r\n--${boundary}--\r\n`,
    'utf-8',
  );
  const res = await undiciFetch(`${base}/upload/image`, {
    method: 'POST',
    headers: buildHeaders(backend, { 'Content-Type': `multipart/form-data; boundary=${boundary}` }),
    body: Buffer.concat([head, bytes, tail]),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    throw new Error(`上传图像至 ${backend.name} 失败 (HTTP ${res.status})`);
  }
  const parsed = (await res.json()) as { name?: string };
  return parsed.name || name;
}

export async function executeWorkflowOnComfyNode(
  backend: ComfyNodeBackendConfig,
  workflowGraph: Record<string, Record<string, unknown>>,
  options?: {
    timeoutMs?: number;
    pollIntervalMs?: number;
    downloadOutputs?: boolean;
    onProgress?: (pct: number, stage: string) => void;
  },
): Promise<ComfyExecutionResult> {
  const base = await resolveEffectiveBaseUrl(backend);

  // Check if this is a VoxCPM2 TTS graph and whether ComfyUI natively hosts VoxCPM2UltimateClone
  const voxNode = Object.values(workflowGraph).find(
    (n) => n && typeof n === 'object' && n.class_type === 'VoxCPM2UltimateClone',
  );
  if (voxNode) {
    let hasNativeNode = true;
    try {
      const objRes = await undiciFetch(`${base}/object_info/VoxCPM2UltimateClone`, {
        headers: buildHeaders(backend),
        signal: AbortSignal.timeout(6_000),
      });
      if (objRes.ok) {
        const objBody = (await objRes.json()) as Record<string, unknown>;
        hasNativeNode = Boolean(objBody.VoxCPM2UltimateClone);
      }
    } catch {
      hasNativeNode = true;
    }

    if (!hasNativeNode) {
      const voxIn = ((voxNode.inputs as Record<string, unknown> | undefined) || {});
      const voxBase =
        process.env.VOXCPM2_BASE_URL?.trim().replace(/\/+$/, '') ||
        (await resolveEffectiveBaseUrl(backend, 8195));
      const promptId = `vox-${crypto.randomUUID().slice(0, 12)}`;
      const outFmt = String(voxIn.output_format ?? 'wav').toLowerCase() === 'mp3' ? 'mp3' : 'wav';
      options?.onProgress?.(25, `正在调用 ${backend.name} VoxCPM2 48kHz 语音合成 (:8195)...`);

      const ttsRes = await undiciFetch(`${voxBase}/v1/ultimate-clone`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: String(voxIn.text ?? ''),
          ref_audio_path: String(voxIn.ref_audio ?? '').trim() || null,
          prompt_text: String(voxIn.prompt_text ?? '').trim() || null,
          auto_asr: true,
          clone_mode: String(voxIn.clone_mode ?? 'voice_design'),
          control_instruction: String(voxIn.control_instruction ?? '').trim() || null,
          cfg_value: Number(voxIn.cfg_value ?? 2.2),
          inference_timesteps: Number(voxIn.inference_timesteps ?? 20),
          denoise: Boolean(voxIn.denoise ?? false),
          normalize: voxIn.normalize !== false,
          seed: typeof voxIn.seed === 'number' ? voxIn.seed : null,
          output_format: outFmt,
        }),
        signal: AbortSignal.timeout(options?.timeoutMs ?? 180_000),
      });

      if (!ttsRes.ok) {
        const errBody = await ttsRes.text().catch(() => '');
        throw new Error(`VoxCPM2 (:8195) 合成失败 (${ttsRes.status}): ${scrubSecrets(errBody.slice(0, 220))}`);
      }

      const audioBuf = Buffer.from(await ttsRes.arrayBuffer());
      const outDir = await ensurePrivateDir(path.join(resolvePluginDataDir(), 'workspace', 'outputs'), 0o700);
      const prefix = String(voxIn.filename_prefix ?? 'voxcpm2').replace(/[^A-Za-z0-9._-]+/g, '_');
      const filename = `${prefix}_${promptId.slice(0, 8)}.${outFmt}`;
      const localFile = path.join(outDir, filename);
      await fs.writeFile(localFile, audioBuf);

      const artifact: ComfyExecutionArtifact = {
        filename,
        subfolder: '',
        type: 'output',
        storageLocation: 'local',
        localPath: localFile,
        openUrl: localFile,
        sizeBytes: audioBuf.byteLength,
        mimeType: outFmt === 'mp3' ? 'audio/mpeg' : 'audio/wav',
        viewUrl: localFile,
      };
      options?.onProgress?.(100, 'VoxCPM2 48kHz 角色干声合成完成');
      return {
        promptId,
        backendId: backend.id,
        backendName: `${backend.name} · VoxCPM2`,
        status: 'succeeded',
        artifacts: [artifact],
        primaryStorageLocation: 'local',
        primaryOutputPath: localFile,
        primaryOpenUrl: localFile,
        primarySizeBytes: audioBuf.byteLength,
        primaryViewUrl: localFile,
      };
    }
  }

  const clientId = `ds-${crypto.randomUUID()}`;
  const submitRes = await undiciFetch(`${base}/prompt`, {
    method: 'POST',
    headers: buildHeaders(backend, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ prompt: workflowGraph, client_id: clientId }),
    signal: AbortSignal.timeout(30_000),
  });

  const submitText = await submitRes.text();
  if (!submitRes.ok) {
    throw new Error(`提交工作流至 ${backend.name} 失败 (${submitRes.status}): ${scrubSecrets(submitText.slice(0, 240))}`);
  }
  const submitJson = JSON.parse(submitText || '{}') as { prompt_id?: string; error?: unknown };
  const promptId = submitJson.prompt_id;
  if (!promptId) {
    throw new Error(`${backend.name} /prompt 未返回 prompt_id`);
  }

  options?.onProgress?.(15, `已提交至 ${backend.name} (${promptId})`);

  const timeoutMs = options?.timeoutMs ?? 45 * 60_000;
  const pollMs = options?.pollIntervalMs ?? 1200;
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const histRes = await undiciFetch(`${base}/history/${encodeURIComponent(promptId)}`, {
      headers: buildHeaders(backend),
      signal: AbortSignal.timeout(15_000),
    });
    if (histRes.ok) {
      const histAll = (await histRes.json()) as Record<string, Record<string, unknown>>;
      const entry = histAll[promptId];
      if (entry) {
        const statusObj = (entry.status as Record<string, unknown> | undefined) || {};
        if (statusObj.status_str === 'error') {
          return {
            promptId,
            backendId: backend.id,
            backendName: backend.name,
            status: 'failed',
            artifacts: [],
            error: `ComfyUI 执行报错: ${JSON.stringify(statusObj.messages ?? 'error').slice(0, 240)}`,
          };
        }

        const artifacts = extractArtifactsFromComfyHistory(entry, base);
        if (options?.downloadOutputs !== false && artifacts.length > 0) {
          const outDir = await ensurePrivateDir(path.join(resolvePluginDataDir(), 'workspace', 'outputs'), 0o700);
          for (const art of artifacts) {
            try {
              const dl = await undiciFetch(art.viewUrl, {
                headers: buildHeaders(backend),
                signal: AbortSignal.timeout(90_000),
              });
              if (dl.ok) {
                const buf = Buffer.from(await dl.arrayBuffer());
                const localFile = path.join(outDir, `${promptId.slice(0, 8)}_${path.basename(art.filename)}`);
                await fs.writeFile(localFile, buf);
                art.localPath = localFile;
                art.storageLocation = 'local';
                art.openUrl = localFile;
                art.sizeBytes = buf.byteLength;
              }
            } catch {
              // keep remote viewUrl even if local cache write fails
            }
          }
        }

        options?.onProgress?.(100, '渲染完成');
        return {
          promptId,
          backendId: backend.id,
          backendName: backend.name,
          status: 'succeeded',
          artifacts,
          primaryStorageLocation: 'local',
          primaryOutputPath: artifacts[0]?.localPath,
          primaryOpenUrl: artifacts[0]?.openUrl || artifacts[0]?.localPath || artifacts[0]?.viewUrl,
          primarySizeBytes: artifacts[0]?.sizeBytes,
          primaryViewUrl: artifacts[0]?.localPath || artifacts[0]?.viewUrl,
          rawOutputs: (entry.outputs as Record<string, unknown>) || {},
        };
      }
    }
    await new Promise((r) => setTimeout(r, pollMs));
  }

  throw new Error(`等待 ${backend.name} 渲染超时 (${Math.round(timeoutMs / 1000)}s, promptId=${promptId})`);
}
