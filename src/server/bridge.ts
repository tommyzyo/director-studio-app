/**
 * Multi-transport bridge client:
 *  - Optional Director Studio Server Adapter (SSH Agent CLI or HTTPS Bearer API)
 *  - Local workspace & ComfyUI HTTP media preview proxy (<= 1.5 MiB data URLs under strict CSP)
 *  - Persisted UI cockpit settings
 */

import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Agent, fetch as undiciFetch } from 'undici';

const execFileAsync = promisify(execFile);
import { z } from 'zod';
import type { StudioApiBackendConfig } from './backends/backend-registry.js';
import { backendRegistry } from './backends/backend-registry.js';
import { inferMimeFromFilename } from './backends/comfyui-client.js';
import { colabEngine } from './colab/colab-engine.js';
import { handleDemoRequest, renderDemoPreviewSvg, type DemoHttpMethod } from './demo-data.js';

export type TransportMode = 'colab' | 'comfyui' | 'ssh' | 'http' | 'demo';
export type StudioTab = 'compute' | 'requests' | 'assets' | 'timeline' | 'workflows' | 'settings';
export type HttpMethod = DemoHttpMethod;

export interface StudioConnectionInfo {
  mode: TransportMode;
  label: string;
  endpoint?: string;
  webBaseUrl?: string;
  authenticated?: boolean;
  routingPolicy?: string;
  activeBackendId?: string;
}

export interface StudioSettings {
  webBaseUrl: string;
  autoRefreshSec: number;
  defaultTab: StudioTab;
}

export interface BridgeResponse<T = unknown> {
  status: number;
  body: T;
}

export interface MediaPreviewPayload {
  dataUrl?: string;
  chunkBase64?: string;
  chunkIndex?: number;
  totalChunks?: number;
  mimeType?: string;
  bytes?: number;
  error?: string;
}

const MAX_MEDIA_BYTES = 1_572_864; // 1.5 MiB external fetch cap
// Antigravity's Go language_server truncates single MCP tool responses > ~100 KB ("The output was large..."),
// stripping structuredContent. Keep single-shot inline preview binaries <= 48 KiB (~64 KB base64).
const SAFE_INLINE_PREVIEW_BYTES = 48 * 1024;
const HD_CHUNK_BASE64_CHARS = 48_000;
const DEFAULT_TIMEOUT_MS = 30_000;
const SSH_MAX_CONCURRENT = 3;
const SSH_RETRY_DELAY_MS = 250;
const SSH_TRANSIENT_RESET_RE = /kex_exchange_identification|Connection reset by peer/i;
const DEFAULT_REMOTE_NODE = '/opt/openmausbot/node/bin/node';
const DEFAULT_REMOTE_AGENT_CLI = '/opt/director-studio/agent-client/call-agent-api.mjs';

const SettingsSchema = z.object({
  webBaseUrl: z.string().default(''),
  autoRefreshSec: z.number().int().min(0).max(3600).default(15),
  defaultTab: z.enum(['compute', 'requests', 'assets', 'timeline', 'workflows', 'settings']).default('compute'),
});

const caAgentCache = new Map<string, Agent>();

export function getDataDir(): string {
  const envDir = process.env.DIRECTOR_STUDIO_APP_DATA_DIR?.trim();
  if (envDir) return path.resolve(envDir);
  return path.join(os.homedir(), '.director-studio-app');
}

function getSettingsPath(): string {
  return path.join(getDataDir(), 'settings.json');
}

function getDefaultWebBaseUrl(): string {
  const webUrl = process.env.DIRECTOR_WEB_URL?.trim();
  if (webUrl) return webUrl.replace(/\/+$/, '');
  const baseUrl = process.env.STUDIO_BASE_URL?.trim();
  if (baseUrl) return baseUrl.replace(/\/+$/, '');
  return '';
}

export function getTransportMode(): TransportMode {
  if (process.env.DIRECTOR_STUDIO_MODE?.trim().toLowerCase() === 'demo') return 'demo';
  if (process.env.DIRECTOR_SSH_TARGET?.trim()) return 'ssh';
  if (process.env.STUDIO_BASE_URL?.trim() && process.env.STUDIO_API_KEY?.trim()) return 'http';
  if (process.env.COMFYUI_BASE_URL?.trim()) return 'comfyui';
  return 'colab';
}

/**
 * Determine whether the server should proxy whole-workspace reads directly to an active
 * `studio-api` adapter (e.g. legacy env passthrough or pinned `studio-api` backend),
 * versus serving from Director Studio's standalone Colab-first local workspace.
 */
export async function resolveActiveStudioApiAdapter(): Promise<StudioApiBackendConfig | null> {
  if (backendRegistry.isExplicitDemoMode()) return null;
  const reg = await backendRegistry.getState();
  if (backendRegistry.hasEnvStudioPassthrough(reg.persistedExists, reg)) {
    const envBackend = reg.backends.find(
      (b): b is StudioApiBackendConfig => b.kind === 'studio-api' && b.enabled,
    );
    return envBackend ?? null;
  }
  if (reg.routingPolicy === 'pinned_backend' && reg.pinnedBackendId) {
    const pinned = reg.backends.find(
      (b): b is StudioApiBackendConfig =>
        b.id === reg.pinnedBackendId && b.kind === 'studio-api' && b.enabled,
    );
    return pinned ?? null;
  }
  return null;
}

export async function loadSettings(): Promise<StudioSettings> {
  const defaults: StudioSettings = {
    webBaseUrl: getDefaultWebBaseUrl(),
    autoRefreshSec: 15,
    defaultTab: 'compute',
  };

  try {
    const raw = await fs.readFile(getSettingsPath(), 'utf-8');
    const parsed = SettingsSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return defaults;
    return {
      webBaseUrl: parsed.data.webBaseUrl || defaults.webBaseUrl,
      autoRefreshSec: parsed.data.autoRefreshSec,
      defaultTab: parsed.data.defaultTab,
    };
  } catch {
    return defaults;
  }
}

export async function saveSettings(partial: Partial<StudioSettings>): Promise<StudioSettings> {
  const current = await loadSettings();
  const next = SettingsSchema.parse({
    webBaseUrl: typeof partial.webBaseUrl === 'string' ? partial.webBaseUrl.trim().replace(/\/+$/, '') : current.webBaseUrl,
    autoRefreshSec: typeof partial.autoRefreshSec === 'number' ? partial.autoRefreshSec : current.autoRefreshSec,
    defaultTab: partial.defaultTab ?? current.defaultTab,
  });

  const filePath = getSettingsPath();
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, `${JSON.stringify(next, null, 2)}\n`, { encoding: 'utf-8', mode: 0o600 });
  return next;
}

export async function getConnectionInfo(): Promise<StudioConnectionInfo> {
  const settings = await loadSettings();
  const defaultWeb = settings.webBaseUrl || getDefaultWebBaseUrl() || undefined;

  if (backendRegistry.isExplicitDemoMode()) {
    return {
      mode: 'demo',
      label: 'Demo Sandbox',
      webBaseUrl: defaultWeb,
      authenticated: false,
      routingPolicy: 'dry_run',
    };
  }

  const studioAdapter = await resolveActiveStudioApiAdapter();
  if (studioAdapter) {
    if (studioAdapter.transport === 'ssh') {
      const target = studioAdapter.sshTarget ?? '';
      return {
        mode: 'ssh',
        label: 'Studio SSH Adapter',
        endpoint: target.includes('@') ? target.split('@').pop() : target,
        webBaseUrl: defaultWeb ?? studioAdapter.webBaseUrl,
        authenticated: true,
        activeBackendId: studioAdapter.id,
      };
    }
    return {
      mode: 'http',
      label: 'Studio HTTPS Adapter',
      endpoint: studioAdapter.baseUrl,
      webBaseUrl: defaultWeb ?? studioAdapter.webBaseUrl ?? studioAdapter.baseUrl,
      authenticated: true,
      activeBackendId: studioAdapter.id,
    };
  }

  const reg = await backendRegistry.getState();
  if (reg.routingPolicy === 'pinned_backend' && reg.pinnedBackendId) {
    const pinned = reg.backends.find((b) => b.id === reg.pinnedBackendId && b.enabled);
    if (pinned && pinned.kind === 'comfyui-node') {
      return {
        mode: 'comfyui',
        label: `ComfyUI · ${pinned.name}`,
        endpoint: pinned.baseUrl,
        webBaseUrl: defaultWeb,
        authenticated: true,
        routingPolicy: reg.routingPolicy,
        activeBackendId: pinned.id,
      };
    }
  }

  const [accounts, sessions] = await Promise.all([
    colabEngine.listAccounts(),
    colabEngine.listSessions(),
  ]);
  const liveCount = sessions.filter((s) => s.status === 'running').length;

  return {
    mode: 'colab',
    label:
      liveCount > 0
        ? `Colab Cloud (${liveCount} GPU)`
        : accounts.length > 0
          ? `Colab Cloud (${accounts.length} Acct)`
          : 'Colab Cloud Standalone',
    endpoint: 'colab.research.google.com',
    webBaseUrl: defaultWeb,
    authenticated: accounts.length > 0,
    routingPolicy: reg.routingPolicy,
    activeBackendId: 'colab-cloud',
  };
}

function getHttpDispatcher(caBundlePath?: string): Agent | undefined {
  const caPath = caBundlePath?.trim() || process.env.STUDIO_CA_BUNDLE?.trim();
  if (!caPath) return undefined;
  const cached = caAgentCache.get(caPath);
  if (cached) return cached;
  const ca = fsSync.readFileSync(caPath, 'utf-8');
  const agent = new Agent({ connect: { ca } });
  caAgentCache.set(caPath, agent);
  return agent;
}

function quoteRemoteArg(arg: string): string {
  // `&` (command separator) and `?` (glob) must NOT be in the bare-safe set.
  if (/^[A-Za-z0-9_./:=,+%-]+$/.test(arg)) return arg;
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}

function parseSshJsonOutput(stdout: string): BridgeResponse {
  const trimmed = stdout.trim();
  if (!trimmed) {
    throw new Error('SSH bridge returned empty output');
  }
  try {
    const parsed = JSON.parse(trimmed) as { status?: number; body?: unknown };
    if (typeof parsed === 'object' && parsed !== null && 'status' in parsed) {
      return { status: Number(parsed.status ?? 200), body: parsed.body };
    }
    return { status: 200, body: parsed };
  } catch {
    const lines = trimmed.split(/\r?\n/).reverse();
    for (const line of lines) {
      const candidate = line.trim();
      if (!candidate.startsWith('{')) continue;
      try {
        const parsed = JSON.parse(candidate) as { status?: number; body?: unknown };
        if (typeof parsed === 'object' && parsed !== null && 'status' in parsed) {
          return { status: Number(parsed.status ?? 200), body: parsed.body };
        }
        return { status: 200, body: parsed };
      } catch {
        // continue scanning
      }
    }
    throw new Error(`Invalid JSON from SSH bridge: ${trimmed.slice(0, 200)}`);
  }
}

class AsyncSemaphore {
  private active = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(private readonly maxConcurrent: number) {}

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.maxConcurrent) {
      await new Promise<void>((resolve) => this.waiters.push(resolve));
    }
    this.active += 1;
    try {
      return await fn();
    } finally {
      this.active -= 1;
      const next = this.waiters.shift();
      if (next) next();
    }
  }
}

const sshSemaphore = new AsyncSemaphore(SSH_MAX_CONCURRENT);

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function callViaSshOnce(
  sshCfg: { target: string; remoteNode?: string; remoteAgentCli?: string },
  method: HttpMethod,
  pathname: string,
  operation: string,
  body?: unknown,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<BridgeResponse> {
  const target = sshCfg.target.trim();
  if (!target) {
    throw new Error('SSH target is not configured');
  }
  const remoteNode = sshCfg.remoteNode?.trim() || process.env.DIRECTOR_REMOTE_NODE?.trim() || DEFAULT_REMOTE_NODE;
  const remoteAgentCli =
    sshCfg.remoteAgentCli?.trim() || process.env.DIRECTOR_REMOTE_AGENT_CLI?.trim() || DEFAULT_REMOTE_AGENT_CLI;
  const hasBody = body !== undefined && method !== 'GET';

  const remoteCmdArgs = [
    quoteRemoteArg(remoteNode),
    quoteRemoteArg(remoteAgentCli),
    quoteRemoteArg(method),
    quoteRemoteArg(pathname),
    quoteRemoteArg(operation),
    ...(hasBody ? ['--stdin'] : []),
  ];

  const controlMasterArgs =
    process.platform === 'win32'
      ? []
      : ['-o', 'ControlMaster=auto', '-o', 'ControlPersist=120', '-o', 'ControlPath=/tmp/ds-ssh-%h-%p-%r'];

  const sshArgs = [
    '-o',
    'BatchMode=yes',
    '-o',
    'ConnectTimeout=10',
    ...controlMasterArgs,
    target,
    ...remoteCmdArgs,
  ];

  return sshSemaphore.run(
    () =>
      new Promise<BridgeResponse>((resolve, reject) => {
        const child = spawn('ssh', sshArgs, { stdio: ['pipe', 'pipe', 'pipe'] });
        const stdoutChunks: Buffer[] = [];
        const stderrChunks: Buffer[] = [];
        let settled = false;

        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          child.kill('SIGTERM');
          reject(new Error(`SSH bridge timed out after ${timeoutMs}ms (${method} ${pathname})`));
        }, timeoutMs);

        child.stdout.on('data', (chunk: Buffer) => stdoutChunks.push(chunk));
        child.stderr.on('data', (chunk: Buffer) => stderrChunks.push(chunk));

        child.on('error', (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(new Error(`SSH spawn failed: ${err.message}`));
        });

        child.on('close', (code) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          const stdout = Buffer.concat(stdoutChunks).toString('utf-8');
          const stderr = Buffer.concat(stderrChunks).toString('utf-8').trim();
          if (code !== 0 && !stdout.trim()) {
            reject(new Error(`SSH exited with code ${code}: ${stderr || 'no stderr'}`));
            return;
          }
          try {
            resolve(parseSshJsonOutput(stdout));
          } catch (err) {
            reject(new Error(`${(err as Error).message}${stderr ? ` (stderr: ${stderr.slice(0, 200)})` : ''}`));
          }
        });

        child.stdin.on('error', () => {});
        if (hasBody) {
          child.stdin.write(JSON.stringify(body));
        }
        child.stdin.end();
      }),
  );
}

async function callViaSsh(
  sshCfg: { target: string; remoteNode?: string; remoteAgentCli?: string },
  method: HttpMethod,
  pathname: string,
  operation: string,
  body?: unknown,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<BridgeResponse> {
  try {
    return await callViaSshOnce(sshCfg, method, pathname, operation, body, timeoutMs);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!SSH_TRANSIENT_RESET_RE.test(msg)) {
      throw err;
    }
    await delay(SSH_RETRY_DELAY_MS);
    return callViaSshOnce(sshCfg, method, pathname, operation, body, timeoutMs);
  }
}

export function mapWorkspacePathToStudioV1(pathnameWithQuery: string): {
  primaryPath: string;
  fallbackPath: string | null;
  isWorkspaceResource: boolean;
} {
  const qIndex = pathnameWithQuery.indexOf('?');
  const pathname = qIndex >= 0 ? pathnameWithQuery.slice(0, qIndex) : pathnameWithQuery;
  const search = qIndex >= 0 ? pathnameWithQuery.slice(qIndex) : '';

  if (pathname.startsWith('/api/personal/workspace/studio/')) {
    const suffix = pathname.slice('/api/personal/workspace/studio/'.length);
    return {
      primaryPath: `/api/studio/v1/${suffix}${search}`,
      fallbackPath: null,
      isWorkspaceResource: false,
    };
  }

  if (pathname.startsWith('/api/personal/workspace/runcomfy/')) {
    const suffix = pathname.slice('/api/personal/workspace/runcomfy/'.length);
    return {
      primaryPath: `/api/studio/v1/${suffix}${search}`,
      fallbackPath: null,
      isWorkspaceResource: false,
    };
  }

  const wsMatch = pathname.match(/^\/api\/personal\/workspace\/(assets|tasks|templates|bootstrap)(\/.*)?$/);
  if (wsMatch) {
    const resource = wsMatch[1];
    const rest = wsMatch[2] ?? '';
    return {
      primaryPath: `/api/studio/v1/${resource}${rest}${search}`,
      fallbackPath: `${pathname}${search}`,
      isWorkspaceResource: true,
    };
  }

  return {
    primaryPath: pathnameWithQuery,
    fallbackPath: null,
    isWorkspaceResource: false,
  };
}

async function fetchJsonHttp(
  url: string,
  method: HttpMethod,
  apiKey: string,
  body: unknown,
  timeoutMs: number,
  caBundle?: string,
): Promise<BridgeResponse> {
  const dispatcher = getHttpDispatcher(caBundle);
  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    Accept: 'application/json',
  };
  let serializedBody: string | undefined;
  if (body !== undefined && method !== 'GET') {
    headers['Content-Type'] = 'application/json';
    serializedBody = JSON.stringify(body);
  }

  const res = await undiciFetch(url, {
    method,
    headers,
    body: serializedBody,
    dispatcher,
    signal: AbortSignal.timeout(timeoutMs),
  });

  const text = await res.text();
  let parsed: unknown = null;
  if (text.trim()) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { raw: text };
    }
  }
  return { status: res.status, body: parsed };
}

async function callViaHttp(
  httpCfg: { baseUrl: string; apiKey: string; caBundle?: string },
  method: HttpMethod,
  pathname: string,
  body?: unknown,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<BridgeResponse> {
  const baseUrl = httpCfg.baseUrl.trim().replace(/\/+$/, '');
  const apiKey = httpCfg.apiKey.trim();
  if (!baseUrl || !apiKey) {
    throw new Error('baseUrl and apiKey are required for Studio HTTPS adapter');
  }

  const mapped = mapWorkspacePathToStudioV1(pathname);
  const primaryRes = await fetchJsonHttp(`${baseUrl}${mapped.primaryPath}`, method, apiKey, body, timeoutMs, httpCfg.caBundle);

  if ((primaryRes.status === 404 || primaryRes.status === 405 || primaryRes.status === 501) && mapped.fallbackPath) {
    const fallbackRes = await fetchJsonHttp(`${baseUrl}${mapped.fallbackPath}`, method, apiKey, body, timeoutMs, httpCfg.caBundle);
    if (fallbackRes.status === 404 && method === 'GET' && mapped.isWorkspaceResource) {
      return {
        status: 200,
        body: { fallback: true, assets: [], tasks: [], templates: [], items: [] },
      };
    }
    return fallbackRes;
  }

  return primaryRes;
}

export async function callStudioAdapter<T = unknown>(
  adapter: StudioApiBackendConfig,
  method: HttpMethod,
  pathname: string,
  operation = method === 'GET' ? 'project.read' : 'workflow.save',
  body?: unknown,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<BridgeResponse<T>> {
  if (adapter.transport === 'ssh') {
    return (await callViaSsh(
      {
        target: adapter.sshTarget || '',
        remoteNode: adapter.remoteNode,
        remoteAgentCli: adapter.remoteAgentCli,
      },
      method,
      pathname,
      operation,
      body,
      timeoutMs,
    )) as BridgeResponse<T>;
  }
  return (await callViaHttp(
    {
      baseUrl: adapter.baseUrl || '',
      apiKey: adapter.apiKey || '',
      caBundle: adapter.caBundle,
    },
    method,
    pathname,
    body,
    timeoutMs,
  )) as BridgeResponse<T>;
}

export async function callStudio<T = unknown>(
  method: HttpMethod,
  pathname: string,
  operation = method === 'GET' ? 'project.read' : 'workflow.save',
  body?: unknown,
  options?: { timeoutMs?: number; adapter?: StudioApiBackendConfig },
): Promise<BridgeResponse<T>> {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  if (options?.adapter) {
    return callStudioAdapter<T>(options.adapter, method, pathname, operation, body, timeoutMs);
  }

  const activeAdapter = await resolveActiveStudioApiAdapter();
  if (activeAdapter) {
    return callStudioAdapter<T>(activeAdapter, method, pathname, operation, body, timeoutMs);
  }

  return handleDemoRequest(method, pathname, body) as BridgeResponse<T>;
}

export async function fetchMediaPreviewDataUrl(
  mediaPathOrUrl: string,
  options?: { hd?: boolean; chunkIndex?: number },
): Promise<MediaPreviewPayload> {
  const trimmed = mediaPathOrUrl.trim();
  if (!trimmed) {
    return { error: 'Empty media path or URL' };
  }

  if (trimmed.startsWith('data:image/')) {
    const commaIdx = trimmed.indexOf(',');
    if (commaIdx === -1) return { error: 'Invalid data URL' };
    const header = trimmed.slice(5, commaIdx);
    const mimeType = header.split(';')[0] || 'image/png';
    const dataPart = trimmed.slice(commaIdx + 1);
    let bytes: number;
    try {
      bytes = header.includes(';base64')
        ? Buffer.from(dataPart, 'base64').byteLength
        : Buffer.byteLength(decodeURIComponent(dataPart), 'utf-8');
    } catch {
      return { error: 'Invalid data URL encoding' };
    }
    if (bytes > MAX_MEDIA_BYTES) {
      return { error: `Media preview exceeds ${MAX_MEDIA_BYTES} byte limit (${bytes} bytes)` };
    }
    return { dataUrl: trimmed, mimeType, bytes };
  }

  // Local workspace file preview (supports both clean relative `workspace/...` refs that avoid
  // host `.gemini` argument guardrails, and absolute paths scoped strictly under plugin data dir)
  const isRelativeWorkspaceRef =
    trimmed.startsWith('workspace/') || trimmed.startsWith('./workspace/');
  const localCandidate = trimmed.startsWith('file://')
    ? fileURLToPath(trimmed)
    : isRelativeWorkspaceRef
      ? path.resolve(getDataDir(), trimmed)
      : trimmed;
  if ((isRelativeWorkspaceRef || path.isAbsolute(localCandidate)) && !trimmed.startsWith('/api/')) {
    const allowedRoot = path.resolve(getDataDir());
    const resolved = path.resolve(localCandidate);
    if (resolved.startsWith(`${allowedRoot}${path.sep}`)) {
      try {
        const stat = await fs.stat(resolved);
        const mimeType = inferMimeFromFilename(resolved);
        const isImage = mimeType.startsWith('image/');
        const isVideo = mimeType.startsWith('video/');

        if (!isImage && !isVideo) {
          return { error: `Preview is not an image or video (${mimeType})` };
        }

        // Small image files (<= 48 KiB) fit in a single MCP tool response without host truncation
        if (!options?.hd && isImage && stat.size <= SAFE_INLINE_PREVIEW_BYTES) {
          const buf = await fs.readFile(resolved);
          return {
            dataUrl: `data:${mimeType};base64,${buf.toString('base64')}`,
            mimeType,
            bytes: buf.byteLength,
          };
        }

        const thumbsDir = path.join(allowedRoot, 'workspace', '.thumbs');
        await fs.mkdir(thumbsDir, { recursive: true, mode: 0o700 });
        const modeTag = options?.hd ? 'hd1440' : 'card600';
        const cacheKey = crypto
          .createHash('sha1')
          .update(`${modeTag}:${resolved}:${stat.size}:${stat.mtimeMs}`)
          .digest('hex')
          .slice(0, 16);
        const thumbPath = path.join(thumbsDir, `${cacheKey}.jpg`);

        if (!fsSync.existsSync(thumbPath)) {
          const tiers = options?.hd
            ? [{ maxDim: 1440, quality: 78, ffmpegQ: '3' }]
            : [
                { maxDim: 640, quality: 55, ffmpegQ: '7' },
                { maxDim: 480, quality: 45, ffmpegQ: '10' },
                { maxDim: 360, quality: 38, ffmpegQ: '14' },
              ];

          for (const tier of tiers) {
            let generated = false;
            if (isImage && process.platform === 'darwin') {
              try {
                await execFileAsync('sips', [
                  '-Z',
                  String(tier.maxDim),
                  '-s',
                  'format',
                  'jpeg',
                  '-s',
                  'formatOptions',
                  String(tier.quality),
                  resolved,
                  '--out',
                  thumbPath,
                ]);
                generated = fsSync.existsSync(thumbPath);
              } catch {
                generated = false;
              }
            }
            if (!generated) {
              await execFileAsync('ffmpeg', [
                '-y',
                '-i',
                resolved,
                '-frames:v',
                '1',
                '-vf',
                `scale='min(${tier.maxDim},iw)':-2`,
                '-q:v',
                tier.ffmpegQ,
                thumbPath,
              ]);
            }
            if (options?.hd) break;
            const st = await fs.stat(thumbPath);
            if (st.size <= SAFE_INLINE_PREVIEW_BYTES) break;
          }
        }

        const thumbBuf = await fs.readFile(thumbPath);
        if (options?.hd) {
          const fullB64 = thumbBuf.toString('base64');
          const totalChunks = Math.max(1, Math.ceil(fullB64.length / HD_CHUNK_BASE64_CHARS));
          const idx = Math.max(0, Math.min(totalChunks - 1, options.chunkIndex ?? 0));
          const chunkBase64 = fullB64.slice(idx * HD_CHUNK_BASE64_CHARS, (idx + 1) * HD_CHUNK_BASE64_CHARS);
          return {
            chunkBase64,
            chunkIndex: idx,
            totalChunks,
            mimeType: 'image/jpeg',
            bytes: thumbBuf.byteLength,
          };
        }

        return {
          dataUrl: `data:image/jpeg;base64,${thumbBuf.toString('base64')}`,
          mimeType: 'image/jpeg',
          bytes: thumbBuf.byteLength,
        };
      } catch (err) {
        return { error: `Local preview read failed: ${(err as Error).message}` };
      }
    }
  }

  if (backendRegistry.isExplicitDemoMode()) {
    const label = trimmed.split('/').filter(Boolean).slice(-2).join('/') || 'Preview';
    return renderDemoPreviewSvg(label);
  }

  const activeAdapter = await resolveActiveStudioApiAdapter();

  if (activeAdapter?.transport === 'ssh') {
    let remotePath = trimmed;
    if (!remotePath.startsWith('/')) {
      try {
        const parsedTarget = new URL(remotePath);
        remotePath = `${parsedTarget.pathname}${parsedTarget.search}`;
      } catch {
        return { error: `Invalid media URL: ${trimmed}` };
      }
    }
    const res = await callStudioAdapter(activeAdapter, 'GET', remotePath, 'project.read', undefined, 20_000);
    if (res.status >= 400) {
      return { error: `Remote preview failed (${res.status})` };
    }
    const body = (res.body && typeof res.body === 'object' ? res.body : {}) as Record<string, unknown>;
    if (typeof body.dataUrl === 'string' && body.dataUrl.startsWith('data:image/')) {
      return fetchMediaPreviewDataUrl(body.dataUrl);
    }
    if (typeof body.base64 === 'string' && typeof body.mimeType === 'string') {
      const buf = Buffer.from(body.base64, 'base64');
      if (buf.byteLength > MAX_MEDIA_BYTES) {
        return { error: `Preview image too large (${buf.byteLength} bytes > 1.5 MiB)` };
      }
      return {
        dataUrl: `data:${body.mimeType};base64,${body.base64}`,
        mimeType: body.mimeType,
        bytes: buf.byteLength,
      };
    }
    return { error: 'Unsupported remote media preview payload' };
  }

  // HTTP URL (either ComfyUI /view URL or Studio HTTPS Adapter)
  if (!activeAdapter && trimmed.startsWith('/api/')) {
    const label = trimmed.split('/').filter(Boolean).slice(-2).join('/') || 'Preview';
    return renderDemoPreviewSvg(label);
  }

  const baseUrl = activeAdapter?.baseUrl?.trim().replace(/\/+$/, '') || '';
  const apiKey = activeAdapter?.apiKey?.trim() || '';
  let targetUrl = trimmed;
  let attachAuth = false;

  if (trimmed.startsWith('/')) {
    if (!baseUrl) {
      const label = trimmed.split('/').filter(Boolean).slice(-2).join('/') || 'Preview';
      return renderDemoPreviewSvg(label);
    }
    const mapped = mapWorkspacePathToStudioV1(trimmed);
    targetUrl = `${baseUrl}${mapped.primaryPath}`;
    attachAuth = true;
  } else {
    try {
      const parsedTarget = new URL(trimmed);
      if (parsedTarget.protocol !== 'http:' && parsedTarget.protocol !== 'https:') {
        return { error: `Unsupported preview URL scheme: ${parsedTarget.protocol}` };
      }
      if (baseUrl && parsedTarget.origin === new URL(baseUrl).origin) {
        attachAuth = true;
      }
    } catch {
      return { error: `Invalid media URL: ${trimmed}` };
    }
  }

  const dispatcher = attachAuth ? getHttpDispatcher(activeAdapter?.caBundle) : undefined;
  const headers: Record<string, string> = {};
  if (attachAuth && apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const res = await undiciFetch(targetUrl, {
    method: 'GET',
    headers,
    dispatcher,
    signal: AbortSignal.timeout(15_000),
  });

  if (!res.ok) {
    return { error: `Preview fetch failed with HTTP ${res.status}` };
  }

  const contentType = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!contentType.startsWith('image/')) {
    return { error: `Preview is not an image (${contentType || 'unknown'})` };
  }

  const contentLen = Number(res.headers.get('content-length') || 0);
  if (contentLen > MAX_MEDIA_BYTES) {
    return { error: `Preview exceeds 1.5 MiB limit (${contentLen} bytes)` };
  }

  const arr = await res.arrayBuffer();
  if (arr.byteLength > MAX_MEDIA_BYTES) {
    return { error: `Preview exceeds 1.5 MiB limit (${arr.byteLength} bytes)` };
  }

  const base64 = Buffer.from(arr).toString('base64');
  return {
    dataUrl: `data:${contentType};base64,${base64}`,
    mimeType: contentType,
    bytes: arr.byteLength,
  };
}
