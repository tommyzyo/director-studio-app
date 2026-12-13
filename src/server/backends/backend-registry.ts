/**
 * Pluggable Multi-Backend Registry & Execution Router for Director Studio.
 *
 * Decouples the plugin from any single server:
 *  1. `colab-cloud`  — Built-in primary cloud backend (Google Colab GPU Racer + ComfyUI :8188)
 *  2. `comfyui-node` — Generic standard ComfyUI backend (localhost:8188, LAN workstation, SSH tunnel)
 *  3. `studio-api`   — Optional Director Studio server adapter (SSH Agent CLI or HTTPS Bearer)
 */

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { colabEngine } from '../colab/colab-engine.js';
import {
  ensurePrivateDir,
  maskSecret,
  readJsonFile,
  resolvePluginDataDir,
  sanitizeSlugId,
  withDomainLock,
  writeJsonAtomic,
} from '../state/file-lock.js';
import {
  extractArtifactsFromComfyHistory,
  executeWorkflowOnComfyNode,
  freeComfyNodeVram,
  probeComfyNode,
  uploadImageToComfyNode,
  type ComfyExecutionResult,
  type ComfyNodeBackendConfig,
  type ProbedGpuTelemetry,
} from './comfyui-client.js';

const colabLastFamilyByEndpoint = new Map<string, string>();

export type GlobalRoutingPolicy =
  | 'colab_primary'
  | 'colab_only'
  | 'local_first'
  | 'pinned_backend'
  | 'dry_run';

export interface ColabCloudBackendConfig {
  id: 'colab-cloud';
  name: string;
  kind: 'colab-cloud';
  enabled: boolean;
  autoRaceOnDemand?: boolean;
  preferredGpus?: string[];
}

export interface StudioApiBackendConfig {
  id: string;
  name: string;
  kind: 'studio-api';
  enabled: boolean;
  transport: 'ssh' | 'http';
  sshTarget?: string;
  remoteNode?: string;
  remoteAgentCli?: string;
  baseUrl?: string;
  apiKey?: string;
  caBundle?: string;
  webBaseUrl?: string;
}

export type RegisteredBackendConfig =
  | ColabCloudBackendConfig
  | ComfyNodeBackendConfig
  | StudioApiBackendConfig;

export type SanitizedBackendView = Omit<StudioApiBackendConfig, 'apiKey'> &
  Omit<ComfyNodeBackendConfig, 'apiKey'> & {
    kind: RegisteredBackendConfig['kind'];
    hasApiKey?: boolean;
    apiKeyMasked?: string;
  };

export interface PersistedBackendsState {
  schema: 'director-backends.v1';
  routingPolicy: GlobalRoutingPolicy;
  pinnedBackendId: string | null;
  backends: RegisteredBackendConfig[];
  updatedAt: string;
}

const DEFAULT_COLAB_BACKEND: ColabCloudBackendConfig = {
  id: 'colab-cloud',
  name: 'Google Colab Cloud GPU',
  kind: 'colab-cloud',
  enabled: true,
  autoRaceOnDemand: false,
  preferredGpus: ['G4 96G', 'H100 80G'],
};

export function sanitizeBackendView(b: RegisteredBackendConfig): Record<string, unknown> {
  if (b.kind === 'colab-cloud') {
    return { ...b };
  }
  if (b.kind === 'comfyui-node') {
    const { apiKey, ...rest } = b;
    return {
      ...rest,
      hasApiKey: Boolean(apiKey?.trim()),
      ...(apiKey?.trim() ? { apiKeyMasked: maskSecret(apiKey) } : {}),
    };
  }
  const { apiKey, ...rest } = b;
  return {
    ...rest,
    hasApiKey: Boolean(apiKey?.trim()),
    ...(apiKey?.trim() ? { apiKeyMasked: maskSecret(apiKey) } : {}),
  };
}

export class BackendRegistry {
  private localProbeCache: {
    expiresAtMs: number;
    value: {
      primaryLocalGpu: ProbedGpuTelemetry;
      perBackend: Array<{ id: string; name: string; kind: string; enabled: boolean; telemetry?: ProbedGpuTelemetry }>;
    };
  } | null = null;

  private get filePath(): string {
    return path.join(resolvePluginDataDir(), 'backends.json');
  }

  isExplicitDemoMode(): boolean {
    return process.env.DIRECTOR_STUDIO_MODE?.trim().toLowerCase() === 'demo';
  }

  /**
   * True ONLY when legacy single-server env vars are injected AND no custom backends.json
   * overrides routing (preserves 100% compatibility with existing SSH / HTTP adapter tests).
   */
  hasEnvStudioPassthrough(persistedExists: boolean, state: PersistedBackendsState): boolean {
    if (this.isExplicitDemoMode()) return false;
    const hasSsh = Boolean(process.env.DIRECTOR_SSH_TARGET?.trim());
    const hasHttp = Boolean(process.env.STUDIO_BASE_URL?.trim() && process.env.STUDIO_API_KEY?.trim());
    if (!hasSsh && !hasHttp) return false;
    if (!persistedExists) return true;
    return (
      state.routingPolicy === 'pinned_backend' &&
      (state.pinnedBackendId === 'env-studio-ssh' || state.pinnedBackendId === 'env-studio-http')
    );
  }

  async getState(): Promise<PersistedBackendsState & { persistedExists: boolean }> {
    const fallback: PersistedBackendsState = {
      schema: 'director-backends.v1',
      routingPolicy: 'colab_primary',
      pinnedBackendId: null,
      backends: [{ ...DEFAULT_COLAB_BACKEND }],
      updatedAt: new Date().toISOString(),
    };

    let persistedExists = true;
    try {
      await fs.access(this.filePath);
    } catch {
      persistedExists = false;
    }

    const raw = await readJsonFile<Partial<PersistedBackendsState>>(this.filePath, fallback);
    const list: RegisteredBackendConfig[] = Array.isArray(raw.backends) ? [...raw.backends] : [];
    if (!list.some((b) => b.id === 'colab-cloud')) {
      list.unshift({ ...DEFAULT_COLAB_BACKEND });
    }

    // Seed optional env-configured backends without persisting secrets back to disk
    const envComfyUrl = process.env.COMFYUI_BASE_URL?.trim();
    if (envComfyUrl && !list.some((b) => b.id === 'env-comfyui')) {
      list.push({
        id: 'env-comfyui',
        name: 'Local ComfyUI (ENV)',
        kind: 'comfyui-node',
        enabled: true,
        baseUrl: envComfyUrl.replace(/\/+$/, ''),
        apiKey: process.env.COMFYUI_API_KEY?.trim() || undefined,
      });
    }

    const envSsh = process.env.DIRECTOR_SSH_TARGET?.trim();
    if (envSsh && !list.some((b) => b.id === 'env-studio-ssh')) {
      list.push({
        id: 'env-studio-ssh',
        name: 'Studio Server (SSH Adapter)',
        kind: 'studio-api',
        enabled: true,
        transport: 'ssh',
        sshTarget: envSsh,
        remoteNode: process.env.DIRECTOR_REMOTE_NODE?.trim() || undefined,
        remoteAgentCli: process.env.DIRECTOR_REMOTE_AGENT_CLI?.trim() || undefined,
        webBaseUrl: process.env.DIRECTOR_WEB_URL?.trim() || undefined,
      });
    }

    const envHttpUrl = process.env.STUDIO_BASE_URL?.trim();
    const envHttpKey = process.env.STUDIO_API_KEY?.trim();
    if (envHttpUrl && envHttpKey && !list.some((b) => b.id === 'env-studio-http')) {
      list.push({
        id: 'env-studio-http',
        name: 'Studio Server (HTTPS Adapter)',
        kind: 'studio-api',
        enabled: true,
        transport: 'http',
        baseUrl: envHttpUrl.replace(/\/+$/, ''),
        apiKey: envHttpKey,
        caBundle: process.env.STUDIO_CA_BUNDLE?.trim() || undefined,
        webBaseUrl: (process.env.DIRECTOR_WEB_URL?.trim() || envHttpUrl).replace(/\/+$/, ''),
      });
    }

    const routingPolicy: GlobalRoutingPolicy =
      raw.routingPolicy === 'colab_only' ||
      raw.routingPolicy === 'local_first' ||
      raw.routingPolicy === 'pinned_backend' ||
      raw.routingPolicy === 'dry_run'
        ? raw.routingPolicy
        : 'colab_primary';

    return {
      schema: 'director-backends.v1',
      routingPolicy,
      pinnedBackendId: typeof raw.pinnedBackendId === 'string' ? raw.pinnedBackendId : null,
      backends: list,
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : fallback.updatedAt,
      persistedExists,
    };
  }

  private async savePersistedUnlocked(state: PersistedBackendsState): Promise<void> {
    this.localProbeCache = null;
    // Strip transient env-* entries before persisting to disk
    const cleanBackends = state.backends.filter((b) => !b.id.startsWith('env-'));
    await writeJsonAtomic(
      this.filePath,
      {
        ...state,
        backends: cleanBackends,
        updatedAt: new Date().toISOString(),
      },
      { mode: 0o600 },
    );
  }

  async setRouting(input: {
    routingPolicy?: GlobalRoutingPolicy;
    pinnedBackendId?: string | null;
  }): Promise<PersistedBackendsState> {
    return withDomainLock('backends:registry', async () => {
      const current = await this.getState();
      const next: PersistedBackendsState = {
        schema: 'director-backends.v1',
        routingPolicy: input.routingPolicy ?? current.routingPolicy,
        pinnedBackendId:
          input.pinnedBackendId !== undefined ? input.pinnedBackendId : current.pinnedBackendId,
        backends: current.backends,
        updatedAt: new Date().toISOString(),
      };
      await this.savePersistedUnlocked(next);
      return this.getState();
    });
  }

  async upsertBackend(
    input:
      | {
          id?: string;
          name: string;
          kind: 'comfyui-node';
          enabled?: boolean;
          baseUrl: string;
          apiKey?: string;
          sshTunnelTarget?: string;
          sshTunnelPort?: number;
          tags?: string[];
        }
      | {
          id?: string;
          name: string;
          kind: 'studio-api';
          enabled?: boolean;
          transport: 'ssh' | 'http';
          sshTarget?: string;
          remoteNode?: string;
          remoteAgentCli?: string;
          baseUrl?: string;
          apiKey?: string;
          caBundle?: string;
          webBaseUrl?: string;
        }
      | {
          id: 'colab-cloud';
          name?: string;
          kind: 'colab-cloud';
          enabled?: boolean;
          autoRaceOnDemand?: boolean;
          preferredGpus?: string[];
        },
  ): Promise<PersistedBackendsState> {
    return withDomainLock('backends:registry', async () => {
      const current = await this.getState();
      const backends = [...current.backends];

      if (input.kind === 'colab-cloud') {
        const idx = backends.findIndex((b) => b.id === 'colab-cloud');
        const prev = (idx >= 0 ? backends[idx] : DEFAULT_COLAB_BACKEND) as ColabCloudBackendConfig;
        const updated: ColabCloudBackendConfig = {
          ...prev,
          ...(input.name?.trim() ? { name: input.name.trim() } : {}),
          ...(typeof input.enabled === 'boolean' ? { enabled: input.enabled } : {}),
          ...(typeof input.autoRaceOnDemand === 'boolean' ? { autoRaceOnDemand: input.autoRaceOnDemand } : {}),
          ...(Array.isArray(input.preferredGpus) ? { preferredGpus: input.preferredGpus } : {}),
        };
        if (idx >= 0) backends[idx] = updated;
        else backends.unshift(updated);
      } else if (input.kind === 'comfyui-node') {
        const id = input.id?.trim() ? sanitizeSlugId(input.id, 'comfy') : sanitizeSlugId(input.name, 'comfy');
        const idx = backends.findIndex((b) => b.id === id);
        const prev = idx >= 0 && backends[idx].kind === 'comfyui-node' ? (backends[idx] as ComfyNodeBackendConfig) : undefined;
        const updated: ComfyNodeBackendConfig = {
          id,
          name: input.name.trim() || 'Local ComfyUI',
          kind: 'comfyui-node',
          enabled: input.enabled ?? prev?.enabled ?? true,
          baseUrl: input.baseUrl.trim().replace(/\/+$/, ''),
          apiKey: input.apiKey !== undefined ? (input.apiKey.trim() || undefined) : prev?.apiKey,
          ...(input.sshTunnelTarget?.trim()
            ? {
                sshTunnel: {
                  target: input.sshTunnelTarget.trim(),
                  remoteHost: '127.0.0.1',
                  remotePort: input.sshTunnelPort || 8188,
                },
              }
            : {}),
          tags: input.tags ?? prev?.tags,
        };
        if (idx >= 0) backends[idx] = updated;
        else backends.push(updated);
      } else {
        const id = input.id?.trim() ? sanitizeSlugId(input.id, 'studio') : sanitizeSlugId(input.name, 'studio');
        const idx = backends.findIndex((b) => b.id === id);
        const prev = idx >= 0 && backends[idx].kind === 'studio-api' ? (backends[idx] as StudioApiBackendConfig) : undefined;
        const updated: StudioApiBackendConfig = {
          id,
          name: input.name.trim() || 'Studio Server',
          kind: 'studio-api',
          enabled: input.enabled ?? prev?.enabled ?? true,
          transport: input.transport,
          sshTarget: input.sshTarget?.trim() || prev?.sshTarget,
          remoteNode: input.remoteNode?.trim() || prev?.remoteNode,
          remoteAgentCli: input.remoteAgentCli?.trim() || prev?.remoteAgentCli,
          baseUrl: input.baseUrl?.trim().replace(/\/+$/, '') || prev?.baseUrl,
          apiKey: input.apiKey !== undefined ? (input.apiKey.trim() || undefined) : prev?.apiKey,
          caBundle: input.caBundle?.trim() || prev?.caBundle,
          webBaseUrl: input.webBaseUrl?.trim().replace(/\/+$/, '') || prev?.webBaseUrl,
        };
        if (idx >= 0) backends[idx] = updated;
        else backends.push(updated);
      }

      const next: PersistedBackendsState = {
        ...current,
        backends,
        updatedAt: new Date().toISOString(),
      };
      await this.savePersistedUnlocked(next);
      return this.getState();
    });
  }

  async removeBackend(backendId: string): Promise<PersistedBackendsState> {
    if (backendId === 'colab-cloud') {
      throw new Error('内置 Colab Cloud 主后端不可删除（可在路由策略中切换）。');
    }
    return withDomainLock('backends:registry', async () => {
      const current = await this.getState();
      const next: PersistedBackendsState = {
        ...current,
        pinnedBackendId: current.pinnedBackendId === backendId ? null : current.pinnedBackendId,
        backends: current.backends.filter((b) => b.id !== backendId),
        updatedAt: new Date().toISOString(),
      };
      await this.savePersistedUnlocked(next);
      return this.getState();
    });
  }

  async toggleBackend(backendId: string, enabled: boolean): Promise<PersistedBackendsState> {
    return withDomainLock('backends:registry', async () => {
      const current = await this.getState();
      const backends = current.backends.map((b) => (b.id === backendId ? { ...b, enabled } : b));
      const next: PersistedBackendsState = {
        ...current,
        backends,
        updatedAt: new Date().toISOString(),
      };
      await this.savePersistedUnlocked(next);
      return this.getState();
    });
  }

  /**
   * Probe all enabled local backends (`comfyui-node`) and aggregate local GPU telemetry.
   * Uses an 8-second TTL cache on background UI ticks (`force = false`) so 1.5s live race polling returns in < 2ms.
   */
  async probeLocalBackends(force = false): Promise<{
    primaryLocalGpu: ProbedGpuTelemetry;
    perBackend: Array<{ id: string; name: string; kind: string; enabled: boolean; telemetry?: ProbedGpuTelemetry }>;
  }> {
    if (!force && this.localProbeCache && this.localProbeCache.expiresAtMs > Date.now()) {
      return this.localProbeCache.value;
    }

    const state = await this.getState();
    const comfyNodes = state.backends.filter(
      (b): b is ComfyNodeBackendConfig => b.kind === 'comfyui-node' && b.enabled,
    );

    const probed = await Promise.all(
      comfyNodes.map(async (node) => ({
        node,
        telemetry: await probeComfyNode(node),
      })),
    );

    const perBackend = state.backends
      .filter((b) => b.kind !== 'colab-cloud')
      .map((b) => {
        const hit = probed.find((p) => p.node.id === b.id);
        return {
          id: b.id,
          name: b.name,
          kind: b.kind,
          enabled: b.enabled,
          ...(hit ? { telemetry: hit.telemetry } : {}),
        };
      });

    const onlineHit = probed.find((p) => p.telemetry.online) ?? probed[0];
    if (onlineHit) {
      const result = {
        primaryLocalGpu: onlineHit.telemetry,
        perBackend,
      };
      this.localProbeCache = { expiresAtMs: Date.now() + 8_000, value: result };
      return result;
    }

    const emptyResult = {
      primaryLocalGpu: {
        online: false,
        name: perBackend.length > 0 ? perBackend[0].name : '未配置本地后端 (纯 Colab 云端模式)',
        vramTotalGb: 0,
        vramUsedGb: 0,
        vramFreeGb: 0,
        comfyStatus: perBackend.length > 0 ? 'offline' : 'standalone-colab',
        queueRunning: 0,
        queuePending: 0,
        endpoint: '',
      },
      perBackend,
    };
    this.localProbeCache = { expiresAtMs: Date.now() + 8_000, value: emptyResult };
    return emptyResult;
  }

  async resolveTargetBackend(options?: {
    backendId?: string;
    policy?: string;
    vramRequiredGb?: number;
  }): Promise<
    | { mode: 'dry_run'; label: string }
    | { mode: 'colab'; backend: ColabCloudBackendConfig }
    | { mode: 'comfyui'; backend: ComfyNodeBackendConfig }
    | { mode: 'studio_api'; backend: StudioApiBackendConfig }
  > {
    const state = await this.getState();

    if (options?.policy === 'dry_run' || state.routingPolicy === 'dry_run') {
      return { mode: 'dry_run', label: 'Dry-Run Validator' };
    }

    if (options?.backendId) {
      const explicit = state.backends.find((b) => b.id === options.backendId);
      if (!explicit) throw new Error(`指定的后端不存在: ${options.backendId}`);
      if (explicit.kind === 'colab-cloud') return { mode: 'colab', backend: explicit };
      if (explicit.kind === 'comfyui-node') return { mode: 'comfyui', backend: explicit };
      return { mode: 'studio_api', backend: explicit };
    }

    const colabBackend =
      (state.backends.find((b) => b.kind === 'colab-cloud') as ColabCloudBackendConfig | undefined) ||
      DEFAULT_COLAB_BACKEND;
    const localBackends = state.backends.filter(
      (b): b is ComfyNodeBackendConfig | StudioApiBackendConfig =>
        b.kind !== 'colab-cloud' && b.enabled,
    );

    // Explicit job-level policy override
    if (options?.policy === 'colab_live' || options?.policy === 'colab_tier') {
      return { mode: 'colab', backend: colabBackend };
    }
    if (options?.policy === 'local_gpu' || options?.policy === 'local_only') {
      const local = localBackends[0];
      if (local) {
        return local.kind === 'comfyui-node'
          ? { mode: 'comfyui', backend: local }
          : { mode: 'studio_api', backend: local };
      }
      // Fall back to Colab Cloud if user has zero local backends configured!
      return { mode: 'colab', backend: colabBackend };
    }

    // Global routing policy
    if (state.routingPolicy === 'pinned_backend' && state.pinnedBackendId) {
      const pinned = state.backends.find((b) => b.id === state.pinnedBackendId && b.enabled);
      if (pinned) {
        if (pinned.kind === 'colab-cloud') return { mode: 'colab', backend: pinned };
        if (pinned.kind === 'comfyui-node') return { mode: 'comfyui', backend: pinned };
        return { mode: 'studio_api', backend: pinned };
      }
    }

    if (state.routingPolicy === 'local_first' && localBackends.length > 0) {
      const reqVram = options?.vramRequiredGb ?? 22;
      if (reqVram <= 24) {
        const local = localBackends[0];
        return local.kind === 'comfyui-node'
          ? { mode: 'comfyui', backend: local }
          : { mode: 'studio_api', backend: local };
      }
    }

    // Default: `colab_primary` or `colab_only`
    return { mode: 'colab', backend: colabBackend };
  }

  /**
   * Execute a ComfyUI API workflow graph on Either `colab-cloud` or a `comfyui-node` local backend.
   */
  async executeComfyGraph(
    target:
      | { mode: 'colab'; backend: ColabCloudBackendConfig }
      | { mode: 'comfyui'; backend: ComfyNodeBackendConfig },
    workflowGraph: Record<string, Record<string, unknown>>,
    options?: {
      colabAccountId?: string;
      keepWarm?: boolean;
      timeoutMs?: number;
      onProgress?: (pct: number, stage: string) => void;
    },
  ): Promise<ComfyExecutionResult> {
    if (target.mode === 'comfyui') {
      return executeWorkflowOnComfyNode(target.backend, workflowGraph, {
        timeoutMs: options?.timeoutMs,
        onProgress: options?.onProgress,
      });
    }

    // Execute directly on Cloud Colab runtime (:8188)
    let runtime = await colabEngine.pickActiveRuntime(options?.colabAccountId);
    if (!runtime && target.backend.autoRaceOnDemand) {
      options?.onProgress?.(5, '正在自动抢占 Colab GPU 实例...');
      await colabEngine.startRace({
        gpus: target.backend.preferredGpus ?? ['G4 96G', 'H100 80G'],
        count: 1,
        accountId: options?.colabAccountId,
        autoMountComfy: true,
        waitForWinMs: 45_000,
      });
      runtime = await colabEngine.pickActiveRuntime(options?.colabAccountId);
    }

    if (!runtime) {
      throw new Error(
        '当前没有运行中的 Colab GPU 实例。请先在「算力抢卡」页签或通过 studio_compute_mount_or_release(action="mount_gpu") 启动一张 G4/A100 实例。',
      );
    }

    if (options?.keepWarm !== false && !runtime.keepAliveEnabled) {
      await colabEngine.setKeepAlive(runtime.endpoint, true).catch(() => {});
    }

    // Standalone Streaming NVIDIA RTX Video Super Resolution (`engine !== 'comfyui'`) — runs directly without ComfyUI!
    const rtxVsrNode = Object.values(workflowGraph).find(
      (n) => n && typeof n === 'object' && n.class_type === 'RTXVideoSuperResolution',
    );
    const rtxMeta =
      ((rtxVsrNode?._meta as Record<string, unknown> | undefined)?.rtx_vsr_options as
        | Record<string, unknown>
        | undefined) || {};
    const loadVidNode = Object.values(workflowGraph).find(
      (n) => n && typeof n === 'object' && n.class_type === 'LoadVideo',
    );
    const isMockColab = Boolean(process.env.DIRECTOR_COLAB_BASE_URL?.includes('127.0.0.1'));

    if (rtxVsrNode && String(rtxMeta.engine || 'standalone') !== 'comfyui' && !isMockColab) {
      const promptId = `colab-rtxvsr-${crypto.randomUUID().slice(0, 10)}`;
      const loadFile = String(
        ((loadVidNode?.inputs as Record<string, unknown> | undefined)?.file as string | undefined) ||
          rtxMeta.source_video ||
          '',
      ).trim();
      const prefix = String(rtxMeta.filename_prefix || 'rtx_vsr')
        .replace(/\/+/g, '_')
        .replace(/[^A-Za-z0-9._-]+/g, '_');
      const outFilename = `${prefix}_${promptId.slice(-6)}.mp4`;

      options?.onProgress?.(
        20,
        `Colab ${runtime.accelerator} 正在执行独立流式 RTX VSR (${String(rtxMeta.quality || 'ULTRA')}) 视频超分...`,
      );

      const vsrRes = await colabEngine.executeRtxVsrOnRuntime(runtime.endpoint, {
        sourceVideo: loadFile,
        resizeType:
          rtxMeta.resize_type === 'target dimensions' ? 'target dimensions' : 'scale by multiplier',
        scale: Number(rtxMeta.scale ?? 2.0),
        width: Number(rtxMeta.width ?? 3840),
        height: Number(rtxMeta.height ?? 2160),
        quality: String(rtxMeta.quality || 'ULTRA'),
        strength: Number(rtxMeta.strength ?? 1.0),
        imageEncoding: String(rtxMeta.image_encoding || '8-bit RGB'),
        codec: rtxMeta.codec === 'h264' ? 'h264' : 'hevc_10bit',
        crf: Number(rtxMeta.crf ?? 14),
        outFilename,
      });

      if (!vsrRes.ok) {
        return {
          promptId,
          backendId: 'colab-cloud',
          backendName: `Colab ${runtime.accelerator} · RTX VSR`,
          status: 'failed',
          artifacts: [],
          error: `Colab RTX VSR 超分失败: ${vsrRes.error || '未知错误'}`,
        };
      }

      const finalized = await colabEngine.finalizeColabArtifactOnDrive(
        runtime.endpoint,
        outFilename,
        'video/mp4',
      );
      let thumbPath: string | undefined;
      if (finalized.thumbBytes && finalized.thumbBytes.byteLength > 0) {
        const thumbsDir = await ensurePrivateDir(
          path.join(resolvePluginDataDir(), 'workspace', '.thumbs'),
          0o700,
        );
        thumbPath = path.join(thumbsDir, `colab_${promptId.slice(-8)}_rtxvsr.jpg`);
        await fs.writeFile(thumbPath, finalized.thumbBytes);
      }

      const artifact = {
        filename: outFilename,
        subfolder: '',
        type: 'output',
        storageLocation: 'google_drive' as const,
        thumbPath,
        openUrl: finalized.openUrl,
        driveFileId: finalized.driveFileId,
        drivePath: finalized.drivePath,
        accountEmail: finalized.accountEmail,
        sizeBytes: finalized.sizeBytes,
        mimeType: 'video/mp4',
        viewUrl: finalized.openUrl,
      };
      options?.onProgress?.(
        100,
        `RTX VSR 超分完成 (${vsrRes.inputWidth}×${vsrRes.inputHeight} -> ${vsrRes.outputWidth}×${vsrRes.outputHeight} @ ${vsrRes.throughputFps} fps) 并直存 Google Drive`,
      );
      return {
        promptId,
        backendId: 'colab-cloud',
        backendName: `Colab ${runtime.accelerator} · RTX VSR (${vsrRes.encoderUsed})`,
        status: 'succeeded',
        artifacts: [artifact],
        primaryStorageLocation: 'google_drive',
        primaryThumbPath: thumbPath,
        primaryOpenUrl: finalized.openUrl,
        primaryDriveFileId: finalized.driveFileId,
        primaryDrivePath: finalized.drivePath,
        primaryAccountEmail: finalized.accountEmail,
        primarySizeBytes: finalized.sizeBytes,
        primaryViewUrl: finalized.openUrl,
        rawOutputs: { rtxVsr: vsrRes },
      };
    }

    if (runtime.comfyStatus !== 'ready') {
      options?.onProgress?.(10, `正在冷启动并核验 Colab (${runtime.accelerator}) ComfyUI (:8188)...`);
      const booted = await colabEngine.bootComfyUiOnRuntime(runtime.endpoint, { autoMountDrive: true });
      if (booted.comfyStatus !== 'ready') {
        throw new Error(booted.comfyError || `Colab 实例 (${runtime.endpoint}) 上的 ComfyUI (:8188) 未就绪。`);
      }
    }

    // Standalone Colab Python execution for VoxCPM2 (avoids ComfyUI process restart & auto-heals wetext/voxcpm deps)
    const voxNode = Object.values(workflowGraph).find(
      (n) => n && typeof n === 'object' && n.class_type === 'VoxCPM2UltimateClone',
    );
    if (voxNode && !isMockColab) {
      {
        const voxIn = ((voxNode.inputs as Record<string, unknown> | undefined) || {});
        const promptId = `colab-vox-${crypto.randomUUID().slice(0, 10)}`;
        const outFmt = String(voxIn.output_format ?? 'wav').toLowerCase() === 'mp3' ? 'mp3' : 'wav';
        const prefix = String(voxIn.filename_prefix ?? 'voxcpm2').replace(/[^A-Za-z0-9._-]+/g, '_');
        const outFilename = `${prefix}_${promptId.slice(0, 8)}.${outFmt}`;
        options?.onProgress?.(25, `Colab ${runtime.accelerator} 正在执行 VoxCPM2 48kHz 角色语音合成...`);

        const cfg = await colabEngine.getConfig();
        const rootDir = cfg.driveRootPath.replace(/\/+$/, '');
        const pyVox = [
          'import inspect, json, os, random, re, shutil, subprocess, sys, urllib.request',
          'from pathlib import Path',
          `req = json.loads(${JSON.stringify(JSON.stringify(voxIn))})`,
          `root_dir = Path(${JSON.stringify(rootDir)})`,
          `out_filename = ${JSON.stringify(outFilename)}`,
          'out_dir = (root_dir / "outputs") if root_dir.is_dir() else Path("/content/ComfyUI/output")',
          'out_dir.mkdir(parents=True, exist_ok=True)',
          'out_path = out_dir / out_filename',
          'try:',
          '    import voxcpm, wetext, soundfile',
          'except Exception:',
          '    uv_bin = shutil.which("uv")',
          '    cmd = [uv_bin, "pip", "install", "--system", "-q", "voxcpm", "wetext", "soundfile"] if uv_bin else [sys.executable, "-m", "pip", "install", "-q", "voxcpm", "wetext", "soundfile"]',
          '    subprocess.run(cmd, check=False, timeout=180)',
          'try:',
          '    urllib.request.urlopen(urllib.request.Request("http://127.0.0.1:8188/free", data=b\'{"unload_models":true,"free_memory":true}\', headers={"Content-Type":"application/json"}, method="POST"), timeout=4)',
          'except Exception: pass',
          'import numpy as np, soundfile as sf, torch',
          'from voxcpm import VoxCPM',
          'local_m = next((str(p) for p in (root_dir / "models" / "voxcpm2", Path("/content/ComfyUI/models/voxcpm2")) if (p / "model.safetensors").is_file()), "openbmb/VoxCPM2")',
          'model = VoxCPM.from_pretrained(local_m, load_denoiser=False, optimize=False, device="cuda" if torch.cuda.is_available() else "cpu")',
          'clone_mode = str(req.get("clone_mode") or "voice_design")',
          'txt = str(req.get("text") or "").strip()',
          'if clone_mode in ("voice_design", "controllable"):',
          '    ctrl = re.sub(r"[()（）]", "", str(req.get("control_instruction") or "")).strip()',
          '    if ctrl: txt = f"({ctrl}){txt}"',
          'seed = int(req.get("seed") or random.randint(1, 2147483647))',
          'random.seed(seed); torch.manual_seed(seed)',
          'kw = {"text": txt, "cfg_value": float(req.get("cfg_value") or 2.2), "inference_timesteps": int(req.get("inference_timesteps") or 20), "normalize": bool(req.get("normalize", True)), "denoise": False}',
          'ref_a = str(req.get("ref_audio") or "").strip()',
          'if ref_a and not os.path.isabs(ref_a) and (Path("/content/ComfyUI/input") / ref_a).is_file():',
          '    ref_a = str(Path("/content/ComfyUI/input") / ref_a)',
          'if clone_mode == "ultimate" and ref_a:',
          '    kw["prompt_wav_path"] = ref_a; kw["reference_wav_path"] = ref_a; kw["prompt_text"] = str(req.get("prompt_text") or "")',
          'elif clone_mode == "controllable" and ref_a:',
          '    kw["reference_wav_path"] = ref_a',
          'if "seed" in inspect.signature(model._generate).parameters: kw["seed"] = seed',
          'wav = model.generate(**kw)',
          'sr = int(getattr(model.tts_model, "sample_rate", 48000))',
          'arr = wav.detach().cpu().float().numpy() if isinstance(wav, torch.Tensor) else np.asarray(wav, dtype=np.float32)',
          'arr = np.squeeze(arr)',
          'if out_filename.endswith(".mp3"):',
          '    tmp_w = Path("/tmp/vox_out.wav"); sf.write(str(tmp_w), arr, sr, subtype="PCM_16")',
          '    subprocess.run(["ffmpeg", "-y", "-i", str(tmp_w), "-q:a", "0", str(out_path)], check=True)',
          'else:',
          '    sf.write(str(out_path), arr, sr, subtype="PCM_16")',
          'del model; torch.cuda.empty_cache()',
          'print("VOX_OK=" + str(out_path))',
        ].join('\n');

        const pyRes = await colabEngine.executePythonOnColab(runtime.endpoint, pyVox, 300);
        if (!pyRes.stdout.includes('VOX_OK=')) {
          return {
            promptId,
            backendId: 'colab-cloud',
            backendName: `Colab ${runtime.accelerator} (${runtime.accountLabel})`,
            status: 'failed',
            artifacts: [],
            error: `Colab VoxCPM2 合成报错: ${(pyRes.error || pyRes.stdout).slice(-260)}`,
          };
        }

        const mimeType = outFmt === 'mp3' ? 'audio/mpeg' : 'audio/wav';
        const finalized = await colabEngine.finalizeColabArtifactOnDrive(runtime.endpoint, outFilename, mimeType);
        const artifact = {
          filename: outFilename,
          subfolder: '',
          type: 'output',
          storageLocation: 'google_drive' as const,
          openUrl: finalized.openUrl,
          driveFileId: finalized.driveFileId,
          drivePath: finalized.drivePath,
          accountEmail: finalized.accountEmail,
          sizeBytes: finalized.sizeBytes,
          mimeType,
          viewUrl: finalized.openUrl,
        };
        options?.onProgress?.(100, 'Colab VoxCPM2 48kHz 角色干声直存 Google Drive 完成');
        return {
          promptId,
          backendId: 'colab-cloud',
          backendName: `Colab ${runtime.accelerator} (${runtime.accountLabel})`,
          status: 'succeeded',
          artifacts: [artifact],
          primaryStorageLocation: 'google_drive',
          primaryOpenUrl: finalized.openUrl,
          primaryDriveFileId: finalized.driveFileId,
          primaryDrivePath: finalized.drivePath,
          primaryAccountEmail: finalized.accountEmail,
          primarySizeBytes: finalized.sizeBytes,
          primaryViewUrl: finalized.openUrl,
        };
      }
    }

    await colabEngine.refreshDriveFsShimToken(runtime.endpoint, false).catch(() => {});

    // Adapt MiniMax-H3-Image T2I graph to Krea 2 Turbo automatically if Colab Drive capsule carries Krea 2 weights
    let effectiveGraph = workflowGraph;
    const node1 = workflowGraph['1'] as Record<string, unknown> | undefined;
    const node1Inputs = (node1?.inputs as Record<string, unknown> | undefined) || {};
    const node5 = workflowGraph['5'] as Record<string, unknown> | undefined;
    if (
      node1?.class_type === 'UNETLoader' &&
      node1Inputs.unet_name === 'minimax_h3_image_pruned_int8_convrot.safetensors' &&
      node5?.class_type === 'MiniMaxH3ImageConditioning'
    ) {
      try {
        const objRes = await colabEngine.callComfyHttpOnRuntime(
          runtime.endpoint,
          'GET',
          '/object_info/UNETLoader',
          undefined,
          15_000,
        );
        const objRec = (objRes.body && typeof objRes.body === 'object' ? objRes.body : {}) as Record<string, unknown>;
        const unetInfo = (objRec.UNETLoader as Record<string, unknown> | undefined) || {};
        const reqInfo = ((unetInfo.input as Record<string, unknown> | undefined)?.required as Record<string, unknown> | undefined) || {};
        const unetChoices = Array.isArray((reqInfo.unet_name as unknown[])?.[0])
          ? ((reqInfo.unet_name as unknown[][])[0] as string[])
          : [];
        const rawFallback = String(
          ((node5._meta as Record<string, unknown> | undefined)?.raw_prompt_fallback as string | undefined) ||
            (typeof (node5.inputs as Record<string, unknown> | undefined)?.prompt === 'string'
              ? ((node5.inputs as Record<string, unknown>).prompt as string)
              : ''),
        );
        if (
          !unetChoices.includes('minimax_h3_image_pruned_int8_convrot.safetensors') &&
          unetChoices.includes('krea2_turbo_fp8_scaled.safetensors')
        ) {
          const condIn = (node5.inputs as Record<string, unknown> | undefined) || {};
          const ksIn = ((workflowGraph['7'] as Record<string, unknown> | undefined)?.inputs as Record<string, unknown> | undefined) || {};
          const saveIn = ((workflowGraph['9'] as Record<string, unknown> | undefined)?.inputs as Record<string, unknown> | undefined) || {};
          effectiveGraph = {
            '1': { class_type: 'UNETLoader', inputs: { unet_name: 'krea2_turbo_fp8_scaled.safetensors', weight_dtype: 'default' } },
            '2': { class_type: 'CLIPLoader', inputs: { clip_name: 'qwen3vl_4b_fp8_scaled.safetensors', type: 'krea2', device: 'default' } },
            '3': { class_type: 'VAELoader', inputs: { vae_name: 'qwen_image_vae.safetensors' } },
            '4': { class_type: 'CLIPTextEncode', inputs: { text: rawFallback, clip: ['2', 0] } },
            '5': { class_type: 'ConditioningZeroOut', inputs: { conditioning: ['4', 0] } },
            '6': { class_type: 'EmptySD3LatentImage', inputs: { width: Number(condIn.width ?? 1664), height: Number(condIn.height ?? 928), batch_size: 1 } },
            '7': {
              class_type: 'KSampler',
              inputs: {
                model: ['1', 0],
                positive: ['4', 0],
                negative: ['5', 0],
                latent_image: ['6', 0],
                seed: Number(ksIn.seed ?? 42),
                steps: Number(ksIn.steps ?? 6),
                cfg: 1.0,
                sampler_name: 'euler',
                scheduler: 'simple',
                denoise: 1.0,
              },
            },
            '8': { class_type: 'VAEDecode', inputs: { samples: ['7', 0], vae: ['3', 0] } },
            '9': { class_type: 'SaveImage', inputs: { images: ['8', 0], filename_prefix: String(saveIn.filename_prefix ?? 'director_studio') } },
          };
        } else if (workflowGraph['pe_clip']) {
          const clipRes = await colabEngine.callComfyHttpOnRuntime(
            runtime.endpoint,
            'GET',
            '/object_info/CLIPLoader',
            undefined,
            10_000,
          );
          const clipRec = (clipRes.body && typeof clipRes.body === 'object' ? clipRes.body : {}) as Record<string, unknown>;
          const clipInfo = (clipRec.CLIPLoader as Record<string, unknown> | undefined) || {};
          const clipReq = ((clipInfo.input as Record<string, unknown> | undefined)?.required as Record<string, unknown> | undefined) || {};
          const clipChoices = Array.isArray((clipReq.clip_name as unknown[])?.[0])
            ? ((clipReq.clip_name as unknown[][])[0] as string[])
            : [];
          if (clipChoices.length > 0 && !clipChoices.includes('qwen3.5_9b_w4a8_gptq.safetensors')) {
            const cloned = JSON.parse(JSON.stringify(workflowGraph)) as Record<string, Record<string, unknown>>;
            for (const peKey of ['pe_clip', 'pe_sys', 'pe_user', 'pe_task', 'pe_prompt', 'pe_gen', 'pe_extract']) {
              delete cloned[peKey];
            }
            if (cloned['5']?.inputs) {
              (cloned['5'].inputs as Record<string, unknown>).prompt = rawFallback;
            }
            effectiveGraph = cloned;
          }
        }
      } catch {
        // fall through with original workflow
      }
    }

    // Free cached heavyweight models in ComfyUI VRAM/RAM whenever switching between workflow pillars
    const graphNodeTypes = Object.values(effectiveGraph).map((n) => String(n?.class_type || ''));
    const unetName = String(
      ((effectiveGraph['1'] as Record<string, unknown> | undefined)?.inputs as Record<string, unknown> | undefined)
        ?.unet_name ||
        ((effectiveGraph['1'] as Record<string, unknown> | undefined)?.inputs as Record<string, unknown> | undefined)
          ?.ckpt_name ||
        '',
    );
    const currentFamily = graphNodeTypes.includes('BExplainsSaveRefPack')
      ? 'refpack_encode'
      : graphNodeTypes.includes('H3JointRender')
        ? 'h3_upscale'
        : graphNodeTypes.includes('H3Timeline') || graphNodeTypes.includes('EmptyMiniMaxH3LatentAV')
          ? 'h3_video'
          : graphNodeTypes.includes('MiniMaxH3ImageConditioning')
            ? 'h3_image'
            : unetName || 'generic';
    const prevFamily = colabLastFamilyByEndpoint.get(runtime.endpoint);
    if ((!prevFamily || prevFamily !== currentFamily) && prevFamily !== 'refpack_encode') {
      await colabEngine
        .callComfyHttpOnRuntime(runtime.endpoint, 'POST', '/free', { unload_models: true, free_memory: true }, 20_000)
        .catch(() => {});
    }
    colabLastFamilyByEndpoint.set(runtime.endpoint, currentFamily);

    const clientId = `ds-colab-${crypto.randomUUID()}`;
    const submitRes = await colabEngine.callComfyHttpOnRuntime(
      runtime.endpoint,
      'POST',
      '/prompt',
      { prompt: effectiveGraph, client_id: clientId },
      45_000,
    );
    if (submitRes.status >= 400 || !submitRes.body || typeof submitRes.body !== 'object') {
      throw new Error(`向 Colab ComfyUI 提交任务失败 (${submitRes.status}): ${JSON.stringify(submitRes.body).slice(0, 220)}`);
    }

    const promptId = String((submitRes.body as Record<string, unknown>).prompt_id || '');
    if (!promptId) {
      throw new Error('Colab ComfyUI /prompt 未返回 prompt_id');
    }

    options?.onProgress?.(25, `Colab ${runtime.accelerator} 正在推理 (${promptId})...`);
    const timeoutMs = options?.timeoutMs ?? 60 * 60_000;
    const deadline = Date.now() + timeoutMs;
    let consecutiveUnreachable = 0;
    let emptyHistoryPolls = 0;

    while (Date.now() < deadline) {
      let histRes: { status: number; body: unknown } | null = null;
      try {
        histRes = await colabEngine.callComfyHttpOnRuntime(
          runtime.endpoint,
          'GET',
          `/history/${encodeURIComponent(promptId)}`,
          undefined,
          15_000,
        );
      } catch {
        // transient proxy hiccup
      }
      if (!histRes || histRes.status === 502 || histRes.status === 503) {
        consecutiveUnreachable += 1;
        if (consecutiveUnreachable >= 5) {
          // Verify whether main.py PID actually died or is just busy streaming multi-GB safetensors from DriveFS
          const pidCheck = await colabEngine
            .executePythonOnColab(
              runtime.endpoint,
              'import subprocess\nr = subprocess.run(["pgrep", "-f", "main.py.*--listen"], capture_output=True, text=True)\nprint("COMFY_ALIVE=" + ("1" if r.stdout.strip() else "0"))',
              25,
            )
            .catch(() => ({ stdout: 'COMFY_ALIVE=1', stderr: '', status: 'ok' as const }));
          if (pidCheck.stdout.includes('COMFY_ALIVE=0')) {
            colabLastFamilyByEndpoint.delete(runtime.endpoint);
            await colabEngine.mountDriveOnRuntime(runtime.endpoint).catch(() => {});
            await colabEngine.bootComfyUiOnRuntime(runtime.endpoint).catch(() => {});
            return {
              promptId,
              backendId: 'colab-cloud',
              backendName: `Colab ${runtime.accelerator} (${runtime.accountLabel})`,
              status: 'failed',
              artifacts: [],
              error: `Colab ComfyUI (:8188) 进程异常退出并已自动重挂云盘与重启恢复 (promptId=${promptId})，请重试该任务`,
            };
          }
          consecutiveUnreachable = 0;
        }
      } else {
        consecutiveUnreachable = 0;
      }
      if (histRes && histRes.status === 200 && histRes.body && typeof histRes.body === 'object') {
        const entry = (histRes.body as Record<string, Record<string, unknown>>)[promptId];
        if (!entry) {
          emptyHistoryPolls += 1;
          if (emptyHistoryPolls % 8 === 0) {
            const qRes = await colabEngine
              .callComfyHttpOnRuntime(runtime.endpoint, 'GET', '/queue', undefined, 12_000)
              .catch(() => null);
            if (qRes && qRes.status === 200 && qRes.body && typeof qRes.body === 'object') {
              const qObj = qRes.body as Record<string, unknown>;
              const qRun = Array.isArray(qObj.queue_running) ? qObj.queue_running : [];
              const qPend = Array.isArray(qObj.queue_pending) ? qObj.queue_pending : [];
              const inQueue = [...qRun, ...qPend].some((item) => Array.isArray(item) && item[1] === promptId);
              if (!inQueue) {
                const reHist = await colabEngine
                  .callComfyHttpOnRuntime(runtime.endpoint, 'GET', `/history/${encodeURIComponent(promptId)}`, undefined, 12_000)
                  .catch(() => null);
                const reEntry =
                  reHist && reHist.status === 200 && reHist.body && typeof reHist.body === 'object'
                    ? (reHist.body as Record<string, Record<string, unknown>>)[promptId]
                    : undefined;
                if (!reEntry) {
                  return {
                    promptId,
                    backendId: 'colab-cloud',
                    backendName: `Colab ${runtime.accelerator} (${runtime.accountLabel})`,
                    status: 'failed',
                    artifacts: [],
                    error: `Colab ComfyUI 队列中已找不到任务 (${promptId})，可能发生引擎重启`,
                  };
                }
              }
            }
          }
        }
        if (entry) {
          const statusObj = (entry.status as Record<string, unknown> | undefined) || {};
          if (statusObj.status_str === 'error') {
            const msgs = Array.isArray(statusObj.messages) ? (statusObj.messages as unknown[][]) : [];
            const errTuple = msgs.find((m) => Array.isArray(m) && m[0] === 'execution_error');
            const errPayload = (errTuple?.[1] as Record<string, unknown> | undefined) || {};
            const detail =
              typeof errPayload.exception_message === 'string'
                ? `${String(errPayload.node_type || 'Node')}: ${errPayload.exception_message.trim()}`
                : JSON.stringify(statusObj.messages ?? 'error').slice(-260);
            return {
              promptId,
              backendId: 'colab-cloud',
              backendName: `Colab ${runtime.accelerator} (${runtime.accountLabel})`,
              status: 'failed',
              artifacts: [],
              error: `Colab ComfyUI 推理报错: ${detail.slice(0, 280)}`,
            };
          }

          const artifacts = extractArtifactsFromComfyHistory(entry, 'colab://comfy');
          const thumbsDir = await ensurePrivateDir(path.join(resolvePluginDataDir(), 'workspace', '.thumbs'), 0o700);
          for (const art of artifacts) {
            const relOut = art.subfolder ? `${art.subfolder}/${art.filename}` : art.filename;
            const finalized = await colabEngine.finalizeColabArtifactOnDrive(runtime.endpoint, relOut, art.mimeType);
            art.storageLocation = 'google_drive';
            art.localPath = undefined;
            art.openUrl = finalized.openUrl;
            art.driveFileId = finalized.driveFileId;
            art.drivePath = finalized.drivePath;
            art.accountEmail = finalized.accountEmail;
            art.sizeBytes = finalized.sizeBytes;
            if (finalized.thumbBytes && finalized.thumbBytes.byteLength > 0) {
              const safeStem = path
                .basename(art.filename)
                .replace(/\.[^.]+$/, '')
                .replace(/[^A-Za-z0-9._-]+/g, '_');
              const ext = art.mimeType === 'image/png' && finalized.thumbBytes[0] === 0x89 ? '.png' : '.jpg';
              const thumbFile = path.join(thumbsDir, `colab_${promptId.slice(0, 8)}_${safeStem}${ext}`);
              await fs.writeFile(thumbFile, finalized.thumbBytes);
              art.thumbPath = thumbFile;
            }
          }

          options?.onProgress?.(100, 'Colab 云端渲染并直存 Google Drive 完成');
          return {
            promptId,
            backendId: 'colab-cloud',
            backendName: `Colab ${runtime.accelerator} (${runtime.accountLabel})`,
            status: 'succeeded',
            artifacts,
            primaryStorageLocation: 'google_drive',
            primaryOutputPath: undefined,
            primaryThumbPath: artifacts[0]?.thumbPath,
            primaryOpenUrl: artifacts[0]?.openUrl,
            primaryDriveFileId: artifacts[0]?.driveFileId,
            primaryDrivePath: artifacts[0]?.drivePath,
            primaryAccountEmail: artifacts[0]?.accountEmail,
            primarySizeBytes: artifacts[0]?.sizeBytes,
            primaryViewUrl: artifacts[0]?.openUrl || artifacts[0]?.viewUrl,
            rawOutputs: (entry.outputs as Record<string, unknown>) || {},
          };
        }
      }
      await new Promise((r) => setTimeout(r, 3000));
    }

    throw new Error(`Colab ComfyUI 渲染等待超时 (promptId=${promptId})`);
  }

  async uploadInputImage(
    target:
      | { mode: 'colab'; backend: ColabCloudBackendConfig }
      | { mode: 'comfyui'; backend: ComfyNodeBackendConfig },
    localFilePath: string,
    targetFilename?: string,
    colabAccountId?: string,
  ): Promise<string> {
    const cleanName = (targetFilename || path.posix.basename(localFilePath.replace(/\\/g, '/'))).replace(
      /[^A-Za-z0-9._-]+/g,
      '_',
    );
    if (target.mode === 'comfyui') {
      return uploadImageToComfyNode(target.backend, localFilePath, cleanName);
    }
    const runtime = await colabEngine.pickActiveRuntime(colabAccountId);
    if (!runtime) {
      throw new Error('当前没有运行中的 Colab GPU 实例可用于上传输入媒体。');
    }

    // Zero-download Colab-internal staging when source file already resides on Colab / mounted Google Drive
    if (localFilePath.startsWith('/content/') || localFilePath.startsWith('MyDrive/')) {
      await colabEngine.refreshDriveFsShimToken(runtime.endpoint, false).catch(() => {});
      const colabSrc = localFilePath.startsWith('MyDrive/')
        ? `/content/drive/${localFilePath}`
        : localFilePath;
      const pyStage = [
        'import pathlib, shutil',
        `src = pathlib.Path(${JSON.stringify(colabSrc)})`,
        `dst = pathlib.Path("/content/ComfyUI/input") / ${JSON.stringify(cleanName)}`,
        'dst.parent.mkdir(parents=True, exist_ok=True)',
        'if not src.is_file():',
        '    raise FileNotFoundError(f"Colab 源媒体不存在: {src}")',
        'if src.resolve() != dst.resolve():',
        '    shutil.copy2(str(src), str(dst))',
        'print("STAGED_OK")',
      ].join('\n');
      let stRes = await colabEngine.executePythonOnColab(runtime.endpoint, pyStage, 60);
      if (!stRes.stdout.includes('STAGED_OK')) {
        await colabEngine.refreshDriveFsShimToken(runtime.endpoint, true).catch(() => {});
        await colabEngine.mountDriveOnRuntime(runtime.endpoint).catch(() => {});
        stRes = await colabEngine.executePythonOnColab(runtime.endpoint, pyStage, 60);
      }
      if (!stRes.stdout.includes('STAGED_OK')) {
        throw new Error(`Colab 云盘素材拷贝至 input 目录失败: ${(stRes.error || stRes.stdout).slice(-200)}`);
      }
      return cleanName;
    }

    const bytes = await fs.readFile(localFilePath);
    await colabEngine.uploadFileToColab(runtime.endpoint, `content/ComfyUI/input/${cleanName}`, bytes);
    return cleanName;
  }

  async freeLocalBackendVram(backendId?: string): Promise<{ freed: string[] }> {
    const state = await this.getState();
    const targets = state.backends.filter(
      (b): b is ComfyNodeBackendConfig =>
        b.kind === 'comfyui-node' && b.enabled && (!backendId || b.id === backendId),
    );
    const freed: string[] = [];
    for (const node of targets) {
      await freeComfyNodeVram(node);
      freed.push(node.name);
    }
    return { freed };
  }
}

export const backendRegistry = new BackendRegistry();
