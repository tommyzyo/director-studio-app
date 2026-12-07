/**
 * Dual-transport bridge client (SSH agent CLI, HTTPS Bearer API, or Demo mode),
 * media preview proxy (<= 1.5 MiB data URLs under strict CSP), and persisted UI settings.
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Agent, fetch as undiciFetch } from 'undici';
import { z } from 'zod';
import { handleDemoRequest, renderDemoPreviewSvg, type DemoHttpMethod } from './demo-data.js';

export type TransportMode = 'ssh' | 'http' | 'demo';
export type StudioTab = 'compute' | 'requests' | 'assets' | 'timeline' | 'workflows' | 'settings';
export type HttpMethod = DemoHttpMethod;

export interface StudioConnectionInfo {
  mode: TransportMode;
  label: string;
  endpoint?: string;
  webBaseUrl?: string;
  authenticated?: boolean;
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
  mimeType?: string;
  bytes?: number;
  error?: string;
}

const MAX_MEDIA_BYTES = 1_572_864; // 1.5 MiB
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

let cachedCaAgent: { path: string; agent: Agent } | null = null;

function getDataDir(): string {
  const envDir = process.env.DIRECTOR_STUDIO_APP_DATA_DIR?.trim();
  if (envDir) return envDir;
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
  if (process.env.DIRECTOR_SSH_TARGET?.trim()) return 'ssh';
  if (process.env.STUDIO_BASE_URL?.trim() && process.env.STUDIO_API_KEY?.trim()) return 'http';
  return 'demo';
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
  const mode = getTransportMode();
  const settings = await loadSettings();
  const webBaseUrl = settings.webBaseUrl || getDefaultWebBaseUrl() || undefined;

  if (mode === 'ssh') {
    const target = process.env.DIRECTOR_SSH_TARGET?.trim() ?? '';
    return {
      mode: 'ssh',
      label: 'SSH Live',
      endpoint: target.includes('@') ? target.split('@').pop() : target,
      webBaseUrl,
      authenticated: true,
    };
  }

  if (mode === 'http') {
    const baseUrl = process.env.STUDIO_BASE_URL?.trim().replace(/\/+$/, '');
    return {
      mode: 'http',
      label: 'HTTPS Live',
      endpoint: baseUrl,
      webBaseUrl: webBaseUrl ?? baseUrl,
      authenticated: true,
    };
  }

  return {
    mode: 'demo',
    label: 'Demo Sandbox',
    webBaseUrl,
    authenticated: false,
  };
}

function getHttpDispatcher(): Agent | undefined {
  const caPath = process.env.STUDIO_CA_BUNDLE?.trim();
  if (!caPath) return undefined;
  if (cachedCaAgent && cachedCaAgent.path === caPath) return cachedCaAgent.agent;
  const ca = fsSync.readFileSync(caPath, 'utf-8');
  const agent = new Agent({ connect: { ca } });
  cachedCaAgent = { path: caPath, agent };
  return agent;
}

function quoteRemoteArg(arg: string): string {
  if (/^[A-Za-z0-9_./:=?&,+-]+$/.test(arg)) return arg;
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
  method: HttpMethod,
  pathname: string,
  operation: string,
  body?: unknown,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<BridgeResponse> {
  const target = process.env.DIRECTOR_SSH_TARGET?.trim();
  if (!target) {
    throw new Error('DIRECTOR_SSH_TARGET is not configured');
  }
  const remoteNode = process.env.DIRECTOR_REMOTE_NODE?.trim() || DEFAULT_REMOTE_NODE;
  const remoteAgentCli = process.env.DIRECTOR_REMOTE_AGENT_CLI?.trim() || DEFAULT_REMOTE_AGENT_CLI;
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

        if (hasBody) {
          child.stdin.write(JSON.stringify(body));
        }
        child.stdin.end();
      }),
  );
}

async function callViaSsh(
  method: HttpMethod,
  pathname: string,
  operation: string,
  body?: unknown,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<BridgeResponse> {
  try {
    return await callViaSshOnce(method, pathname, operation, body, timeoutMs);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!SSH_TRANSIENT_RESET_RE.test(msg)) {
      throw err;
    }
    await delay(SSH_RETRY_DELAY_MS);
    return callViaSshOnce(method, pathname, operation, body, timeoutMs);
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
): Promise<BridgeResponse> {
  const dispatcher = getHttpDispatcher();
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
  method: HttpMethod,
  pathname: string,
  body?: unknown,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<BridgeResponse> {
  const baseUrl = process.env.STUDIO_BASE_URL?.trim().replace(/\/+$/, '');
  const apiKey = process.env.STUDIO_API_KEY?.trim();
  if (!baseUrl || !apiKey) {
    throw new Error('STUDIO_BASE_URL and STUDIO_API_KEY are required for HTTP transport');
  }

  const mapped = mapWorkspacePathToStudioV1(pathname);
  const primaryRes = await fetchJsonHttp(`${baseUrl}${mapped.primaryPath}`, method, apiKey, body, timeoutMs);

  if ((primaryRes.status === 404 || primaryRes.status === 405 || primaryRes.status === 501) && mapped.fallbackPath) {
    const fallbackRes = await fetchJsonHttp(`${baseUrl}${mapped.fallbackPath}`, method, apiKey, body, timeoutMs);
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

export async function callStudio<T = unknown>(
  method: HttpMethod,
  pathname: string,
  operation = method === 'GET' ? 'project.read' : 'workflow.save',
  body?: unknown,
  options?: { timeoutMs?: number },
): Promise<BridgeResponse<T>> {
  const mode = getTransportMode();
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  if (mode === 'ssh') {
    return (await callViaSsh(method, pathname, operation, body, timeoutMs)) as BridgeResponse<T>;
  }
  if (mode === 'http') {
    return (await callViaHttp(method, pathname, body, timeoutMs)) as BridgeResponse<T>;
  }
  return handleDemoRequest(method, pathname, body) as BridgeResponse<T>;
}

export async function fetchMediaPreviewDataUrl(mediaPathOrUrl: string): Promise<MediaPreviewPayload> {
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
    const bytes = header.includes(';base64')
      ? Buffer.from(dataPart, 'base64').byteLength
      : Buffer.byteLength(decodeURIComponent(dataPart), 'utf-8');
    if (bytes > MAX_MEDIA_BYTES) {
      return { error: `Media preview exceeds ${MAX_MEDIA_BYTES} byte limit (${bytes} bytes)` };
    }
    return { dataUrl: trimmed, mimeType, bytes };
  }

  const mode = getTransportMode();

  if (mode === 'demo') {
    const label = trimmed.split('/').filter(Boolean).slice(-2).join('/') || 'Preview';
    return renderDemoPreviewSvg(label);
  }

  if (mode === 'ssh') {
    const res = await callViaSsh('GET', trimmed, 'project.read', undefined, 20_000);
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

  // HTTP mode
  const baseUrl = process.env.STUDIO_BASE_URL?.trim().replace(/\/+$/, '') || '';
  const apiKey = process.env.STUDIO_API_KEY?.trim() || '';
  let targetUrl = trimmed;
  let attachAuth = false;

  if (trimmed.startsWith('/')) {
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

  const dispatcher = attachAuth ? getHttpDispatcher() : undefined;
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
