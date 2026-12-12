import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
  type McpUiHostContext,
} from '@modelcontextprotocol/ext-apps';
import type {
  AssetsData,
  ComputeData,
  HostCapabilities,
  MediaPreviewResult,
  OverviewData,
  RequestsData,
  SettingsData,
  TabId,
  TimelineData,
  WorkflowsData,
} from '../types';
import { runDemoTool } from './demo-simulator';

export type StandaloneMode = 'demo' | 'live_http';

export interface LiveHttpConfig {
  mode: StandaloneMode;
  baseUrl: string;
  apiKey: string;
  rememberInLocalStorage: boolean;
}

export interface LaunchPayload {
  initialTab?: TabId;
  focusId?: string;
}

export interface TransportState {
  isMcpApp: boolean;
  connected: boolean;
  capabilities: HostCapabilities;
  hostTheme?: 'light' | 'dark';
  launch: LaunchPayload;
  standaloneConfig: LiveHttpConfig;
}

const SESSION_CONFIG_KEY = 'ds-standalone-config-v1';
const LOCAL_CONFIG_KEY = 'ds-standalone-config-persist-v1';

function loadInitialStandaloneConfig(): LiveHttpConfig {
  const fallback: LiveHttpConfig = {
    mode: 'demo',
    baseUrl: '',
    apiKey: '',
    rememberInLocalStorage: false,
  };
  try {
    const sess = window.sessionStorage.getItem(SESSION_CONFIG_KEY);
    if (sess) {
      const parsed = JSON.parse(sess) as Partial<LiveHttpConfig>;
      return {
        mode: parsed.mode === 'live_http' && parsed.baseUrl && parsed.apiKey ? 'live_http' : 'demo',
        baseUrl: typeof parsed.baseUrl === 'string' ? parsed.baseUrl : '',
        apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
        rememberInLocalStorage: Boolean(parsed.rememberInLocalStorage),
      };
    }
  } catch {
    // Ignore storage restriction
  }
  try {
    const persisted = window.localStorage.getItem(LOCAL_CONFIG_KEY);
    if (persisted) {
      const parsed = JSON.parse(persisted) as Partial<LiveHttpConfig>;
      return {
        mode: parsed.mode === 'live_http' && parsed.baseUrl && parsed.apiKey ? 'live_http' : 'demo',
        baseUrl: typeof parsed.baseUrl === 'string' ? parsed.baseUrl : '',
        apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
        rememberInLocalStorage: true,
      };
    }
  } catch {
    // Ignore storage restriction
  }
  return fallback;
}

function saveStandaloneConfig(cfg: LiveHttpConfig): void {
  try {
    window.sessionStorage.setItem(SESSION_CONFIG_KEY, JSON.stringify(cfg));
  } catch {
    // Ignore
  }
  try {
    if (cfg.rememberInLocalStorage) {
      window.localStorage.setItem(LOCAL_CONFIG_KEY, JSON.stringify(cfg));
    } else {
      window.localStorage.removeItem(LOCAL_CONFIG_KEY);
    }
  } catch {
    // Ignore
  }
}

function parseTab(val: unknown): TabId | undefined {
  const allowed: TabId[] = ['compute', 'requests', 'assets', 'timeline', 'workflows', 'settings'];
  return typeof val === 'string' && allowed.includes(val as TabId) ? (val as TabId) : undefined;
}

class StudioTransportClient {
  private app: App | null = null;
  private initPromise: Promise<void> | null = null;
  private listeners = new Set<(state: TransportState) => void>();
  private state: TransportState;

  constructor() {
    const inIframe = typeof window !== 'undefined' && window.parent !== window;
    this.state = {
      isMcpApp: inIframe,
      connected: !inIframe,
      capabilities: {
        serverTools: false,
        message: false,
        updateModelContext: false,
        openLinks: !inIframe,
        standalone: !inIframe,
      },
      launch: {},
      standaloneConfig: loadInitialStandaloneConfig(),
    };
  }

  getState(): TransportState {
    return this.state;
  }

  subscribe(listener: (state: TransportState) => void): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const cb of this.listeners) {
      cb(this.state);
    }
  }

  private applyHostContext(ctx: McpUiHostContext | undefined): void {
    if (!ctx) return;
    if (ctx.theme === 'dark' || ctx.theme === 'light') {
      applyDocumentTheme(ctx.theme);
      this.state = { ...this.state, hostTheme: ctx.theme };
    }
    if (ctx.styles?.variables) {
      applyHostStyleVariables(ctx.styles.variables);
    }
  }

  async init(): Promise<void> {
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      if (!this.state.isMcpApp) {
        this.emit();
        return;
      }

      const app = new App({ name: 'Director Studio', version: '1.0.0' }, {});
      this.app = app;

      // Register ALL handlers BEFORE app.connect() so no initial notification is missed
      app.ontoolinput = ({ arguments: args }) => {
        if (args && typeof args === 'object') {
          const rec = args as Record<string, unknown>;
          const initialTab = parseTab(rec.tab);
          const focusId = typeof rec.focusId === 'string' ? rec.focusId : undefined;
          if (initialTab || focusId) {
            this.state = {
              ...this.state,
              launch: {
                initialTab: initialTab ?? this.state.launch.initialTab,
                focusId: focusId ?? this.state.launch.focusId,
              },
            };
            this.emit();
          }
        }
      };

      app.ontoolresult = (result) => {
        const sc = result?.structuredContent as Record<string, unknown> | undefined;
        if (sc) {
          const initialTab = parseTab(sc.initialTab ?? sc.tab);
          const focusId = typeof sc.focusId === 'string' ? sc.focusId : undefined;
          if (initialTab || focusId) {
            this.state = {
              ...this.state,
              launch: {
                initialTab: initialTab ?? this.state.launch.initialTab,
                focusId: focusId ?? this.state.launch.focusId,
              },
            };
            this.emit();
          }
        }
      };

      app.onhostcontextchanged = (ctx) => {
        this.applyHostContext(ctx);
        this.emit();
      };

      try {
        await Promise.race([
          app.connect(),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('MCP App handshake timeout')), 3500),
          ),
        ]);
        const hostCaps = app.getHostCapabilities();
        this.applyHostContext(app.getHostContext());
        this.state = {
          ...this.state,
          connected: true,
          capabilities: {
            serverTools: Boolean(hostCaps?.serverTools),
            message: Boolean(hostCaps?.message),
            updateModelContext: Boolean(hostCaps?.updateModelContext),
            openLinks: Boolean(hostCaps?.openLinks),
            standalone: false,
          },
        };
      } catch {
        // Fallback cleanly to standalone sandbox if opened in a generic iframe preview
        this.state = {
          ...this.state,
          isMcpApp: false,
          connected: true,
          capabilities: {
            serverTools: false,
            message: false,
            updateModelContext: false,
            openLinks: true,
            standalone: true,
          },
        };
      }
      this.emit();
    })();

    return this.initPromise;
  }

  setStandaloneConfig(next: Partial<LiveHttpConfig>): LiveHttpConfig {
    const merged: LiveHttpConfig = {
      ...this.state.standaloneConfig,
      ...next,
    };
    if (merged.baseUrl) {
      merged.baseUrl = merged.baseUrl.trim().replace(/\/+$/, '');
    }
    if (merged.apiKey) {
      merged.apiKey = merged.apiKey.trim();
    }
    saveStandaloneConfig(merged);
    this.state = { ...this.state, standaloneConfig: merged };
    this.emit();
    return merged;
  }

  async testLiveConnection(baseUrl: string, apiKey: string): Promise<{ ok: boolean; message: string }> {
    const cleanUrl = baseUrl.trim().replace(/\/+$/, '');
    const cleanKey = apiKey.trim();
    if (!cleanUrl || !cleanKey) {
      return { ok: false, message: 'URL and Bearer API key are required.' };
    }
    try {
      const res = await fetch(`${cleanUrl}/api/studio/v1/compute/backends`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${cleanKey}`,
          Accept: 'application/json',
        },
      });
      if (!res.ok) {
        return { ok: false, message: `HTTP ${res.status} ${res.statusText}` };
      }
      return { ok: true, message: `Connected (${res.status} OK)` };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : 'Network or CORS error',
      };
    }
  }

  private async liveFetch<T = unknown>(
    path: string,
    options: { method?: 'GET' | 'POST' | 'DELETE'; body?: unknown } = {},
  ): Promise<T> {
    const { baseUrl, apiKey } = this.state.standaloneConfig;
    const url = `${baseUrl}${path}`;
    const headers: Record<string, string> = {
      Authorization: `Bearer ${apiKey}`,
      Accept: 'application/json',
    };
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    const res = await fetch(url, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}: ${txt || res.statusText}`);
    }
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('application/json')) {
      return (await res.json()) as T;
    }
    return {} as T;
  }

  private async callLiveHttpTool<T = unknown>(
    name: string,
    args: Record<string, unknown> = {},
  ): Promise<T> {
    const { baseUrl } = this.state.standaloneConfig;
    const liveConn = {
      mode: 'http' as const,
      label: 'HTTPS Live',
      endpoint: baseUrl,
      webBaseUrl: baseUrl,
      authenticated: true,
    };

    switch (name) {
      case 'app_studio_compute': {
        const [backends, colab] = await Promise.all([
          this.liveFetch<Record<string, unknown>>('/api/studio/v1/compute/backends'),
          this.liveFetch<Record<string, unknown>>('/api/studio/v1/compute/colab', {
            method: 'POST',
            body: { action: 'racer_dashboard', force: Boolean(args.force) },
          }).catch(() => ({})),
        ]);
        const fallback = await runDemoTool<ComputeData>('app_studio_compute');
        return {
          ...fallback,
          ...backends,
          connection: liveConn,
          colab: {
            ...fallback.colab,
            ...((colab as { colab?: ComputeData['colab'] }).colab ?? (colab as ComputeData['colab'])),
          },
        } as T;
      }

      case 'app_studio_overview': {
        const compute = await this.callLiveHttpTool<ComputeData>('app_studio_compute');
        const reqs = await this.callLiveHttpTool<RequestsData>('app_studio_requests', { action: 'list' }).catch(
          () => ({ requests: [], tasks: [] }),
        );
        const overview: OverviewData = {
          connection: liveConn,
          localGpuOnline: compute.localGpu.online,
          localGpuName: compute.localGpu.name,
          localVramUsedGb: compute.localGpu.vramUsedGb,
          localVramTotalGb: compute.localGpu.vramTotalGb,
          activeColabCount: compute.colab.runtimes.filter((r) => r.status === 'running').length,
          activeRacesCount: compute.colab.races.filter((r) => r.status === 'racing').length,
          queuedRequests: reqs.requests.filter((r) => r.status === 'queued').length,
          runningRequests: reqs.requests.filter((r) => r.status === 'running').length,
          assetsCount: 0,
          refpacksCount: 0,
          modelsCount: 0,
          deploymentsCount: 0,
          updatedAt: new Date().toISOString(),
        };
        return overview as T;
      }

      case 'app_studio_compute_action': {
        if (args.action === 'free_local_vram') {
          await this.liveFetch('/api/studio/v1/compute/vram-free', { method: 'POST', body: {} });
        } else {
          await this.liveFetch('/api/studio/v1/compute/colab', { method: 'POST', body: args });
        }
        const compute = await this.callLiveHttpTool<ComputeData>('app_studio_compute', { force: true });
        return { ok: true, compute } as T;
      }

      case 'app_studio_requests': {
        if (args.action === 'cancel' && args.id) {
          await this.liveFetch(`/api/studio/v1/requests/${encodeURIComponent(String(args.id))}/cancel`, {
            method: 'POST',
            body: {},
          }).catch(() =>
            this.liveFetch(`/api/studio/v1/tasks/${encodeURIComponent(String(args.id))}`, { method: 'DELETE' }),
          );
        }
        const [reqRes, taskRes] = await Promise.all([
          this.liveFetch<Record<string, unknown>>('/api/studio/v1/requests/query', {
            method: 'POST',
            body: { limit: 40 },
          }).catch(() => ({} as Record<string, unknown>)),
          this.liveFetch<Record<string, unknown>>('/api/studio/v1/tasks').catch(
            () => ({} as Record<string, unknown>),
          ),
        ]);
        return {
          requests: (reqRes.requests ?? reqRes.items ?? []) as RequestsData['requests'],
          tasks: (taskRes.tasks ?? taskRes.items ?? []) as RequestsData['tasks'],
        } as T;
      }

      case 'app_studio_assets': {
        if (args.action === 'delete' && args.id) {
          // Mutations must surface failures (no silent catch), otherwise the UI shows a success toast.
          await this.liveFetch(`/api/studio/v1/assets/${encodeURIComponent(String(args.id))}/delete`, {
            method: 'POST',
            body: {},
          });
        } else if (args.action === 'scan_loras') {
          await this.liveFetch('/api/studio/v1/lora-assets/scan', { method: 'POST', body: {} });
        }
        const [assetsRes, refRes, loraRes, storRes] = await Promise.all([
          this.liveFetch<Record<string, unknown>>('/api/studio/v1/assets').catch(
            () => ({} as Record<string, unknown>),
          ),
          this.liveFetch<Record<string, unknown>>('/api/studio/v1/refpacks').catch(
            () => ({} as Record<string, unknown>),
          ),
          this.liveFetch<Record<string, unknown>>('/api/studio/v1/lora-assets').catch(
            () => ({} as Record<string, unknown>),
          ),
          this.liveFetch<Record<string, unknown>>('/api/studio/v1/storage/library').catch(
            () => ({} as Record<string, unknown>),
          ),
        ]);
        return {
          assets: (assetsRes.assets ?? assetsRes.items ?? []) as AssetsData['assets'],
          refpacks: (refRes.refpacks ?? refRes.items ?? []) as AssetsData['refpacks'],
          loras: (loraRes.loras ?? loraRes.items ?? []) as AssetsData['loras'],
          storage: {
            totalGb: Number(storRes.totalGb ?? 512),
            usedGb: Number(storRes.usedGb ?? 0),
            cacheGb: Number(storRes.cacheGb ?? 0),
            itemsCount: Number(storRes.itemsCount ?? 0),
          },
        } as T;
      }

      case 'app_studio_timeline': {
        if (args.action && args.action !== 'list') {
          // These GPU/timeline mutations need the server-side contract (project routing, async submit,
          // supervision state machine) implemented in the MCP server; posting the raw UI args here would
          // run them against the backend's default project.
          throw new Error(
            'Timeline actions are not supported in standalone live mode; use the Antigravity Director Studio panel or the Studio web UI.',
          );
        }
        const [obvpmRes, filmRes, vlogRes] = await Promise.all([
          this.liveFetch<Record<string, unknown>>('/api/studio/v1/obvpm/overview').catch(
            () => ({} as Record<string, unknown>),
          ),
          this.liveFetch<Record<string, unknown>>('/api/studio/v1/film/state', {
            method: 'POST',
            body: args.projectId ? { project: args.projectId, projectId: args.projectId } : {},
          }).catch(() => ({} as Record<string, unknown>)),
          this.liveFetch<Record<string, unknown>>('/api/studio/v1/vlog/overview').catch(
            () => ({} as Record<string, unknown>),
          ),
        ]);
        const fallback = await runDemoTool<TimelineData>('app_studio_timeline');
        return {
          projects: (filmRes.projects ?? obvpmRes.projects ?? fallback.projects) as TimelineData['projects'],
          activeProjectId: String(filmRes.activeProjectId ?? args.projectId ?? fallback.activeProjectId),
          shots: (filmRes.shots ?? obvpmRes.shots ?? []) as TimelineData['shots'],
          supervision: (filmRes.supervision ?? []) as TimelineData['supervision'],
          vlog: (Object.keys(vlogRes).length > 0 ? (vlogRes as unknown as TimelineData['vlog']) : fallback.vlog),
        } as T;
      }

      case 'app_studio_workflows': {
        if (args.action === 'run_model') {
          const modelId = String(args.modelId ?? args.id ?? '');
          if (!modelId) throw new Error('modelId is required');
          const modelPath = modelId.split('/').map((seg) => encodeURIComponent(seg)).join('/');
          await this.liveFetch(`/api/studio/v1/models/${modelPath}/infer`, { method: 'POST', body: args });
        } else if (args.action === 'submit_task') {
          await this.liveFetch('/api/studio/v1/tasks', { method: 'POST', body: args });
        } else if (args.action === 'run_deployment' && args.deploymentId) {
          await this.liveFetch(`/api/studio/v1/deployments/${encodeURIComponent(String(args.deploymentId))}/inference`, {
            method: 'POST',
            body: args,
          });
        } else if (args.action === 'delete_deployment' && args.deploymentId) {
          await this.liveFetch(`/api/studio/v1/deployments/${encodeURIComponent(String(args.deploymentId))}`, {
            method: 'DELETE',
          });
        }
        const [modelsRes, tplRes, depRes, capRes] = await Promise.all([
          this.liveFetch<Record<string, unknown>>('/api/studio/v1/models').catch(
            () => ({} as Record<string, unknown>),
          ),
          this.liveFetch<Record<string, unknown>>('/api/studio/v1/templates').catch(
            () => ({} as Record<string, unknown>),
          ),
          this.liveFetch<Record<string, unknown>>('/api/studio/v1/deployments').catch(
            () => ({} as Record<string, unknown>),
          ),
          this.liveFetch<Record<string, unknown>>('/api/studio/v1/capsules').catch(
            () => ({} as Record<string, unknown>),
          ),
        ]);
        return {
          models: ((modelsRes.models ?? modelsRes.items ?? []) as Array<Record<string, unknown>>).map((m) => ({
            ...m,
            id: String(m.modelId ?? m.id ?? ''),
            name: String(m.name ?? m.modelId ?? m.id ?? 'Model'),
            tags: Array.isArray(m.tags) ? m.tags : [],
          })) as unknown as WorkflowsData['models'],
          templates: (tplRes.templates ?? tplRes.items ?? []) as WorkflowsData['templates'],
          deployments: (depRes.deployments ?? depRes.items ?? []) as WorkflowsData['deployments'],
          capsules: (capRes.capsules ?? capRes.items ?? []) as WorkflowsData['capsules'],
        } as T;
      }

      case 'app_studio_media_preview': {
        const urlOrPath = String(args.urlOrPath ?? '');
        if (!urlOrPath) return { error: 'Empty path' } as T;
        if (urlOrPath.startsWith('data:') || urlOrPath.startsWith('http://') || urlOrPath.startsWith('https://')) {
          return { dataUrl: urlOrPath, mimeType: 'image/png' } as T;
        }
        const clean = urlOrPath.startsWith('/') ? urlOrPath : `/${urlOrPath}`;
        return { dataUrl: `${baseUrl}${clean}`, mimeType: 'image/png' } as T;
      }

      case 'app_studio_settings': {
        return {
          webBaseUrl: baseUrl,
          autoRefreshSec: 15,
          defaultTab: 'compute',
          connectionMode: 'http',
        } as T;
      }

      default:
        return {} as T;
    }
  }

  async callTool<T = unknown>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    await this.init();

    if (this.state.isMcpApp && this.app) {
      const res = await this.app.callServerTool({
        name,
        arguments: args,
      });
      if (res.isError) {
        const msg = res.content
          ?.map((c) => (c.type === 'text' ? c.text : ''))
          .filter(Boolean)
          .join(' ');
        throw new Error(msg || `Tool ${name} returned an error`);
      }
      if (res.structuredContent !== undefined) {
        return res.structuredContent as T;
      }
      const firstText = res.content?.find((c) => c.type === 'text');
      if (firstText && firstText.type === 'text') {
        try {
          return JSON.parse(firstText.text) as T;
        } catch {
          return { text: firstText.text } as T;
        }
      }
      return {} as T;
    }

    if (
      this.state.standaloneConfig.mode === 'live_http' &&
      this.state.standaloneConfig.baseUrl &&
      this.state.standaloneConfig.apiKey
    ) {
      return this.callLiveHttpTool<T>(name, args);
    }

    return runDemoTool<T>(name, args);
  }

  async sendAgentMessage(text: string): Promise<{ ok: boolean; error?: string }> {
    if (!this.state.isMcpApp || !this.app || !this.state.capabilities.message) {
      return { ok: false, error: 'Agent messaging is unavailable on this surface.' };
    }
    const res = await this.app.sendMessage({
      role: 'user',
      content: [{ type: 'text', text }],
    });
    return { ok: !res.isError, error: res.isError ? 'Host rejected message' : undefined };
  }

  async updateAgentContext(text: string): Promise<{ ok: boolean; error?: string }> {
    if (!this.state.isMcpApp || !this.app || !this.state.capabilities.updateModelContext) {
      return { ok: false, error: 'Model context update is unavailable on this surface.' };
    }
    await this.app.updateModelContext({
      content: [{ type: 'text', text }],
    });
    return { ok: true };
  }

  async openExternalLink(url: string): Promise<{ ok: boolean; error?: string }> {
    if (!url || (!url.startsWith('http://') && !url.startsWith('https://'))) {
      return { ok: false, error: 'Invalid URL' };
    }
    if (this.state.isMcpApp && this.app) {
      if (this.state.capabilities.openLinks) {
        const res = await this.app.openLink({ url });
        if (!res.isError) return { ok: true };
      }
      try {
        await this.callTool('app_studio_assets', { action: 'open_resource', url });
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : 'Host denied link' };
      }
    }
    window.open(url, '_blank', 'noopener,noreferrer');
    return { ok: true };
  }

  async openResource(target: {
    id?: string;
    url?: string;
    localPath?: string;
  }): Promise<{ ok: boolean; openedTarget?: string; error?: string }> {
    const cleanUrl =
      target.url && (target.url.startsWith('https://') || target.url.startsWith('http://'))
        ? target.url
        : undefined;

    if (this.state.isMcpApp && this.app) {
      try {
        const res = await this.callTool<{ ok?: boolean; openedTarget?: string }>('app_studio_assets', {
          action: 'open_resource',
          ...(target.id ? { id: target.id } : {}),
          ...(cleanUrl ? { url: cleanUrl } : {}),
          ...(target.localPath ? { localPath: target.localPath } : {}),
        });
        return { ok: true, openedTarget: res.openedTarget || cleanUrl || target.localPath };
      } catch (err) {
        if (cleanUrl) {
          return this.openExternalLink(cleanUrl);
        }
        return { ok: false, error: err instanceof Error ? err.message : 'Unable to open resource' };
      }
    }

    if (cleanUrl) {
      window.open(cleanUrl, '_blank', 'noopener,noreferrer');
      return { ok: true, openedTarget: cleanUrl };
    }
    return { ok: false, error: 'No cloud URL available in browser sandbox mode' };
  }
}

export const transport = new StudioTransportClient();

export type {
  AssetsData,
  ComputeData,
  MediaPreviewResult,
  OverviewData,
  RequestsData,
  SettingsData,
  TimelineData,
  WorkflowsData,
};
