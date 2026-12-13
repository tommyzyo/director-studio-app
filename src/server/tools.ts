/**
 * MCP App tool & resource registration for Director Studio.
 * Exposes:
 *  - `director_open_studio` (model-visible UI cockpit launcher)
 *  - `ui://director-studio/app.html` (MCP App single-file UI resource)
 *  - 10 `visibility: ['app']` UI-only backend tools (Colab OAuth, Racer, Backend Registry CRUD,
 *    Requests, Assets & RefPacks, OBVPM Timeline, Workflows, Media Preview, Settings).
 */

import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import {
  H3_COLD_START_CAPSULES,
  UNIFIED_CAPSULE_TEMPLATE_ID,
  type H3ColdStartCapsule,
} from '../shared/h3-catalog.js';
import {
  backendRegistry,
  sanitizeBackendView,
  type GlobalRoutingPolicy,
} from './backends/backend-registry.js';
import { probeComfyNode, type ComfyNodeBackendConfig } from './backends/comfyui-client.js';
import {
  callStudio,
  callStudioAdapter,
  fetchMediaPreviewDataUrl,
  getConnectionInfo,
  loadSettings,
  resolveActiveStudioApiAdapter,
  saveSettings,
  type StudioConnectionInfo,
} from './bridge.js';
import { colabEngine } from './colab/colab-engine.js';
import { studioWorkspace } from './workspace/studio-workspace.js';

export const APP_VERSION = '1.0.0';
export const RESOURCE_URI = 'ui://director-studio/app.html';

const TAB_ENUM = z.enum(['compute', 'requests', 'assets', 'timeline', 'workflows', 'settings']);
const POLICY_ENUM = z.enum(['local_gpu', 'colab_live', 'dry_run']);

const OP_READ = 'project.read';
const OP_TASK_READ = 'simulation.read';
const OP_PREVIEW = 'workflow.preview';
const OP_SAVE = 'workflow.save';
const OP_SIMULATE = 'workflow.simulate';

const JOB_TIMEOUT_MS = 120_000;
const DEMO_PROJECT_ID = 'proj-neon-noir';

function encodeModelIdPath(modelId: string): string {
  return modelId
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

function toComputePolicy(policy: unknown): string | undefined {
  switch (policy) {
    case 'local_gpu':
      return 'local_only';
    case 'colab_live':
      return 'colab_tier';
    case 'dry_run':
      return 'dry_run';
    default:
      return undefined;
  }
}

const BYTES_PER_GB = 1024 ** 3;
const BYTES_PER_MB = 1024 ** 2;

const APP_ONLY_META = {
  ui: {
    resourceUri: RESOURCE_URI,
    visibility: ['app'] as ('app' | 'model')[],
  },
};

async function isProxiedMode(): Promise<'demo' | 'studio_api' | 'standalone'> {
  if (backendRegistry.isExplicitDemoMode()) return 'demo';
  const adapter = await resolveActiveStudioApiAdapter();
  return adapter ? 'studio_api' : 'standalone';
}

function resolveUiHtmlPath(): string {
  const override = process.env.DIRECTOR_STUDIO_APP_UI_HTML?.trim();
  if (override) return override;

  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(moduleDir, 'ui/index.html'),
    path.resolve(moduleDir, '../ui/index.html'),
    path.resolve(moduleDir, '../../dist/ui/index.html'),
    path.resolve(process.cwd(), 'dist/ui/index.html'),
  ];

  for (const candidate of candidates) {
    if (fsSync.existsSync(candidate)) return candidate;
  }
  return candidates[candidates.length - 1];
}

export async function loadUiHtmlWithVersion(): Promise<string> {
  const htmlPath = resolveUiHtmlPath();
  let html: string;
  try {
    html = await fs.readFile(htmlPath, 'utf-8');
  } catch (err) {
    throw new Error(
      `Unable to read Director Studio UI bundle at "${htmlPath}". Run "npm run build:ui" first. (${(err as Error).message})`,
    );
  }

  const versionScript = `<script>window.__DS_APP_VERSION__=${JSON.stringify(APP_VERSION)};</script>`;
  if (/<\/head>/i.test(html)) {
    return html.replace(/<\/head>/i, `${versionScript}</head>`);
  }
  return `${versionScript}${html}`;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asArray<T = Record<string, unknown>>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

function toGbFromValues(gbValue: unknown, mbValue: unknown, bytesValue: unknown): number {
  if (typeof gbValue === 'number' && Number.isFinite(gbValue)) return Number(gbValue.toFixed(1));
  if (typeof bytesValue === 'number' && Number.isFinite(bytesValue)) {
    return Number((bytesValue / BYTES_PER_GB).toFixed(1));
  }
  if (typeof mbValue === 'number' && Number.isFinite(mbValue)) return Number((mbValue / 1024).toFixed(1));
  return 0;
}

function normalizeLocalGpu(raw: Record<string, unknown>) {
  const totalGb = toGbFromValues(raw.vramTotalGb, raw.vramTotalMb, raw.vramTotalBytes);
  const freeGbExplicit =
    typeof raw.vramFreeBytes === 'number' && Number.isFinite(raw.vramFreeBytes)
      ? Number((raw.vramFreeBytes / BYTES_PER_GB).toFixed(1))
      : typeof raw.vramFreeGb === 'number' && Number.isFinite(raw.vramFreeGb)
        ? Number(raw.vramFreeGb.toFixed(1))
        : typeof raw.vramFreeMb === 'number' && Number.isFinite(raw.vramFreeMb)
          ? Number((raw.vramFreeMb / 1024).toFixed(1))
          : undefined;

  const usedGb =
    typeof raw.vramUsedGb === 'number' && Number.isFinite(raw.vramUsedGb)
      ? Number(raw.vramUsedGb.toFixed(1))
      : typeof raw.vramUsedMb === 'number' && Number.isFinite(raw.vramUsedMb)
        ? Number((raw.vramUsedMb / 1024).toFixed(1))
        : typeof raw.vramUsedBytes === 'number' && Number.isFinite(raw.vramUsedBytes)
          ? Number((raw.vramUsedBytes / BYTES_PER_GB).toFixed(1))
          : freeGbExplicit !== undefined
            ? Number(Math.max(0, totalGb - freeGbExplicit).toFixed(1))
            : 0;

  const freeGb = freeGbExplicit ?? Number(Math.max(0, totalGb - usedGb).toFixed(1));
  const hasStatusSignal =
    'online' in raw || 'available' in raw || 'comfyStatus' in raw || 'comfyuiStatus' in raw || totalGb > 0;
  const online = hasStatusSignal
    ? Boolean(raw.online ?? raw.available ?? (raw.comfyStatus !== 'offline' && raw.comfyuiStatus !== 'offline'))
    : false;

  let comfyStatus: string | undefined;
  if (typeof raw.comfyStatus === 'string') {
    comfyStatus = raw.comfyStatus;
  } else if (typeof raw.comfyuiStatus === 'string') {
    comfyStatus = raw.comfyuiStatus;
  } else if ('online' in raw || 'comfyVersion' in raw || 'queueRunning' in raw) {
    comfyStatus = online
      ? `ComfyUI v${String(raw.comfyVersion || '')} (运行:${Number(raw.queueRunning ?? 0)} 排队:${Number(raw.queuePending ?? 0)})`
      : 'offline';
  }

  return {
    online,
    name: String(raw.deviceName || raw.name || 'Local GPU'),
    arch: typeof raw.arch === 'string' ? raw.arch : typeof raw.vendor === 'string' ? raw.vendor : undefined,
    vramTotalGb: totalGb,
    vramUsedGb: usedGb,
    vramFreeGb: freeGb,
    utilPercent:
      typeof raw.utilPercent === 'number'
        ? raw.utilPercent
        : typeof raw.utilizationPct === 'number'
          ? raw.utilizationPct
          : undefined,
    tempC: typeof raw.tempC === 'number' ? raw.tempC : undefined,
    comfyStatus,
    loadedModels: Array.isArray(raw.loadedModels)
      ? raw.loadedModels.map(String)
      : typeof raw.activeModel === 'string' && raw.activeModel
        ? [raw.activeModel]
        : [],
  };
}

function normalizeColabAccount(raw: Record<string, unknown>) {
  const ccu = asRecord(raw.ccu);
  const ccuRemaining =
    typeof ccu.currentBalance === 'number'
      ? ccu.currentBalance
      : typeof raw.balanceCcu === 'number'
        ? raw.balanceCcu
        : typeof raw.ccuRemaining === 'number'
          ? raw.ccuRemaining
          : undefined;

  const status = raw.frozen
    ? 'frozen'
    : raw.rateLimited412
      ? '412_cooldown'
      : String(raw.status || 'connected');

  return {
    id: typeof raw.id === 'string' ? raw.id : undefined,
    name: String(raw.email || raw.name || raw.label || raw.id || 'colab-account'),
    label: typeof raw.label === 'string' ? raw.label : undefined,
    tier: typeof raw.preferredGpu === 'string' ? raw.preferredGpu : typeof raw.tier === 'string' ? raw.tier : 'G4',
    activeCount: Number(raw.activeGpuCount ?? raw.assignmentsCount ?? raw.activeCount ?? 0),
    maxSlots: Number(raw.maxSlots ?? 4),
    ccuRemaining,
    frozen: Boolean(raw.frozen),
    status,
  };
}

function normalizeColabRuntime(raw: Record<string, unknown>) {
  const resources = asRecord(raw.resources);
  const rawStatus = typeof raw.status === 'string' ? raw.status : undefined;
  const status =
    rawStatus === 'running' || rawStatus === 'idle' || rawStatus === 'snoozed' || rawStatus === 'stopped'
      ? rawStatus
      : raw.isGhost
        ? 'idle'
        : 'running';

  const expiresAt =
    typeof raw.tokenExpiresAt === 'string'
      ? raw.tokenExpiresAt
      : typeof raw.expiresAt === 'string'
        ? raw.expiresAt
        : typeof raw.tokenExpiresInSeconds === 'number'
          ? new Date(Date.now() + raw.tokenExpiresInSeconds * 1000).toISOString()
          : undefined;

  return {
    id: String(raw.endpoint || raw.id || ''),
    account: String(raw.accountLabel || raw.accountEmail || raw.accountId || raw.account || ''),
    gpu: String(raw.accelerator || raw.gpu || 'GPU'),
    vramTotalGb: Number(resources.vramTotalGb ?? raw.vramTotalGb ?? 0),
    vramUsedGb: Number(resources.vramUsedGb ?? raw.vramUsedGb ?? 0),
    ramTotalGb: Number(resources.ramTotalGb ?? raw.ramTotalGb ?? 0),
    ramUsedGb: Number(resources.ramUsedGb ?? raw.ramUsedGb ?? 0),
    diskTotalGb: Number(resources.diskTotalGb ?? raw.diskTotalGb ?? 0),
    diskUsedGb: Number(resources.diskUsedGb ?? raw.diskUsedGb ?? 0),
    status,
    driveStatus: typeof raw.driveStatus === 'string' ? raw.driveStatus : undefined,
    driveAuthUrl: typeof raw.driveAuthUrl === 'string' ? raw.driveAuthUrl : undefined,
    driveError: typeof raw.driveError === 'string' ? raw.driveError : undefined,
    comfyStatus: typeof raw.comfyStatus === 'string' ? raw.comfyStatus : undefined,
    comfyVersion: typeof raw.comfyVersion === 'string' ? raw.comfyVersion : undefined,
    comfyError: typeof raw.comfyError === 'string' ? raw.comfyError : undefined,
    comfyUrl: typeof raw.comfyUrl === 'string' ? raw.comfyUrl : undefined,
    uptimeSec: typeof raw.uptimeSec === 'number' ? raw.uptimeSec : undefined,
    keepAliveEnabled: typeof raw.keepAliveEnabled === 'boolean' ? raw.keepAliveEnabled : undefined,
    expiresAt,
  };
}

function normalizeColabRace(raw: Record<string, unknown>) {
  let status: 'racing' | 'won' | 'stopped' | 'failed';
  if (raw.status === 'racing' || raw.status === 'won' || raw.status === 'stopped' || raw.status === 'failed') {
    status = raw.status;
  } else if (raw.status === 'running' || raw.status === 'cleaning') {
    status = 'racing';
  } else if (raw.status === 'completed') {
    status = 'won';
  } else {
    status = 'failed';
  }

  const wonCards = asArray<Record<string, unknown>>(raw.wonCards);
  const wonEndpoints = asArray<string>(raw.wonEndpoints);
  const startedMs = typeof raw.startedAt === 'string' ? Date.parse(raw.startedAt) : NaN;
  const finishedMs = typeof raw.finishedAt === 'string' ? Date.parse(raw.finishedAt) : NaN;
  const endMs = status === 'racing' || !Number.isFinite(finishedMs) ? Date.now() : finishedMs;
  const elapsedSec =
    typeof raw.elapsedSec === 'number'
      ? raw.elapsedSec
      : Number.isFinite(startedMs)
        ? Math.max(0, Math.round((endMs - startedMs) / 1000))
        : 0;

  return {
    id: String(raw.id || ''),
    status,
    gpus: asArray<unknown>(raw.selectedSpecs ?? raw.gpus).map(String),
    targetCount: Number(raw.targetCount ?? 1),
    account: Array.isArray(raw.accountLabels)
      ? raw.accountLabels.map(String).join(', ')
      : typeof raw.account === 'string'
        ? raw.account
        : undefined,
    autoMountComfy: typeof raw.autoMountComfy === 'boolean' ? raw.autoMountComfy : undefined,
    attempts: Number(raw.totalAttempts ?? raw.attempts ?? 0),
    elapsedSec,
    maxDurationSec: typeof raw.maxDurationSec === 'number' ? raw.maxDurationSec : 300,
    postBootStage: typeof raw.postBootStage === 'string' ? raw.postBootStage : undefined,
    lanes: Array.isArray(raw.lanes) ? raw.lanes : undefined,
    wonRuntimeId:
      typeof raw.wonRuntimeId === 'string'
        ? raw.wonRuntimeId
        : wonEndpoints[0] ?? (typeof wonCards[0]?.endpoint === 'string' ? wonCards[0].endpoint : undefined),
    message: typeof raw.statusMessage === 'string' ? raw.statusMessage : typeof raw.message === 'string' ? raw.message : undefined,
    startedAt: String(raw.startedAt || new Date().toISOString()),
    finishedAt: typeof raw.finishedAt === 'string' ? raw.finishedAt : undefined,
  };
}

function normalizeRequestStatus(raw: unknown): 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' {
  switch (String(raw || '').toLowerCase()) {
    case 'in_queue':
    case 'queued':
      return 'queued';
    case 'in_progress':
    case 'running':
      return 'running';
    case 'completed':
    case 'succeeded':
      return 'succeeded';
    case 'cancelled':
    case 'canceled':
      return 'cancelled';
    case 'failed':
    case 'error':
      return 'failed';
    default:
      return 'queued';
  }
}

function normalizeRequestItem(raw: Record<string, unknown>) {
  return {
    ...raw,
    id: String(raw.requestId ?? raw.id ?? ''),
    product: String(raw.product || 'studio'),
    model:
      typeof raw.targetName === 'string'
        ? raw.targetName
        : typeof raw.targetId === 'string'
          ? raw.targetId
          : typeof raw.model === 'string'
            ? raw.model
            : undefined,
    status: normalizeRequestStatus(raw.status),
    prompt:
      typeof raw.title === 'string'
        ? raw.title
        : typeof raw.stageMessage === 'string'
          ? raw.stageMessage
          : typeof raw.prompt === 'string'
            ? raw.prompt
            : undefined,
    progress:
      typeof raw.progressPct === 'number'
        ? raw.progressPct
        : typeof raw.progress === 'number'
          ? raw.progress
          : undefined,
    createdAt: String(raw.createdAt || new Date().toISOString()),
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : undefined,
    outputUrl: typeof raw.outputUrl === 'string' ? raw.outputUrl : undefined,
    error: typeof raw.error === 'string' ? raw.error : undefined,
  };
}

function normalizeTaskItem(raw: Record<string, unknown>) {
  return {
    ...raw,
    id: String(raw.id ?? raw.taskId ?? ''),
    title: String(raw.title || raw.templateName || raw.id || 'Task'),
    status: normalizeRequestStatus(raw.status),
    kind: 'task' as const,
  };
}

function okResult(text: string, structuredContent: Record<string, unknown>) {
  return {
    content: [{ type: 'text' as const, text }],
    structuredContent,
  };
}

function errResult(message: string, structuredContent: Record<string, unknown> = {}) {
  return {
    content: [{ type: 'text' as const, text: message }],
    structuredContent: { error: message, ...structuredContent },
    isError: true,
  };
}

function formatConnectionSummary(conn: StudioConnectionInfo, overview: Record<string, unknown>): string {
  const gpuName = String(overview.localGpuName || 'None');
  const vramUsed = Number(overview.localVramUsedGb ?? 0);
  const vramTotal = Number(overview.localVramTotalGb ?? 0);
  const colabCount = Number(overview.activeColabCount ?? 0);
  const races = Number(overview.activeRacesCount ?? 0);
  const running = Number(overview.runningRequests ?? 0);
  const queued = Number(overview.queuedRequests ?? 0);

  return [
    `Director Studio (${conn.label})`,
    `Colab: ${colabCount} live runtime(s), ${races} active race(s)`,
    `Local Backend: ${gpuName} (${vramUsed}/${vramTotal} GB VRAM)`,
    `Queue: ${running} running, ${queued} queued`,
  ].join(' | ');
}

async function fetchOverviewStructured() {
  const mode = await isProxiedMode();
  if (mode === 'standalone') {
    const [conn, colabSnap, localProbe, reqs, assets, wf] = await Promise.all([
      getConnectionInfo(),
      colabEngine.getDashboardSnapshot(false),
      backendRegistry.probeLocalBackends(),
      studioWorkspace.listRequests({ limit: 100 }),
      studioWorkspace.listAssetsData(),
      studioWorkspace.getWorkflowsData(),
    ]);

    const structured: Record<string, unknown> = {
      connection: conn,
      localGpuOnline: localProbe.primaryLocalGpu.online,
      localGpuName: localProbe.primaryLocalGpu.name,
      localVramUsedGb: localProbe.primaryLocalGpu.vramUsedGb,
      localVramTotalGb: localProbe.primaryLocalGpu.vramTotalGb,
      activeColabCount: colabSnap.runtimes.filter((r) => r.status === 'running').length,
      activeRacesCount: colabSnap.races.filter((r) => r.status === 'racing').length,
      queuedRequests: reqs.requests.filter((r) => r.status === 'queued').length,
      runningRequests: reqs.requests.filter((r) => r.status === 'running').length,
      assetsCount: assets.assets.length,
      refpacksCount: assets.refpacks.length,
      modelsCount: wf.models.length,
      deploymentsCount: wf.deployments.length,
      updatedAt: new Date().toISOString(),
    };
    return { conn, structured };
  }

  // Demo or Studio API Adapter mode
  const [connection, overviewRes, backendsRes, tasksRes] = await Promise.allSettled([
    getConnectionInfo(),
    callStudio('GET', '/api/personal/workspace/studio/overview', OP_READ),
    callStudio('GET', '/api/personal/workspace/studio/compute/backends', OP_READ),
    callStudio('GET', '/api/personal/workspace/tasks', OP_TASK_READ),
  ]);

  const conn: StudioConnectionInfo =
    connection.status === 'fulfilled'
      ? connection.value
      : { mode: 'demo', label: 'Demo Sandbox', authenticated: false };

  const ov =
    overviewRes.status === 'fulfilled' && overviewRes.value.status < 400
      ? asRecord(overviewRes.value.body)
      : {};
  const bk =
    backendsRes.status === 'fulfilled' && backendsRes.value.status < 400
      ? asRecord(backendsRes.value.body)
      : {};
  const tk =
    tasksRes.status === 'fulfilled' && tasksRes.value.status < 400
      ? asRecord(tasksRes.value.body)
      : {};

  const acct = asRecord(ov.account);
  const pool = asRecord(ov.colabPool ?? bk.colabPool);
  const poolAssignments = asArray<Record<string, unknown>>(pool.accounts).reduce(
    (sum, a) =>
      sum +
      (typeof a.assignmentsCount === 'number'
        ? a.assignmentsCount
        : asArray(a.assignments).length),
    0,
  );
  const localRaw = asRecord(
    Object.keys(asRecord(bk.localGpu)).length > 0 ? bk.localGpu : ov.localGpu,
  );
  const localGpu = normalizeLocalGpu(localRaw);
  const tasks = asArray<Record<string, unknown>>(tk.tasks).map(normalizeTaskItem);

  const localVramTotalGb =
    typeof ov.localVramTotalGb === 'number'
      ? ov.localVramTotalGb
      : typeof acct.localVramTotalGb === 'number'
        ? Number(acct.localVramTotalGb.toFixed(1))
        : localGpu.vramTotalGb;

  const localVramUsedGb =
    typeof ov.localVramUsedGb === 'number'
      ? ov.localVramUsedGb
      : typeof acct.localVramTotalGb === 'number' && typeof acct.localVramFreeGb === 'number'
        ? Number(Math.max(0, acct.localVramTotalGb - acct.localVramFreeGb).toFixed(1))
        : localGpu.vramUsedGb;

  const structured: Record<string, unknown> = {
    connection: conn,
    localGpuOnline: Boolean(ov.localGpuOnline ?? acct.localGpuOnline ?? localGpu.online),
    localGpuName: String(ov.localGpuName ?? acct.localGpuDevice ?? localGpu.name),
    localVramUsedGb,
    localVramTotalGb,
    activeColabCount: Number(
      ov.activeColabCount ??
        pool.activeCount ??
        pool.runningCount ??
        (asArray(pool.runtimes).length || undefined) ??
        bk.activeRuntimeCount ??
        (asArray(bk.runtimes).length || undefined) ??
        poolAssignments,
    ),
    activeRacesCount: Number(ov.activeRacesCount ?? ov.activeRaces ?? pool.activeRacesCount ?? 0),
    queuedRequests: Number(ov.queuedRequests ?? ov.queuedTasks ?? tasks.filter((t) => t.status === 'queued').length),
    runningRequests: Number(
      ov.runningRequests ?? acct.activeRequestsCount ?? tasks.filter((t) => t.status === 'running').length,
    ),
    assetsCount: Number(ov.assetsCount ?? ov.totalAssets ?? 0),
    refpacksCount: Number(ov.refpacksCount ?? 0),
    modelsCount: Number(ov.modelsCount ?? 0),
    deploymentsCount: Number(ov.deploymentsCount ?? 0),
    updatedAt: typeof ov.updatedAt === 'string' ? ov.updatedAt : new Date().toISOString(),
  };

  return { conn, structured };
}

let activeColdStartTemplateId = UNIFIED_CAPSULE_TEMPLATE_ID;
let activeColdStartProfile = 'director_all_in_one';

const KNOWN_CAPSULE_BY_TEMPLATE = new Map<string, H3ColdStartCapsule>(
  H3_COLD_START_CAPSULES.map((c) => [c.templateId, c]),
);

function inferExecutionPolicy(tags: string[], vramGb?: number, explicit?: unknown): 'local_gpu' | 'colab_live' | 'dry_run' {
  if (explicit === 'local_gpu' || explicit === 'colab_live' || explicit === 'dry_run') return explicit;
  if (explicit === 'colab_tier') return 'colab_live';
  if (tags.some((t) => t.includes('本地直跑') || t.includes('本地 0 CCU'))) return 'local_gpu';
  if (tags.some((t) => t.includes('云端') || t.includes('G4 热机'))) return 'colab_live';
  if (typeof vramGb === 'number' && vramGb > 24) return 'colab_live';
  return 'local_gpu';
}

function normalizeInputFields(rawFields: unknown) {
  const fields = asArray<Record<string, unknown>>(rawFields);
  return fields
    .map((f) => {
      const key = typeof f.key === 'string' ? f.key : '';
      if (!key) return null;
      const label = typeof f.label === 'string' ? f.label : key;
      const rawType = String(f.type || 'string').toLowerCase();
      if (rawType === 'enum' || Array.isArray(f.options)) {
        const options = asArray<unknown>(f.options).map(String);
        return {
          key,
          label,
          type: 'select' as const,
          defaultValue: f.defaultValue !== undefined ? String(f.defaultValue) : options[0] ?? '',
          options,
        };
      }
      if (rawType === 'boolean') {
        return {
          key,
          label,
          type: 'select' as const,
          defaultValue: String(Boolean(f.defaultValue)),
          options: ['true', 'false'],
        };
      }
      if (rawType === 'number' || rawType === 'integer') {
        return {
          key,
          label,
          type: 'number' as const,
          defaultValue: typeof f.defaultValue === 'number' ? f.defaultValue : Number(f.defaultValue ?? 0),
        };
      }
      return {
        key,
        label,
        type: 'text' as const,
        defaultValue: f.defaultValue !== undefined ? String(f.defaultValue) : '',
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);
}

function buildColdStartCapsuleFromTemplate(tpl: Record<string, unknown>): H3ColdStartCapsule | null {
  const id = String(tpl.id || tpl.slug || '');
  if (!id) return null;
  const known = KNOWN_CAPSULE_BY_TEMPLATE.get(id);
  const coldStart = asRecord(tpl.coldStart);
  const rawModels = asArray<Record<string, unknown>>(coldStart.models);
  if (rawModels.length === 0 && !known) return null;

  const models =
    rawModels.length > 0
      ? rawModels.map((m) => ({
          role: String(m.role || 'model'),
          filename: String(m.filename || ''),
          classType: String(m.classType || 'Loader'),
          inManifest: Boolean(m.inManifest),
        }))
      : known!.models;

  const rawBytesSum = rawModels.reduce(
    (sum, m) => sum + (typeof m.sizeBytes === 'number' && Number.isFinite(m.sizeBytes) ? m.sizeBytes : 0),
    0,
  );
  const weightGb =
    rawBytesSum > 0
      ? Number((rawBytesSum / 1e9).toFixed(1))
      : known?.weightGb ?? Number((models.length * 4.5).toFixed(1));

  const tags = asArray<unknown>(tpl.tags).map(String);
  const estimatedVram = typeof coldStart.estimatedVramGb === 'number' ? coldStart.estimatedVramGb : undefined;
  const isLocal =
    known?.targetRuntime === 'local_rocm' ||
    (tags.some((t) => t.includes('本地直跑')) && !tags.some((t) => t.includes('云端 GPU 专属')) && (estimatedVram ?? 22) <= 24);
  const targetRuntime: 'colab_cuda_g4' | 'local_rocm' = isLocal ? 'local_rocm' : 'colab_cuda_g4';
  const baseArchiveName =
    known?.baseArchiveName ??
    (targetRuntime === 'local_rocm' ? 'software-fixtures.tar.gz' : 'comfyui_cuda_capsule_v1.tar.gz');
  const bootSec = known?.bootSec ?? Math.max(45, Math.round(70 + weightGb * 1.1));
  const customNodeClasses =
    asArray<unknown>(coldStart.customNodeClasses).length > 0
      ? asArray<unknown>(coldStart.customNodeClasses).map(String)
      : known?.customNodeClasses ?? [];

  return {
    capsuleId: known?.capsuleId ?? `cap_${id}`,
    templateId: id,
    templateName: String(tpl.name || tpl.slug || id),
    family: typeof tpl.family === 'string' ? tpl.family : known?.family ?? 'minimax_h3',
    targetRuntime,
    baseArchiveName,
    bootSec,
    weightGb,
    preloadProfile:
      typeof coldStart.preloadProfile === 'string'
        ? coldStart.preloadProfile
        : known?.preloadProfile ?? 'director_all_in_one',
    customNodeClasses,
    models,
  };
}

function buildColdStartState(capsules: H3ColdStartCapsule[]) {
  if (capsules.length > 0 && !capsules.some((c) => c.templateId === activeColdStartTemplateId)) {
    activeColdStartTemplateId = capsules[0].templateId;
    activeColdStartProfile = capsules[0].preloadProfile || activeColdStartProfile;
  }
  const active = capsules.find((c) => c.templateId === activeColdStartTemplateId);
  return {
    activeTemplateId: activeColdStartTemplateId,
    activeProfile: active?.preloadProfile || activeColdStartProfile,
    strategy: 'single_unified_production_capsule',
    capsules,
  };
}

async function fetchComputeStructured(force = false) {
  const mode = await isProxiedMode();
  if (mode === 'standalone') {
    const [connection, colabSnap, localProbe, reg, coldStart] = await Promise.all([
      getConnectionInfo(),
      colabEngine.getDashboardSnapshot(force),
      backendRegistry.probeLocalBackends(force),
      backendRegistry.getState(),
      studioWorkspace.getColdStartState(),
    ]);

    return {
      connection,
      routingPolicy: reg.routingPolicy,
      pinnedBackendId: reg.pinnedBackendId,
      backends: reg.backends.map(sanitizeBackendView),
      localBackends: localProbe.perBackend,
      localGpu: {
        online: localProbe.primaryLocalGpu.online,
        name: localProbe.primaryLocalGpu.name,
        arch: localProbe.primaryLocalGpu.arch,
        vramTotalGb: localProbe.primaryLocalGpu.vramTotalGb,
        vramUsedGb: localProbe.primaryLocalGpu.vramUsedGb,
        vramFreeGb: localProbe.primaryLocalGpu.vramFreeGb,
        comfyStatus: localProbe.primaryLocalGpu.comfyStatus,
        loadedModels: [],
      },
      colab: {
        config: {
          routingPolicy: colabSnap.config.routingPolicy,
          activeAccountId: colabSnap.config.activeAccountId,
          proxyEnabled: colabSnap.config.proxyEnabled,
          defaultKeepAlive: colabSnap.config.defaultKeepAlive,
          driveRootPath: colabSnap.config.driveRootPath,
          capsuleArchiveName: colabSnap.config.capsuleArchiveName,
          comfyPort: colabSnap.config.comfyPort,
        },
        accounts: colabSnap.accounts.map((a) => normalizeColabAccount(a as unknown as Record<string, unknown>)),
        runtimes: colabSnap.runtimes.map((r) => normalizeColabRuntime(r as unknown as Record<string, unknown>)),
        races: colabSnap.races.map((r) => normalizeColabRace(r as unknown as Record<string, unknown>)),
        presets: colabSnap.presets,
      },
      coldStart,
    };
  }

  // Demo or Studio API Adapter mode
  const [connRes, backendsRes, colabRes, templatesRes] = await Promise.allSettled([
    getConnectionInfo(),
    callStudio('GET', '/api/personal/workspace/studio/compute/backends', OP_READ),
    callStudio('POST', '/api/personal/workspace/studio/compute/colab', OP_SAVE, {
      action: 'racer_dashboard',
      force,
    }),
    callStudio('GET', '/api/personal/workspace/templates', OP_READ),
  ]);

  const connection: StudioConnectionInfo =
    connRes.status === 'fulfilled'
      ? connRes.value
      : { mode: 'demo', label: 'Demo Sandbox', authenticated: false };
  const bk = backendsRes.status === 'fulfilled' ? asRecord(backendsRes.value.body) : {};
  const db = colabRes.status === 'fulfilled' ? asRecord(colabRes.value.body) : {};
  const tBody = templatesRes.status === 'fulfilled' ? asRecord(templatesRes.value.body) : {};

  const detail = asRecord(db.detail);
  const racer = Object.keys(asRecord(detail.racer)).length > 0 ? asRecord(detail.racer) : db;
  const bkPool = asRecord(bk.colabPool ?? db.colabPool);

  const localRaw = asRecord(
    Object.keys(asRecord(bk.localGpu)).length > 0 ? bk.localGpu : db.localGpu,
  );
  const localGpu = normalizeLocalGpu(localRaw);

  const accounts = asArray<Record<string, unknown>>(
    racer.accounts ?? bkPool.accounts ?? bk.colabAccounts,
  ).map(normalizeColabAccount);

  const runtimes = asArray<Record<string, unknown>>(
    racer.runtimes ?? bkPool.runtimes ?? bk.runtimes,
  ).map(normalizeColabRuntime);

  const races = asArray<Record<string, unknown>>(
    racer.activeRaces ?? racer.races ?? db.races,
  ).map(normalizeColabRace);

  const presets = asArray(racer.presets ?? db.presets);

  const dbColdStart = asRecord(db.coldStart);
  const derivedCapsules = asArray<Record<string, unknown>>(tBody.templates ?? tBody.items)
    .map(buildColdStartCapsuleFromTemplate)
    .filter((c): c is H3ColdStartCapsule => c !== null);

  const coldStart =
    asArray(dbColdStart.capsules).length > 0
      ? dbColdStart
      : buildColdStartState(derivedCapsules.length > 0 ? derivedCapsules : H3_COLD_START_CAPSULES);

  return {
    connection,
    localGpu,
    colab: {
      accounts,
      runtimes,
      races,
      presets,
    },
    coldStart,
  };
}

async function settleBodies(calls: Array<Promise<{ status: number; body: unknown }>>): Promise<Record<string, unknown>[]> {
  const results = await Promise.allSettled(calls);
  const firstRejection = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (firstRejection && results.every((r) => r.status === 'rejected')) {
    throw firstRejection.reason instanceof Error ? firstRejection.reason : new Error(String(firstRejection.reason));
  }
  return results.map((r) => (r.status === 'fulfilled' && r.value.status < 400 ? asRecord(r.value.body) : {}));
}

function normalizeShot(raw: Record<string, unknown>, idx: number, projectId: string) {
  const index = Number(raw.index ?? raw.shotNumber ?? idx + 1);
  const clipPath = typeof raw.clipPath === 'string' ? raw.clipPath : undefined;
  const rawStatus = typeof raw.status === 'string' ? raw.status : undefined;
  const status =
    rawStatus && ['draft', 'generating', 'generated', 'upscaled', 'approved', 'needs_revision'].includes(rawStatus)
      ? rawStatus
      : clipPath
        ? 'generated'
        : 'draft';
  const rawScore = typeof raw.score === 'number' ? raw.score : undefined;
  const durationSec =
    typeof raw.durationSec === 'number'
      ? raw.durationSec
      : typeof raw.durationSeconds === 'number'
        ? raw.durationSeconds
        : 0;
  return {
    ...raw,
    id: String(raw.id ?? clipPath ?? raw.uid ?? `${projectId}-shot-${index}`),
    index,
    title: String(raw.title ?? raw.name ?? (clipPath ? clipPath.split('/').pop() : `Shot ${index}`)),
    mode: raw.mode === 'film' || raw.mode === 'vlog' ? raw.mode : 'obvpm',
    status,
    durationSec: Number(durationSec.toFixed(2)),
    camera:
      typeof raw.camera === 'string'
        ? raw.camera
        : typeof raw.width === 'number' && typeof raw.height === 'number'
          ? `${raw.width}×${raw.height} · ${String(raw.relation ?? 'root')}${raw.hasLatent ? ' · mctx' : ''}`
          : undefined,
    prompt: typeof raw.prompt === 'string' ? raw.prompt : undefined,
    dialogue: typeof raw.dialogue === 'string' ? raw.dialogue : undefined,
    previewUrl:
      typeof raw.previewUrl === 'string' ? raw.previewUrl : typeof raw.thumbUrl === 'string' ? raw.thumbUrl : undefined,
    clipUrl: typeof raw.clipUrl === 'string' ? raw.clipUrl : typeof raw.viewUrl === 'string' ? raw.viewUrl : undefined,
    score: rawScore === undefined ? undefined : rawScore <= 1 ? Math.round(rawScore * 100) : rawScore,
  };
}

function normalizeSupervisionNote(raw: Record<string, unknown>, idx: number) {
  const sev = raw.severity === 'warn' || raw.severity === 'blocker' ? raw.severity : 'note';
  return {
    ...raw,
    id: String(raw.id ?? `note-${idx}`),
    author: String(raw.author ?? 'Co-Director'),
    severity: sev,
    text: String(raw.text ?? raw.message ?? ''),
    resolved: Boolean(raw.resolved),
    createdAt: String(raw.createdAt ?? new Date().toISOString()),
  };
}

async function fetchRequestsStructured(filters: {
  status?: string;
  product?: string;
  search?: string;
  limit?: number;
} = {}) {
  const mode = await isProxiedMode();
  if (mode === 'standalone') {
    return studioWorkspace.listRequests(filters, { includeInlinePreviews: true });
  }

  const [reqBody, taskBody] = await settleBodies([
    callStudio('POST', '/api/personal/workspace/studio/requests/query', OP_PREVIEW, {
      status: filters.status,
      product: filters.product,
      search: filters.search,
      limit: filters.limit ?? 50,
    }),
    callStudio('GET', '/api/personal/workspace/tasks', OP_TASK_READ),
  ]);

  return {
    requests: asArray<Record<string, unknown>>(reqBody.requests ?? reqBody.items).map(normalizeRequestItem),
    tasks: asArray<Record<string, unknown>>(taskBody.tasks ?? taskBody.items).map(normalizeTaskItem),
  };
}

async function fetchAssetsStructured(filters: { kind?: string; search?: string } = {}) {
  const mode = await isProxiedMode();
  if (mode === 'standalone') {
    return studioWorkspace.listAssetsData(filters, { includeInlinePreviews: true });
  }

  const [aBody, rBody, lBody, sBody] = await settleBodies([
    callStudio('GET', '/api/personal/workspace/assets', OP_READ),
    callStudio('GET', '/api/personal/workspace/studio/refpacks', OP_READ),
    callStudio('GET', '/api/personal/workspace/studio/lora-assets', OP_READ),
    callStudio('GET', '/api/personal/workspace/studio/storage/library', OP_READ),
  ]);
  const storageRaw = asRecord(sBody.storage ?? sBody);

  let assets = asArray<Record<string, unknown>>(aBody.assets ?? aBody.items).map((a) => ({
    ...a,
    id: String(a.id ?? a.assetId ?? ''),
    name: String(a.name ?? a.filename ?? a.id ?? 'Asset'),
    kind: String(a.kind ?? 'other'),
  }));
  if (filters.kind && filters.kind !== 'all') {
    assets = assets.filter((a) => a.kind === filters.kind);
  }
  if (filters.search?.trim()) {
    const q = filters.search.trim().toLowerCase();
    assets = assets.filter((a) => String(a.name || '').toLowerCase().includes(q));
  }

  const refpacks = asArray<Record<string, unknown>>(rBody.refpacks ?? rBody.items).map((p) => ({
    ...p,
    id: String(p.filename || p.id || ''),
    name: String(p.name || p.filename || 'RefPack'),
    character: String(p.character || p.target || 'RefPack'),
    state: String(p.sourceTarget || p.state || 'default'),
    status: typeof p.status === 'string' ? p.status : 'ready',
    imageCount: Number(p.imageCount ?? (Array.isArray(p.images) ? p.images.length : 0)),
    previewUrl: typeof p.previewUrl === 'string' ? p.previewUrl : undefined,
    anchorPrompt: typeof p.anchorPrompt === 'string' ? p.anchorPrompt : undefined,
    updatedAt: String(p.updatedAt || new Date().toISOString()),
  }));

  const loras = asArray<Record<string, unknown>>(lBody.loraAssets ?? lBody.loras ?? lBody.items).map((l) => ({
    ...l,
    id: String(l.id || l.relativePath || l.filename || l.name || ''),
    name: String(l.name || l.filename || l.relativePath || 'LoRA'),
    filename: String(l.relativePath || l.filename || l.name || ''),
    baseModel:
      typeof l.baseModelFamily === 'string'
        ? l.baseModelFamily
        : typeof l.baseModel === 'string'
          ? l.baseModel
          : undefined,
    sizeMb:
      typeof l.sizeMb === 'number'
        ? l.sizeMb
        : typeof l.sizeBytes === 'number'
          ? Math.round(l.sizeBytes / BYTES_PER_MB)
          : undefined,
    triggerWords: Array.isArray(l.triggerWords) ? l.triggerWords.map(String) : undefined,
    status: typeof l.status === 'string' ? l.status : 'ready',
    path: typeof l.localPath === 'string' ? l.localPath : typeof l.path === 'string' ? l.path : undefined,
  }));

  return {
    assets,
    refpacks,
    loras,
    storage: {
      totalGb: toGbFromValues(storageRaw.totalGb, undefined, storageRaw.totalBytes),
      usedGb: toGbFromValues(storageRaw.usedGb, undefined, storageRaw.usedBytes),
      cacheGb: toGbFromValues(storageRaw.cacheGb, undefined, storageRaw.cacheBytes),
      itemsCount: Number(storageRaw.itemsCount ?? assets.length),
    },
  };
}

async function fetchTimelineStructured(projectId?: string) {
  const mode = await isProxiedMode();
  if (mode === 'standalone') {
    return studioWorkspace.getTimelineData(projectId, undefined, { includeInlinePreviews: true });
  }

  const isDemo = mode === 'demo';
  const [obvpmBody, vlogBody] = await settleBodies([
    callStudio('GET', '/api/personal/workspace/studio/obvpm/overview', OP_READ),
    callStudio('GET', '/api/personal/workspace/studio/vlog/overview', OP_READ),
  ]);

  const overviewProjects = asArray<unknown>(obvpmBody.projects);
  const firstOverviewProject = overviewProjects.length
    ? (() => {
        const p = overviewProjects[0];
        return typeof p === 'string' ? p : String(asRecord(p).id ?? asRecord(p).name ?? '');
      })()
    : '';
  const resolvedProject =
    projectId ||
    (typeof obvpmBody.activeProjectId === 'string' ? obvpmBody.activeProjectId : '') ||
    firstOverviewProject ||
    (isDemo ? DEMO_PROJECT_ID : '');

  const [filmBody, supBody] = await settleBodies([
    callStudio('POST', '/api/personal/workspace/studio/film/state', OP_PREVIEW, {
      ...(resolvedProject ? { project: resolvedProject, projectId: resolvedProject } : {}),
    }),
    resolvedProject
      ? callStudio(
          'GET',
          `/api/personal/workspace/studio/film/supervision/${encodeURIComponent(resolvedProject)}`,
          OP_READ,
        )
      : Promise.resolve({ status: 204, body: {} }),
  ]);

  const rawProjects = asArray<unknown>(filmBody.projects ?? obvpmBody.projects);
  const projects = rawProjects.map((item) => {
    if (typeof item === 'string') {
      return { id: item, title: item, mode: 'obvpm' as const, status: 'active' };
    }
    const rec = asRecord(item);
    return {
      ...rec,
      id: String(rec.id || rec.name || ''),
      title: String(rec.title || rec.name || rec.id || ''),
      mode: (rec.mode as 'obvpm' | 'film' | 'vlog') || 'obvpm',
      status: String(rec.status || 'active'),
    };
  });

  const activeProjectId = String(
    filmBody.activeProjectId ??
      (typeof filmBody.project === 'string' ? filmBody.project : undefined) ??
      (resolvedProject || undefined) ??
      projects[0]?.id ??
      '',
  );

  const rawVlog = asRecord(vlogBody.vlog ?? vlogBody);
  const vlog =
    Object.keys(rawVlog).length > 0
      ? {
          segmentsCount: Number(rawVlog.segmentsCount ?? asArray(rawVlog.segments).length ?? 0),
          paceScore: typeof rawVlog.paceScore === 'number' ? rawVlog.paceScore : undefined,
          audioLufs: typeof rawVlog.audioLufs === 'number' ? rawVlog.audioLufs : undefined,
          status: typeof rawVlog.status === 'string' ? rawVlog.status : undefined,
        }
      : undefined;

  return {
    projects,
    activeProjectId,
    shots: asArray<Record<string, unknown>>(filmBody.shots ?? obvpmBody.shots).map((s, i) =>
      normalizeShot(asRecord(s), i, activeProjectId),
    ),
    supervision: asArray<Record<string, unknown>>(supBody.notes).map((n, i) => normalizeSupervisionNote(asRecord(n), i)),
    vlog,
  };
}

async function fetchWorkflowsStructured() {
  const mode = await isProxiedMode();
  if (mode === 'standalone') {
    return studioWorkspace.getWorkflowsData();
  }

  const [mBody, tBody, wBody, dBody, cBody] = await settleBodies([
    callStudio('GET', '/api/personal/workspace/studio/models', OP_READ),
    callStudio('GET', '/api/personal/workspace/templates', OP_READ),
    callStudio('GET', '/api/personal/workspace/studio/workflows', OP_READ),
    callStudio('GET', '/api/personal/workspace/studio/deployments', OP_READ),
    callStudio('GET', '/api/personal/workspace/studio/capsules', OP_READ),
  ]);

  const rawTemplates = asArray<Record<string, unknown>>(tBody.templates ?? tBody.items);
  const capsulesFromTemplates = rawTemplates
    .map(buildColdStartCapsuleFromTemplate)
    .filter((c): c is H3ColdStartCapsule => c !== null);
  const coldStartCapsuleByTemplate = new Map<string, H3ColdStartCapsule>(
    capsulesFromTemplates.map((c) => [c.templateId, c]),
  );

  const models = asArray<Record<string, unknown>>(mBody.models ?? mBody.items).map((m) => {
    const tags = asArray<unknown>(m.tags).map(String);
    const vramRequiredGb =
      typeof m.vramRequiredGb === 'number'
        ? m.vramRequiredGb
        : typeof m.estimatedVramGb === 'number'
          ? m.estimatedVramGb
          : undefined;
    const paramsSchema =
      Array.isArray(m.paramsSchema) && m.paramsSchema.length > 0
        ? m.paramsSchema
        : normalizeInputFields(m.inputFields);
    return {
      ...m,
      id: String(m.modelId || m.id || ''),
      name: String(m.name || m.modelId || m.id || 'Model'),
      family: String(m.baseModelFamily || m.family || m.provider || 'MiniMax-H3'),
      category: String(m.category || m.modality || 'video'),
      technicalEngine: typeof m.technicalEngine === 'string' ? m.technicalEngine : undefined,
      vramRequiredGb,
      tags,
      backingTemplateId: typeof m.backingTemplateId === 'string' ? m.backingTemplateId : undefined,
      supportsLoras: typeof m.supportsLoras === 'boolean' ? m.supportsLoras : undefined,
      defaultBackend: inferExecutionPolicy(tags, vramRequiredGb, m.defaultBackend ?? m.backend),
      description: String(m.description || m.summary || ''),
      paramsSchema,
    };
  });

  const templates = rawTemplates.map((tpl) => {
    const id = String(tpl.id || tpl.slug || '');
    const tags = asArray<unknown>(tpl.tags).map(String);
    const coldCap = coldStartCapsuleByTemplate.get(id) ?? KNOWN_CAPSULE_BY_TEMPLATE.get(id);
    const coldStartMeta = asRecord(tpl.coldStart);
    const estimatedVram = typeof coldStartMeta.estimatedVramGb === 'number' ? coldStartMeta.estimatedVramGb : undefined;
    return {
      ...tpl,
      id,
      name: String(tpl.name || tpl.slug || id || 'Template'),
      category: String(tpl.category || (tpl.family === 'minimax_h3' ? 'MiniMax-H3 Workflow' : tpl.family || 'workflow')),
      family: typeof tpl.family === 'string' ? tpl.family : coldCap?.family,
      description: String(tpl.description || tpl.summary || ''),
      stepsCount: Number(tpl.stepsCount ?? (tpl.rawWorkflow && typeof tpl.rawWorkflow === 'object' ? Object.keys(tpl.rawWorkflow as object).length : 10)),
      defaultPolicy:
        typeof tpl.defaultPolicy === 'string'
          ? (tpl.defaultPolicy as 'local_gpu' | 'colab_live' | 'dry_run')
          : coldCap?.targetRuntime === 'colab_cuda_g4'
            ? 'colab_live'
            : inferExecutionPolicy(tags, estimatedVram),
      tags,
      coldStartCapsuleId: coldCap?.capsuleId ?? (typeof tpl.coldStartCapsuleId === 'string' ? tpl.coldStartCapsuleId : undefined),
      estimatedBootSec: coldCap?.bootSec ?? (typeof tpl.estimatedBootSec === 'number' ? tpl.estimatedBootSec : undefined),
      weightGb: coldCap?.weightGb ?? (typeof tpl.weightGb === 'number' ? tpl.weightGb : undefined),
      preloadModelsCount:
        coldCap?.models.length ?? (typeof tpl.preloadModelsCount === 'number' ? tpl.preloadModelsCount : undefined),
      targetRuntime: coldCap?.targetRuntime ?? (tpl.targetRuntime === 'local_rocm' || tpl.targetRuntime === 'colab_cuda_g4' ? tpl.targetRuntime : undefined),
    };
  });

  const workflows = asArray<Record<string, unknown>>(wBody.workflows ?? wBody.items).map((wf) => ({
    id: String(wf.id || wf.slug || ''),
    name: String(wf.name || wf.slug || wf.id || 'Workflow'),
    slug: typeof wf.slug === 'string' ? wf.slug : undefined,
    status: String(wf.status || 'ready'),
    summary: typeof wf.summary === 'string' ? wf.summary : typeof wf.description === 'string' ? wf.description : undefined,
    stepsCount: typeof wf.stepsCount === 'number' ? wf.stepsCount : undefined,
  }));

  const deployments = asArray<Record<string, unknown>>(dBody.deployments ?? dBody.items).map((dep) => {
    const versions = asArray<Record<string, unknown>>(dep.versions);
    const latest = versions[0] ?? {};
    return {
      ...dep,
      id: String(dep.id || dep.slug || ''),
      name: String(dep.name || dep.slug || dep.id || 'Deployment'),
      slug: typeof dep.slug === 'string' ? dep.slug : undefined,
      modelId: String(dep.modelId || latest.templateId || dep.slug || ''),
      status: String(dep.status || 'active'),
      endpoint: String(dep.endpoint || `/api/studio/v1/deployments/${String(dep.id || dep.slug || '')}/inference`),
      invocations24h: Number(dep.invocations24h ?? dep.requestsCount ?? 0),
      computePolicy: typeof dep.computePolicy === 'string' ? dep.computePolicy : undefined,
      colabGpuTier: typeof dep.colabGpuTier === 'string' ? dep.colabGpuTier : undefined,
      estimatedVramGb: typeof dep.estimatedVramGb === 'number' ? dep.estimatedVramGb : undefined,
      modality: typeof dep.modality === 'string' ? dep.modality : undefined,
      note: typeof dep.note === 'string' ? dep.note : typeof latest.note === 'string' ? latest.note : undefined,
    };
  });

  const capsules = asArray<Record<string, unknown>>(cBody.capsules ?? cBody.items).map((cap) => ({
    ...cap,
    id: String(cap.id || cap.slug || ''),
    name: String(cap.name || cap.slug || cap.id || 'Capsule'),
    version: String(cap.version || '1.0.0'),
    category: typeof cap.category === 'string' ? cap.category : undefined,
    modality: typeof cap.modality === 'string' ? cap.modality : undefined,
    backingTarget: typeof cap.backingTarget === 'string' ? cap.backingTarget : undefined,
    description: String(cap.description || cap.summary || ''),
    defaults: cap.defaults && typeof cap.defaults === 'object' ? (cap.defaults as Record<string, unknown>) : undefined,
    parameters: Array.isArray(cap.parameters) ? cap.parameters.map(String) : undefined,
  }));

  return {
    models,
    templates,
    workflows,
    deployments,
    capsules,
    coldStart: buildColdStartState(
      capsulesFromTemplates.length > 0 ? capsulesFromTemplates : H3_COLD_START_CAPSULES,
    ),
  };
}

export function registerStudioTools(server: McpServer): void {
  // 1. UI HTML Resource
  registerAppResource(
    server,
    'Director Studio UI',
    RESOURCE_URI,
    {
      description: 'Interactive cockpit UI for Director Studio (Colab Cloud GPU, Pluggable Backends, Requests, Assets, Timeline, Workflows)',
      mimeType: RESOURCE_MIME_TYPE,
      _meta: {
        ui: {
          prefersBorder: false,
        },
      },
    },
    async () => {
      const html = await loadUiHtmlWithVersion();
      return {
        contents: [
          {
            uri: RESOURCE_URI,
            mimeType: RESOURCE_MIME_TYPE,
            text: html,
            _meta: {
              ui: {
                prefersBorder: false,
              },
            },
          },
        ],
      };
    },
  );

  // 2. Model-Visible UI Entrypoint Tool
  registerAppTool(
    server,
    'director_open_studio',
    {
      title: 'Director Studio',
      description:
        'Open the Director Studio interactive cockpit (Built-in Colab GPU Racer & OAuth pool, pluggable local ComfyUI/Studio backends, render requests, assets & RefPacks, OBVPM timeline review, models & workflows). All arguments are optional.',
      inputSchema: {
        tab: TAB_ENUM.optional().describe('Initial cockpit tab to focus'),
        focusId: z.string().optional().describe('Optional resource/request/shot ID to highlight'),
      },
      _meta: {
        ui: {
          resourceUri: RESOURCE_URI,
        },
        'com.google.antigravity/ui': {
          entrypoints: [
            { type: 'aux_pane', title: 'Director Studio' },
            { type: 'global', title: 'Director Studio' },
          ],
        },
      },
    },
    async (args) => {
      const settings = await loadSettings();
      const { conn, structured } = await fetchOverviewStructured();
      const initialTab = args.tab ?? settings.defaultTab ?? 'compute';
      const summaryText = formatConnectionSummary(conn, structured);

      return okResult(summaryText, {
        initialTab,
        focusId: args.focusId ?? null,
        connection: conn,
        overview: structured,
        settings: {
          ...settings,
          connectionMode: conn.mode,
        },
      });
    },
  );

  // 3. App-Only: Overview
  registerAppTool(
    server,
    'app_studio_overview',
    {
      title: 'Studio Overview',
      description: 'Fetch Director Studio cluster, queue, asset, and workflow KPI summary.',
      inputSchema: {
        refresh: z.boolean().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async () => {
      try {
        const { structured } = await fetchOverviewStructured();
        return okResult('Studio overview loaded.', structured);
      } catch (err) {
        return errResult((err as Error).message);
      }
    },
  );

  // 4. App-Only: Compute Status
  registerAppTool(
    server,
    'app_studio_compute',
    {
      title: 'Studio Compute Status',
      description: 'Fetch Built-in Colab GPU Racer dashboard and pluggable local backend telemetry.',
      inputSchema: {
        force: z.boolean().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      try {
        const compute = await fetchComputeStructured(Boolean(args.force));
        return okResult('Compute status loaded.', compute);
      } catch (err) {
        return errResult((err as Error).message);
      }
    },
  );

  // 5. App-Only: Compute & Built-in Colab OAuth / Racer Actions
  registerAppTool(
    server,
    'app_studio_compute_action',
    {
      title: 'Studio Compute Action',
      description: 'Execute built-in Colab OAuth, GPU racer, runtime Drive/ComfyUI boot, or local VRAM actions.',
      inputSchema: {
        action: z.string().min(1),
        payload: z.record(z.unknown()).optional(),
        runtimeId: z.string().optional(),
        raceId: z.string().optional(),
        backendId: z.string().optional(),
        account: z.string().optional(),
        accountId: z.string().optional(),
        loginId: z.string().optional(),
        code: z.string().optional(),
        jsonText: z.string().optional(),
        label: z.string().optional(),
        preferredGpu: z.string().optional(),
        frozen: z.boolean().optional(),
        force: z.boolean().optional(),
        keepAliveEnabled: z.boolean().optional(),
        driveRootPath: z.string().optional(),
        capsuleArchiveName: z.string().optional(),
        proxyUrl: z.string().optional(),
        proxyEnabled: z.boolean().optional(),
        gpus: z.array(z.string()).optional(),
        gpuTypes: z.array(z.string()).optional(),
        count: z.number().int().min(1).max(4).optional(),
        autoMountComfy: z.boolean().optional(),
        preset: z.string().optional(),
        templateId: z.string().optional(),
        minutes: z.number().int().min(1).max(480).optional(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      try {
        const mode = await isProxiedMode();

        // Standalone Built-in Colab & Multi-Backend actions
        if (mode === 'standalone') {
          switch (args.action) {
            case 'colab_oauth_start': {
              const oauth = colabEngine.startOAuthLogin({
                label: args.label,
                preferredGpu: args.preferredGpu,
              });
              const compute = await fetchComputeStructured(false);
              return okResult('Google OAuth link generated.', {
                ok: true,
                oauth,
                message: '已生成 Google OAuth 授权链接，请在浏览器完成授权后粘贴授权码。',
                compute,
              });
            }

            case 'colab_oauth_complete': {
              if (!args.loginId || !args.code) {
                return errResult('loginId 与授权码 code 均不能为空');
              }
              const acct = await colabEngine.completeOAuthLogin({
                loginId: args.loginId,
                code: args.code,
                label: args.label,
                preferredGpu: args.preferredGpu,
              });
              const compute = await fetchComputeStructured(false);
              return okResult(`Connected Colab account ${acct.label}.`, {
                ok: true,
                account: acct,
                message: `已成功绑定 Google Colab 账号「${acct.label}」`,
                compute,
              });
            }

            case 'colab_oauth_cancel': {
              colabEngine.cancelOAuthLogin(args.loginId);
              const compute = await fetchComputeStructured(false);
              return okResult('Cancelled OAuth session.', { ok: true, message: '已取消 OAuth 授权会话', compute });
            }

            case 'colab_import_json': {
              if (!args.jsonText) return errResult('jsonText 不能为空');
              const acct = await colabEngine.importCredentialsJson({
                jsonText: args.jsonText,
                label: args.label,
                preferredGpu: args.preferredGpu,
              });
              const compute = await fetchComputeStructured(false);
              return okResult(`Imported Colab account ${acct.label}.`, {
                ok: true,
                account: acct,
                message: `已导入 Colab 账号「${acct.label}」`,
                compute,
              });
            }

            case 'colab_import_local': {
              const res = await colabEngine.importFromLocalMachine();
              const compute = await fetchComputeStructured(false);
              return okResult(`Imported ${res.importedCount} local Colab account(s).`, {
                ok: true,
                importedCount: res.importedCount,
                message:
                  res.importedCount > 0
                    ? `已从本机导入 ${res.importedCount} 个 Google Colab 账号并刷新 CCU`
                    : '未在本机默认目录检测到可导入的 Colab 凭据',
                compute,
              });
            }

            case 'colab_account_freeze': {
              const id = args.accountId || args.account;
              if (!id) return errResult('accountId is required');
              const acct = await colabEngine.updateAccount(id, {
                frozen: args.frozen ?? true,
                ...(args.label ? { label: args.label } : {}),
                ...(args.preferredGpu ? { preferredGpu: args.preferredGpu } : {}),
              });
              const compute = await fetchComputeStructured(false);
              return okResult('Account updated.', {
                ok: true,
                message: `${acct.label} 已${acct.frozen ? '冻结' : '解冻'}`,
                compute,
              });
            }

            case 'colab_account_delete': {
              const id = args.accountId || args.account;
              if (!id) return errResult('accountId is required');
              await colabEngine.deleteAccount(id, Boolean(args.force));
              const compute = await fetchComputeStructured(false);
              return okResult('Account deleted.', {
                ok: true,
                message: '已移除 Colab 账号',
                compute,
              });
            }

            case 'colab_refresh_accounts': {
              await colabEngine.refreshAccountsCcu(args.accountId);
              const compute = await fetchComputeStructured(false);
              return okResult('Colab accounts refreshed.', {
                ok: true,
                message: '已刷新 Colab 账号池 CCU 与在线实例',
                compute,
              });
            }

            case 'colab_update_config': {
              await colabEngine.updateConfig({
                ...(args.driveRootPath ? { driveRootPath: args.driveRootPath } : {}),
                ...(args.capsuleArchiveName ? { capsuleArchiveName: args.capsuleArchiveName } : {}),
                ...(args.proxyUrl !== undefined ? { proxyUrl: args.proxyUrl } : {}),
                ...(typeof args.proxyEnabled === 'boolean' ? { proxyEnabled: args.proxyEnabled } : {}),
                ...(typeof args.keepAliveEnabled === 'boolean' ? { defaultKeepAlive: args.keepAliveEnabled } : {}),
              });
              const compute = await fetchComputeStructured(false);
              return okResult('Colab engine config saved.', {
                ok: true,
                message: '已保存 Colab 云端引擎配置',
                compute,
              });
            }

            case 'race_start': {
              const race = await colabEngine.startRace({
                gpus: args.gpus ?? args.gpuTypes,
                count: args.count ?? 1,
                accountId: args.accountId ?? args.account,
                autoMountComfy: args.autoMountComfy !== false,
              });
              const compute = await fetchComputeStructured(false);
              return okResult(`Started race ${race.id}.`, {
                ok: true,
                race,
                message: `已启动并发抢卡 (${race.gpus.join(' / ')})`,
                compute,
              });
            }

            case 'race_stop': {
              await colabEngine.stopRace(args.raceId);
              const compute = await fetchComputeStructured(false);
              return okResult('Stopped race.', {
                ok: true,
                message: '已停止抢卡任务',
                compute,
              });
            }

            case 'race_dismiss': {
              await colabEngine.dismissRaces(args.raceId);
              const compute = await fetchComputeStructured(false);
              return okResult('Dismissed race history.', {
                ok: true,
                message: args.raceId ? `已清除抢卡记录 ${args.raceId}` : '已清除所有已结束的抢卡记录',
                compute,
              });
            }

            case 'runtime_mount_drive': {
              if (!args.runtimeId) return errResult('runtimeId is required');
              const session = await colabEngine.mountDriveOnRuntime(args.runtimeId);
              const compute = await fetchComputeStructured(false);
              return okResult(`Drive status: ${session.driveStatus}`, {
                ok: true,
                session,
                message:
                  session.driveStatus === 'mounted'
                    ? 'Google Drive 已挂载至 /content/drive'
                    : session.driveError || `Drive 状态: ${session.driveStatus}`,
                compute,
              });
            }

            case 'runtime_boot_comfy': {
              if (!args.runtimeId) return errResult('runtimeId is required');
              const session = await colabEngine.bootComfyUiOnRuntime(args.runtimeId, { autoMountDrive: true });
              const compute = await fetchComputeStructured(false);
              return okResult(`ComfyUI status: ${session.comfyStatus}`, {
                ok: true,
                session,
                message:
                  session.comfyStatus === 'ready'
                    ? `云端 ComfyUI (:8188) 已就绪 (${session.comfyVersion || 'online'})`
                    : session.comfyError || `ComfyUI 状态: ${session.comfyStatus}`,
                compute,
              });
            }

            case 'keepalive':
            case 'runtime_keepalive': {
              if (!args.runtimeId) return errResult('runtimeId is required');
              const session = await colabEngine.setKeepAlive(args.runtimeId, args.keepAliveEnabled ?? true);
              const compute = await fetchComputeStructured(false);
              return okResult('Updated keepalive.', {
                ok: true,
                message: `${args.runtimeId} 保活已${session.keepAliveEnabled ? '开启' : '关闭'}`,
                compute,
              });
            }

            case 'refresh_token':
            case 'runtime_refresh_token': {
              if (!args.runtimeId) return errResult('runtimeId is required');
              await colabEngine.refreshRuntimeToken(args.runtimeId);
              const compute = await fetchComputeStructured(false);
              return okResult('Refreshed runtime token.', {
                ok: true,
                message: '已刷新 Colab 运行时代理令牌',
                compute,
              });
            }

            case 'release':
            case 'stop':
            case 'release_gpu':
            case 'runtime_release': {
              if (!args.runtimeId) return errResult('runtimeId is required');
              await colabEngine.releaseRuntime(args.runtimeId);
              const compute = await fetchComputeStructured(false);
              return okResult('Released Colab runtime.', {
                ok: true,
                message: `已释放云端实例 ${args.runtimeId}`,
                compute,
              });
            }

            case 'free_colab_vram': {
              const target = args.runtimeId || (await colabEngine.pickActiveRuntime())?.endpoint;
              if (!target) return errResult('当前没有活跃的 Colab 实例');
              await colabEngine.callComfyHttpOnRuntime(target, 'POST', '/free', {
                unload_models: true,
                free_memory: true,
              });
              const compute = await fetchComputeStructured(false);
              return okResult('Freed Colab ComfyUI VRAM.', {
                ok: true,
                message: '已释放 Colab ComfyUI 显存',
                compute,
              });
            }

            case 'free_local_vram': {
              const freed = await backendRegistry.freeLocalBackendVram(args.backendId);
              const compute = await fetchComputeStructured(false);
              return okResult('Local GPU VRAM freed.', {
                ok: true,
                message: freed.freed.length > 0 ? `已释放本地后端显存 (${freed.freed.join(', ')})` : '当前无在线的本地 ComfyUI 节点',
                compute,
              });
            }

            case 'activate_capsule': {
              const targetId = args.templateId || String(args.payload?.templateId || activeColdStartTemplateId);
              const { capsule } = await studioWorkspace.activateColdStartCapsule(targetId);
              const compute = await fetchComputeStructured(false);
              const msg = capsule
                ? `已激活「${capsule.templateName}」冷启动胶囊 (${capsule.models.length} 项权重 · ${capsule.weightGb} GB)`
                : `已激活冷启动胶囊: ${targetId}`;
              return okResult(msg, { ok: true, message: msg, compute });
            }
          }
        }

        // Demo or Studio API Adapter mode
        if (args.action === 'free_local_vram') {
          const res = await callStudio('POST', '/api/personal/workspace/studio/compute/vram-free', OP_SAVE, {});
          if (res.status >= 400) {
            return errResult(`VRAM free failed (${res.status})`, { response: res.body });
          }
          const compute = await fetchComputeStructured(true);
          return okResult('Local GPU VRAM freed.', {
            ok: true,
            action: args.action,
            message: 'Local GPU VRAM freed.',
            ...asRecord(res.body),
            compute,
          });
        }

        if (args.action === 'activate_capsule' && mode !== 'demo') {
          const targetId = args.templateId || String((args.payload as Record<string, unknown> | undefined)?.templateId || activeColdStartTemplateId);
          activeColdStartTemplateId = targetId;
          const compute = await fetchComputeStructured(false);
          const cap = asArray<H3ColdStartCapsule>(compute.coldStart?.capsules).find((c) => c.templateId === targetId);
          if (cap?.preloadProfile) activeColdStartProfile = cap.preloadProfile;
          const msg = cap
            ? `已激活「${cap.templateName}」冷启动胶囊 (${cap.models.length} 项权重 · ${cap.weightGb} GB · ~${cap.bootSec}s)`
            : `已激活冷启动胶囊: ${targetId}`;
          return okResult(msg, {
            ok: true,
            action: 'activate_capsule',
            message: msg,
            compute,
          });
        }

        const mergedPayload: Record<string, unknown> = {
          ...(args.payload ?? {}),
          action: args.action,
        };
        if (args.runtimeId !== undefined) mergedPayload.runtimeId = args.runtimeId;
        if (args.raceId !== undefined) mergedPayload.raceId = args.raceId;
        if (args.account !== undefined) mergedPayload.account = args.account;
        if (args.accountId !== undefined) mergedPayload.accountId = args.accountId;
        if (args.gpus !== undefined) mergedPayload.gpus = args.gpus;
        if (args.gpuTypes !== undefined) mergedPayload.gpuTypes = args.gpuTypes;
        if (args.count !== undefined) mergedPayload.count = args.count;
        if (args.autoMountComfy !== undefined) mergedPayload.autoMountComfy = args.autoMountComfy;
        if (args.preset !== undefined) mergedPayload.preset = args.preset;
        if (args.templateId !== undefined) mergedPayload.templateId = args.templateId;
        if (args.minutes !== undefined) mergedPayload.minutes = args.minutes;

        const res = await callStudio(
          'POST',
          '/api/personal/workspace/studio/compute/colab',
          OP_SAVE,
          mergedPayload,
        );
        if (res.status >= 400) {
          return errResult(`Compute action ${args.action} failed (${res.status})`, { response: res.body });
        }
        const compute = await fetchComputeStructured(true);
        return okResult(`Compute action "${args.action}" completed.`, {
          ...asRecord(res.body),
          message: `Executed ${args.action}`,
          compute,
        });
      } catch (err) {
        return errResult((err as Error).message);
      }
    },
  );

  // 5b. App-Only: Pluggable Backend Registry CRUD & Test Probe
  registerAppTool(
    server,
    'app_studio_backends',
    {
      title: 'Studio Pluggable Backends Registry',
      description: 'Manage pluggable local ComfyUI nodes, optional Studio API adapters, and global compute routing policy.',
      inputSchema: {
        action: z.enum(['list', 'upsert', 'remove', 'toggle', 'test', 'set_routing']).optional(),
        id: z.string().optional(),
        name: z.string().optional(),
        kind: z.enum(['colab-cloud', 'comfyui-node', 'studio-api']).optional(),
        enabled: z.boolean().optional(),
        routingPolicy: z
          .enum(['colab_primary', 'colab_only', 'local_first', 'pinned_backend', 'dry_run'])
          .optional(),
        pinnedBackendId: z.string().nullable().optional(),
        baseUrl: z.string().optional(),
        apiKey: z.string().optional(),
        sshTunnelTarget: z.string().optional(),
        sshTunnelPort: z.number().int().optional(),
        transport: z.enum(['ssh', 'http']).optional(),
        sshTarget: z.string().optional(),
        remoteNode: z.string().optional(),
        remoteAgentCli: z.string().optional(),
        caBundle: z.string().optional(),
        webBaseUrl: z.string().optional(),
        autoRaceOnDemand: z.boolean().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      try {
        const action = args.action ?? 'list';

        if (action === 'set_routing') {
          await backendRegistry.setRouting({
            routingPolicy: args.routingPolicy as GlobalRoutingPolicy | undefined,
            pinnedBackendId: args.pinnedBackendId,
          });
        } else if (action === 'upsert') {
          const kind = args.kind ?? 'comfyui-node';
          if (kind === 'colab-cloud') {
            await backendRegistry.upsertBackend({
              id: 'colab-cloud',
              kind: 'colab-cloud',
              name: args.name,
              enabled: args.enabled,
              autoRaceOnDemand: args.autoRaceOnDemand,
            });
          } else if (kind === 'comfyui-node') {
            if (!args.baseUrl && !args.sshTunnelTarget) {
              return errResult('ComfyUI 节点需提供 baseUrl（如 http://127.0.0.1:8188）或 sshTunnelTarget');
            }
            await backendRegistry.upsertBackend({
              id: args.id,
              name: args.name || 'Local ComfyUI',
              kind: 'comfyui-node',
              enabled: args.enabled,
              baseUrl: args.baseUrl || 'http://127.0.0.1:8188',
              apiKey: args.apiKey,
              sshTunnelTarget: args.sshTunnelTarget,
              sshTunnelPort: args.sshTunnelPort,
            });
          } else {
            const transport = args.transport ?? (args.sshTarget ? 'ssh' : 'http');
            await backendRegistry.upsertBackend({
              id: args.id,
              name: args.name || 'Studio Server Adapter',
              kind: 'studio-api',
              enabled: args.enabled,
              transport,
              sshTarget: args.sshTarget,
              remoteNode: args.remoteNode,
              remoteAgentCli: args.remoteAgentCli,
              baseUrl: args.baseUrl,
              apiKey: args.apiKey,
              caBundle: args.caBundle,
              webBaseUrl: args.webBaseUrl,
            });
          }
        } else if (action === 'remove') {
          if (!args.id) return errResult('id is required for remove');
          await backendRegistry.removeBackend(args.id);
        } else if (action === 'toggle') {
          if (!args.id) return errResult('id is required for toggle');
          await backendRegistry.toggleBackend(args.id, args.enabled ?? true);
        } else if (action === 'test') {
          const reg = await backendRegistry.getState();
          const target = args.id ? reg.backends.find((b) => b.id === args.id) : undefined;
          if (!target) return errResult(`未找到后端: ${String(args.id)}`);
          if (target.kind === 'comfyui-node') {
            const telemetry = await probeComfyNode(target as ComfyNodeBackendConfig);
            return okResult(telemetry.online ? 'ComfyUI probe ok' : 'ComfyUI probe failed', {
              ok: telemetry.online,
              message: telemetry.online
                ? `连接成功: ${telemetry.name} (${telemetry.vramFreeGb}/${telemetry.vramTotalGb} GB 可用, ${telemetry.comfyStatus})`
                : `连接失败: ${telemetry.error || 'offline'}`,
              telemetry,
            });
          }
          if (target.kind === 'studio-api') {
            const res = await callStudioAdapter(target, 'GET', '/api/personal/workspace/studio/overview', OP_READ, undefined, 10_000);
            const ok = res.status >= 200 && res.status < 400;
            return okResult(ok ? 'Studio API probe ok' : 'Studio API probe failed', {
              ok,
              message: ok ? `Studio API (${target.name}) 连通正常 (HTTP ${res.status})` : `Studio API 返回 HTTP ${res.status}`,
            });
          }
          const snap = await colabEngine.getDashboardSnapshot(true);
          return okResult('Colab pool checked.', {
            ok: true,
            message: `Colab 池就绪: ${snap.accounts.length} 个账号 · ${snap.runtimes.length} 张在线 GPU`,
          });
        }

        const [reg, probe, connection] = await Promise.all([
          backendRegistry.getState(),
          backendRegistry.probeLocalBackends(),
          getConnectionInfo(),
        ]);
        return okResult('Backends loaded.', {
          routingPolicy: reg.routingPolicy,
          pinnedBackendId: reg.pinnedBackendId,
          backends: reg.backends.map(sanitizeBackendView),
          localBackends: probe.perBackend,
          connection,
        });
      } catch (err) {
        return errResult((err as Error).message);
      }
    },
  );

  // 6. App-Only: Requests & Tasks
  registerAppTool(
    server,
    'app_studio_requests',
    {
      title: 'Studio Requests & Tasks',
      description: 'Query, inspect, or cancel render requests and workspace tasks.',
      inputSchema: {
        action: z.enum(['list', 'get', 'cancel']).optional(),
        id: z.string().optional(),
        kind: z.enum(['request', 'task']).optional(),
        status: z.string().optional(),
        product: z.string().optional(),
        search: z.string().optional(),
        limit: z.number().int().min(1).max(200).optional(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const action = args.action ?? 'list';
      try {
        const mode = await isProxiedMode();
        if (mode === 'standalone') {
          if (action === 'get') {
            if (!args.id) return errResult('id is required');
            const item = await studioWorkspace.getRequest(args.id);
            if (!item) return errResult(`Request not found: ${args.id}`);
            return okResult(`Loaded ${args.id}.`, { request: item });
          }
          if (action === 'cancel') {
            if (!args.id) return errResult('id is required');
            await studioWorkspace.cancelRequest(args.id);
          }
          const list = await studioWorkspace.listRequests(args, { includeInlinePreviews: true });
          return okResult('Requests loaded.', list);
        }

        if (action === 'get') {
          if (!args.id) return errResult('id is required for action="get"');
          const endpoint =
            args.kind === 'task'
              ? `/api/personal/workspace/tasks/${encodeURIComponent(args.id)}`
              : `/api/personal/workspace/studio/requests/${encodeURIComponent(args.id)}`;
          const res = await callStudio('GET', endpoint, OP_TASK_READ);
          if (res.status >= 400) return errResult(`Failed to get ${args.id} (${res.status})`, asRecord(res.body));
          return okResult(`Loaded ${args.id}.`, asRecord(res.body));
        }

        if (action === 'cancel') {
          if (!args.id) return errResult('id is required for action="cancel"');
          const isTask = args.kind === 'task' || args.id.startsWith('task-');
          const res = isTask
            ? await callStudio('DELETE', `/api/personal/workspace/tasks/${encodeURIComponent(args.id)}`, OP_SIMULATE)
            : await callStudio(
                'POST',
                `/api/personal/workspace/studio/requests/${encodeURIComponent(args.id)}/cancel`,
                OP_SIMULATE,
                {},
              );
          if (res.status >= 400) return errResult(`Failed to cancel ${args.id} (${res.status})`, asRecord(res.body));
          const list = await fetchRequestsStructured({
            status: args.status,
            product: args.product,
            search: args.search,
            limit: args.limit,
          });
          return okResult(`Cancelled ${args.id}.`, { ok: true, ...asRecord(res.body), ...list });
        }

        const list = await fetchRequestsStructured({
          status: args.status,
          product: args.product,
          search: args.search,
          limit: args.limit,
        });
        return okResult('Requests and tasks loaded.', list);
      } catch (err) {
        return errResult((err as Error).message);
      }
    },
  );

  // 7. App-Only: Assets, RefPacks, LoRAs, Storage
  registerAppTool(
    server,
    'app_studio_assets',
    {
      title: 'Studio Assets & RefPacks',
      description: 'List or mutate workspace assets, character RefPacks, LoRAs, and storage cache.',
      inputSchema: {
        action: z
          .enum([
            'list',
            'upload',
            'update',
            'delete',
            'scan_loras',
            'refpacks_action',
            'cache_cleanup',
            'open_resource',
          ])
          .optional(),
        id: z.string().optional(),
        url: z.string().optional(),
        localPath: z.string().optional(),
        dryRun: z.boolean().optional(),
        refpackId: z.string().optional(),
        op: z.string().optional(),
        name: z.string().optional(),
        kind: z.string().optional(),
        tags: z.array(z.string()).optional(),
        payload: z.record(z.unknown()).optional(),
        refpackAction: z.string().optional(),
        search: z.string().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const action = args.action ?? 'list';
      const payload: Record<string, unknown> = {
        ...(args.payload ?? {}),
        ...(args.name !== undefined ? { name: args.name } : {}),
        ...(args.kind !== undefined ? { kind: args.kind } : {}),
        ...(args.tags !== undefined ? { tags: args.tags } : {}),
        ...(args.op !== undefined ? { op: args.op } : {}),
        ...(args.refpackId !== undefined ? { refpackId: args.refpackId } : {}),
      };

      try {
        const mode = await isProxiedMode();
        if (mode === 'standalone') {
          switch (action) {
            case 'list':
              return okResult(
                'Assets & RefPacks loaded.',
                await studioWorkspace.listAssetsData({ kind: args.kind, search: args.search }, { includeInlinePreviews: true }),
              );
            case 'upload': {
              const asset = await studioWorkspace.uploadAsset(payload as { name?: string; kind?: string; tags?: string[] });
              return okResult('Asset created.', {
                asset,
                ...(await studioWorkspace.listAssetsData(undefined, { includeInlinePreviews: true })),
              });
            }
            case 'update': {
              if (!args.id) return errResult('id is required');
              const asset = await studioWorkspace.updateAsset(args.id, { name: args.name, tags: args.tags });
              return okResult('Asset updated.', {
                asset,
                ...(await studioWorkspace.listAssetsData(undefined, { includeInlinePreviews: true })),
              });
            }
            case 'delete': {
              if (!args.id) return errResult('id is required');
              await studioWorkspace.deleteAsset(args.id);
              return okResult('Asset deleted.', await studioWorkspace.listAssetsData(undefined, { includeInlinePreviews: true }));
            }
            case 'scan_loras': {
              await studioWorkspace.scanOrUpdateLoras({
                scanDir: typeof payload.scanDir === 'string' ? payload.scanDir : undefined,
              });
              return okResult('LoRA scan completed.', await studioWorkspace.listAssetsData(undefined, { includeInlinePreviews: true }));
            }
            case 'refpacks_action': {
              const res = await studioWorkspace.manageRefPacks({
                ...payload,
                ...(args.id ? { id: args.id } : {}),
                action: args.refpackAction ?? args.op ?? payload.action ?? 'create',
              });
              return okResult('RefPack updated.', {
                ...res,
                ...(await studioWorkspace.listAssetsData(undefined, { includeInlinePreviews: true })),
              });
            }
            case 'cache_cleanup': {
              await studioWorkspace.cleanupCache();
              return okResult('Storage cache cleaned.', await studioWorkspace.listAssetsData(undefined, { includeInlinePreviews: true }));
            }
            case 'open_resource': {
              const opened = await studioWorkspace.openResource({
                id: args.id,
                url: args.url ?? (typeof payload.url === 'string' ? payload.url : undefined),
                localPath: args.localPath ?? (typeof payload.localPath === 'string' ? payload.localPath : undefined),
                dryRun: args.dryRun ?? Boolean(payload.dryRun),
              });
              return okResult(`Opened resource: ${opened.openedTarget}`, opened);
            }
          }
        }

        if (action === 'open_resource') {
          const targetUrl = args.url ?? (typeof payload.url === 'string' ? payload.url : '');
          if (targetUrl) {
            const opened = await studioWorkspace.openResource({
              url: targetUrl,
              dryRun: args.dryRun ?? Boolean(payload.dryRun),
            });
            return okResult(`Opened resource: ${opened.openedTarget}`, opened);
          }
          return okResult('Demo open_resource noop.', { ok: true, openedTarget: args.id || 'demo', targetKind: 'cloud_url', dryRun: true });
        }

        switch (action) {
          case 'list': {
            const data = await fetchAssetsStructured({ kind: args.kind, search: args.search });
            return okResult('Assets & RefPacks loaded.', data);
          }

          case 'upload': {
            const res = await callStudio('POST', '/api/personal/workspace/assets', OP_SAVE, payload);
            if (res.status >= 400) return errResult(`Asset upload failed (${res.status})`, asRecord(res.body));
            const data = await fetchAssetsStructured();
            return okResult('Asset created.', { ...asRecord(res.body), ...data });
          }

          case 'update': {
            if (!args.id) return errResult('id is required for action="update"');
            const res = await callStudio(
              'PATCH',
              `/api/personal/workspace/assets/${encodeURIComponent(args.id)}`,
              OP_SAVE,
              payload,
            );
            if (res.status >= 400) return errResult(`Asset update failed (${res.status})`, asRecord(res.body));
            const data = await fetchAssetsStructured();
            return okResult(`Asset ${args.id} updated.`, { ...asRecord(res.body), ...data });
          }

          case 'delete': {
            if (!args.id) return errResult('id is required for action="delete"');
            const res =
              mode === 'demo'
                ? await callStudio('DELETE', `/api/personal/workspace/assets/${encodeURIComponent(args.id)}`, OP_SAVE)
                : await callStudio(
                    'POST',
                    `/api/personal/workspace/assets/${encodeURIComponent(args.id)}/delete`,
                    OP_SAVE,
                    {},
                  );
            if (res.status >= 400) return errResult(`Asset delete failed (${res.status})`, asRecord(res.body));
            const data = await fetchAssetsStructured();
            return okResult(`Asset ${args.id} deleted.`, { ...asRecord(res.body), ...data });
          }

          case 'scan_loras': {
            const res = await callStudio('POST', '/api/personal/workspace/studio/lora-assets/scan', OP_SAVE, payload);
            if (res.status >= 400) return errResult(`LoRA scan failed (${res.status})`, asRecord(res.body));
            const data = await fetchAssetsStructured();
            return okResult('LoRA scan completed.', { ...asRecord(res.body), ...data });
          }

          case 'refpacks_action': {
            const body = {
              ...payload,
              ...(args.id ? { id: args.id } : {}),
              action: args.refpackAction ?? args.op ?? payload.action ?? 'create',
            };
            const isInspect = body.action === 'inspect';
            let refpackPath = isInspect ? '/api/personal/workspace/studio/refpacks/inspect' : '/api/personal/workspace/studio/refpacks';
            let refpackOp = isInspect ? OP_PREVIEW : OP_SAVE;
            if (mode !== 'demo' && !isInspect) {
              const liveRoutes: Record<string, { path: string; op: string }> = {
                encode: { path: '/api/personal/workspace/studio/refpacks/encode', op: OP_SAVE },
                import_refmod: { path: '/api/personal/workspace/studio/refpacks/import-refmod', op: OP_SAVE },
                delete: { path: '/api/personal/workspace/studio/refpacks/delete', op: OP_SAVE },
                delete_pack: { path: '/api/personal/workspace/studio/refpacks/delete', op: OP_SAVE },
                save_scene: { path: '/api/personal/workspace/studio/refpacks/scenes', op: OP_SAVE },
                delete_scene: { path: '/api/personal/workspace/studio/refpacks/scenes/delete', op: OP_SAVE },
                generate: { path: '/api/personal/workspace/studio/refpacks/generate', op: OP_SIMULATE },
                profile: { path: '/api/personal/workspace/studio/refpacks/profile', op: OP_SAVE },
                review: { path: '/api/personal/workspace/studio/refpacks/review', op: OP_SAVE },
              };
              const liveRoute = liveRoutes[String(body.action)];
              if (!liveRoute) {
                return errResult(
                  `Unsupported RefPacks action "${String(body.action)}" for the live backend (supported: inspect, ${Object.keys(liveRoutes).join(', ')}).`,
                );
              }
              refpackPath = liveRoute.path;
              refpackOp = liveRoute.op;
            }
            const res = await callStudio('POST', refpackPath, refpackOp, body, { timeoutMs: JOB_TIMEOUT_MS });
            if (res.status >= 400) return errResult(`RefPacks action failed (${res.status})`, asRecord(res.body));
            const data = await fetchAssetsStructured();
            return okResult('RefPack updated.', { ...asRecord(res.body), ...data });
          }

          case 'cache_cleanup': {
            const res = await callStudio(
              'POST',
              mode === 'demo'
                ? '/api/personal/workspace/studio/storage/cleanup'
                : '/api/personal/workspace/studio/storage/cache/cleanup',
              OP_SAVE,
              payload,
            );
            if (res.status >= 400) return errResult(`Cache cleanup failed (${res.status})`, asRecord(res.body));
            const data = await fetchAssetsStructured();
            return okResult('Storage cache cleaned.', { ...asRecord(res.body), ...data });
          }
        }
      } catch (err) {
        return errResult((err as Error).message);
      }
    },
  );

  // 8. App-Only: Timeline Review & Co-Director Supervision
  registerAppTool(
    server,
    'app_studio_timeline',
    {
      title: 'Studio Timeline & Supervision',
      description: 'Inspect OBVPM/Film/Vlog timelines, manage Co-Director supervision notes, and trigger clip/upscale/render jobs.',
      inputSchema: {
        action: z
          .enum([
            'list',
            'create_project',
            'film_generate_clip',
            'film_edit_timeline',
            'film_upscale',
            'film_render',
            'film_supervision_mutate',
            'obvpm_mutate',
            'obvpm_produce',
          ])
          .optional(),
        projectId: z.string().optional(),
        title: z.string().optional(),
        shotId: z.string().optional(),
        noteId: z.string().optional(),
        op: z.string().optional(),
        severity: z.string().optional(),
        text: z.string().optional(),
        author: z.string().optional(),
        status: z.string().optional(),
        durationSec: z.number().optional(),
        backendId: z.string().optional(),
        payload: z.record(z.unknown()).optional(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const action = args.action ?? 'list';
      const payload: Record<string, unknown> = {
        ...(args.payload ?? {}),
        ...(args.projectId !== undefined ? { projectId: args.projectId } : {}),
        ...(args.shotId !== undefined ? { shotId: args.shotId } : {}),
        ...(args.noteId !== undefined ? { noteId: args.noteId } : {}),
        ...(args.op !== undefined ? { op: args.op } : {}),
        ...(args.severity !== undefined ? { severity: args.severity } : {}),
        ...(args.text !== undefined ? { text: args.text } : {}),
        ...(args.author !== undefined ? { author: args.author } : {}),
        ...(args.status !== undefined ? { status: args.status } : {}),
        ...(args.durationSec !== undefined ? { durationSec: args.durationSec } : {}),
      };

      try {
        const mode = await isProxiedMode();
        if (mode === 'standalone') {
          switch (action) {
            case 'list':
              return okResult('Timeline loaded.', await studioWorkspace.getTimelineData(args.projectId, undefined, { includeInlinePreviews: true }));
            case 'create_project': {
              const id = args.projectId || args.title || 'project_new';
              await studioWorkspace.createOrDeleteObvpmProject({
                action: 'create',
                projectId: id,
                title: args.title || id,
              });
              return okResult('Project created.', await studioWorkspace.getTimelineData(id));
            }
            case 'film_supervision_mutate':
              return okResult('Supervision updated.', await studioWorkspace.mutateSupervision(payload));
            case 'film_generate_clip':
              return okResult(
                'Clip job submitted.',
                await studioWorkspace.generateFilmClip({
                  projectId: args.projectId,
                  shotId: args.shotId,
                  mode: (payload.mode as 'new' | 'extend' | 'prepend' | 'bridge' | 'loop') || 'new',
                  prompt: String(payload.prompt || 'Cinematic OBVPM shot'),
                  durationSec: args.durationSec,
                  backendId: args.backendId,
                  wait: false,
                }),
              );
            case 'film_upscale':
              return okResult(
                '2K upscale submitted.',
                await studioWorkspace.upscaleFilm({
                  projectId: args.projectId,
                  shotId: args.shotId,
                  backendId: args.backendId,
                  keepWarm: true,
                  wait: false,
                }),
              );
            case 'film_render':
              return okResult(
                'Final cut rendered.',
                await studioWorkspace.renderFinalFilm({ projectId: args.projectId }),
              );
            case 'film_edit_timeline':
            case 'obvpm_mutate':
              return okResult('Timeline mutated.', await studioWorkspace.mutateObvpmTimeline(payload));
            case 'obvpm_produce':
              return okResult('OBVPM production submitted.', await studioWorkspace.produceObvpm(payload));
          }
        }

        if (action === 'list') {
          const data = await fetchTimelineStructured(args.projectId);
          return okResult('Timeline loaded.', data);
        }

        const proj = args.projectId || (mode === 'demo' ? DEMO_PROJECT_ID : '');
        if (!proj) {
          return errResult(`projectId is required for timeline action "${action}"`);
        }
        payload.project = proj;
        payload.projectId = proj;
        if (
          action === 'film_generate_clip' &&
          mode !== 'demo' &&
          typeof payload.prompt !== 'string' &&
          typeof payload.mode !== 'string'
        ) {
          return errResult(
            'film_generate_clip needs an explicit `mode` and `prompt` against the Studio API backend. Use studio_film_generate_clip / OBVPM AST retake for shot retakes.',
          );
        }
        if (action === 'film_generate_clip' || action === 'film_upscale' || action === 'obvpm_produce') {
          if (payload.wait === undefined) payload.wait = false;
        }
        if (action === 'film_upscale' && payload.keepWarm === undefined) payload.keepWarm = true;
        if (action === 'film_supervision_mutate' && mode !== 'demo') {
          const liveSupervisionActions = [
            'set_workflow_mode',
            'generate_style_audition',
            'approve_demo_to_timeline',
            'extend_next_segment',
            'retake_current_segment',
            'request_segment_revision',
            'approve_current_segment',
            'trigger_2k_upscale',
          ];
          if (typeof payload.action !== 'string' || !liveSupervisionActions.includes(payload.action)) {
            return errResult(
              `The Studio API Co-Director supervision endpoint is a gated state machine (${liveSupervisionActions.join(', ')}); switch to Standalone mode for free-form notes.`,
            );
          }
        }
        const routeMap: Record<string, { path: string; op: string }> = {
          film_generate_clip: { path: '/api/personal/workspace/studio/film/generate-clip', op: OP_SIMULATE },
          film_edit_timeline: { path: '/api/personal/workspace/studio/film/edit-timeline', op: OP_SAVE },
          film_upscale: { path: '/api/personal/workspace/studio/film/upscale', op: OP_SIMULATE },
          film_render: { path: '/api/personal/workspace/studio/film/render', op: OP_SIMULATE },
          film_supervision_mutate: {
            path: `/api/personal/workspace/studio/film/supervision/${encodeURIComponent(proj)}`,
            op: OP_SIMULATE,
          },
          obvpm_mutate: { path: '/api/personal/workspace/studio/obvpm/mutate', op: OP_SAVE },
          obvpm_produce: { path: '/api/personal/workspace/studio/obvpm/produce', op: OP_SIMULATE },
        };

        const target = routeMap[action];
        if (!target) return errResult(`Unsupported action "${action}"`);
        const res = await callStudio('POST', target.path, target.op, payload, { timeoutMs: JOB_TIMEOUT_MS });
        if (res.status >= 400) return errResult(`Timeline action ${action} failed (${res.status})`, asRecord(res.body));
        const data = await fetchTimelineStructured(proj);
        return okResult(`Timeline action "${action}" completed.`, { ...asRecord(res.body), ...data });
      } catch (err) {
        return errResult((err as Error).message);
      }
    },
  );

  // 9. App-Only: Models, Workflows, Deployments, Capsules
  registerAppTool(
    server,
    'app_studio_workflows',
    {
      title: 'Studio Models & Workflows',
      description: 'Browse and execute Studio models, workflow templates, serverless deployments, and capsules.',
      inputSchema: {
        action: z
          .enum([
            'list',
            'run_model',
            'run_deployment',
            'submit_task',
            'create_deployment',
            'delete_deployment',
            'invoke_capsule',
            'activate_capsule',
          ])
          .optional(),
        id: z.string().optional(),
        modelId: z.string().optional(),
        templateId: z.string().optional(),
        deploymentId: z.string().optional(),
        capsuleId: z.string().optional(),
        backendId: z.string().optional(),
        name: z.string().optional(),
        params: z.record(z.unknown()).optional(),
        payload: z.record(z.unknown()).optional(),
        policy: POLICY_ENUM.optional(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const action = args.action ?? 'list';
      const payload: Record<string, unknown> = {
        ...(args.payload ?? {}),
        ...(args.params ?? {}),
        ...(args.modelId !== undefined ? { modelId: args.modelId } : {}),
        ...(args.templateId !== undefined ? { templateId: args.templateId } : {}),
        ...(args.deploymentId !== undefined ? { deploymentId: args.deploymentId } : {}),
        ...(args.capsuleId !== undefined ? { capsuleId: args.capsuleId } : {}),
        ...(args.name !== undefined ? { name: args.name } : {}),
        ...(args.policy !== undefined ? { policy: args.policy } : {}),
        ...(toComputePolicy(args.policy) && (args.payload?.computePolicy ?? args.params?.computePolicy) === undefined
          ? { computePolicy: toComputePolicy(args.policy) }
          : {}),
      };

      try {
        const mode = await isProxiedMode();
        if (mode === 'standalone') {
          switch (action) {
            case 'list':
              return okResult('Models & workflows loaded.', await studioWorkspace.getWorkflowsData());
            case 'run_model': {
              const modelId = args.id || args.modelId || (typeof payload.modelId === 'string' ? payload.modelId : '');
              if (!modelId) return errResult('id or modelId is required for action="run_model"');
              const { request } = await studioWorkspace.submitJob({
                product: 'model_api',
                modelId,
                params: args.params ?? payload,
                policy: args.policy,
                backendId: args.backendId,
                wait: false,
              });
              return okResult(`Model "${modelId}" submitted (${request.id}).`, {
                lastResult: { ok: true, request },
                ...(await studioWorkspace.getWorkflowsData()),
              });
            }
            case 'run_deployment': {
              const depId = args.id || args.deploymentId;
              if (!depId) return errResult('deploymentId is required');
              const wf = await studioWorkspace.getWorkflowsData();
              const dep = wf.deployments.find((d) => d.id === depId || d.slug === depId);
              if (!dep) return errResult(`Deployment not found: ${depId}`);
              const { request } = await studioWorkspace.submitJob({
                product: 'serverless_workflow',
                modelId: dep.modelId,
                templateId: dep.modelId.startsWith('tpl_') ? dep.modelId : undefined,
                params: args.params ?? payload,
                policy: dep.computePolicy,
                backendId: args.backendId,
                wait: false,
              });
              return okResult(`Deployment "${depId}" invoked (${request.id}).`, {
                lastResult: { ok: true, request },
                ...(await studioWorkspace.getWorkflowsData()),
              });
            }
            case 'submit_task': {
              const tplId = args.id || args.templateId;
              if (!tplId) return errResult('templateId is required');
              const { request } = await studioWorkspace.submitJob({
                product: 'workflow_template',
                templateId: tplId,
                params: args.params ?? payload,
                policy: args.policy,
                backendId: args.backendId,
                wait: false,
              });
              return okResult(`Workflow "${tplId}" submitted (${request.id}).`, {
                lastResult: { ok: true, request },
                ...(await studioWorkspace.getWorkflowsData()),
              });
            }
            case 'create_deployment': {
              const dep = await studioWorkspace.createDeployment({
                name: args.name || 'Custom Endpoint',
                modelId: args.modelId || 'minimax-h3-obvpm/generate',
              });
              return okResult('Deployment created.', {
                lastResult: { ok: true, deployment: dep },
                ...(await studioWorkspace.getWorkflowsData()),
              });
            }
            case 'delete_deployment': {
              const depId = args.id || args.deploymentId;
              if (!depId) return errResult('deploymentId is required');
              await studioWorkspace.deleteDeployment(depId);
              return okResult(`Deployment "${depId}" deleted.`, await studioWorkspace.getWorkflowsData());
            }
            case 'invoke_capsule': {
              const capId = args.id || args.capsuleId;
              if (!capId) return errResult('capsuleId is required');
              const wf = await studioWorkspace.getWorkflowsData();
              const cap = wf.capsules.find((c) => c.id === capId);
              if (!cap) return errResult(`Capsule not found: ${capId}`);
              const { request } = await studioWorkspace.submitJob({
                product: 'capsule',
                modelId: cap.backingTarget,
                params: { ...cap.defaults, ...(args.params ?? {}) },
                backendId: args.backendId,
                wait: false,
              });
              return okResult(`Capsule "${capId}" executed.`, {
                lastResult: { ok: true, request },
                ...(await studioWorkspace.getWorkflowsData()),
              });
            }
            case 'activate_capsule': {
              const tplId = args.templateId || args.id || activeColdStartTemplateId;
              const { capsule } = await studioWorkspace.activateColdStartCapsule(tplId);
              return okResult(
                capsule ? `Activated "${capsule.templateName}".` : `Activated "${tplId}".`,
                await studioWorkspace.getWorkflowsData(),
              );
            }
          }
        }

        switch (action) {
          case 'list': {
            const data = await fetchWorkflowsStructured();
            return okResult('Models & workflows loaded.', data);
          }

          case 'run_model': {
            const modelId = args.id || args.modelId || (typeof payload.modelId === 'string' ? payload.modelId : '');
            if (!modelId) return errResult('id or modelId is required for action="run_model"');
            const endpoint =
              mode === 'demo'
                ? `/api/personal/workspace/studio/models/${encodeURIComponent(modelId)}/run`
                : `/api/personal/workspace/studio/models/${encodeModelIdPath(modelId)}/infer`;
            const res = await callStudio('POST', endpoint, OP_SIMULATE, payload, { timeoutMs: JOB_TIMEOUT_MS });
            if (res.status >= 400) return errResult(`Model run failed (${res.status})`, asRecord(res.body));
            const data = await fetchWorkflowsStructured();
            return okResult(`Model "${modelId}" submitted.`, { lastResult: res.body, ...data });
          }

          case 'run_deployment': {
            const depId = args.id || args.deploymentId;
            if (!depId) return errResult('id or deploymentId is required for action="run_deployment"');
            const endpoint =
              mode === 'demo'
                ? `/api/personal/workspace/studio/deployments/${encodeURIComponent(depId)}/run`
                : `/api/personal/workspace/studio/deployments/${encodeURIComponent(depId)}/inference`;
            const res = await callStudio('POST', endpoint, OP_SIMULATE, payload, { timeoutMs: JOB_TIMEOUT_MS });
            if (res.status >= 400) return errResult(`Deployment run failed (${res.status})`, asRecord(res.body));
            const data = await fetchWorkflowsStructured();
            return okResult(`Deployment "${depId}" invoked.`, { lastResult: res.body, ...data });
          }

          case 'submit_task': {
            const wfOrTplId = args.id || args.templateId;
            const isDemo = mode === 'demo';
            if (!isDemo && !wfOrTplId) return errResult('templateId is required for action="submit_task"');
            const endpoint = isDemo
              ? wfOrTplId
                ? `/api/personal/workspace/studio/workflows/${encodeURIComponent(wfOrTplId)}/run`
                : '/api/personal/workspace/tasks'
              : `/api/personal/workspace/templates/${encodeURIComponent(wfOrTplId!)}/invoke`;
            const taskPayload = isDemo ? payload : { ...payload, mode: payload.mode ?? args.policy ?? 'dry_run' };
            const res = await callStudio('POST', endpoint, OP_SIMULATE, taskPayload, { timeoutMs: JOB_TIMEOUT_MS });
            if (res.status >= 400) return errResult(`Task submission failed (${res.status})`, asRecord(res.body));
            const data = await fetchWorkflowsStructured();
            return okResult('Task submitted.', { lastResult: res.body, ...data });
          }

          case 'create_deployment': {
            const res = await callStudio('POST', '/api/personal/workspace/studio/deployments', OP_SAVE, payload);
            if (res.status >= 400) return errResult(`Create deployment failed (${res.status})`, asRecord(res.body));
            const data = await fetchWorkflowsStructured();
            return okResult('Deployment created.', { lastResult: res.body, ...data });
          }

          case 'delete_deployment': {
            const depId = args.id || args.deploymentId;
            if (!depId) return errResult('id or deploymentId is required for action="delete_deployment"');
            const res = await callStudio(
              'DELETE',
              `/api/personal/workspace/studio/deployments/${encodeURIComponent(depId)}`,
              mode === 'demo' ? OP_SAVE : OP_SIMULATE,
            );
            if (res.status >= 400) return errResult(`Delete deployment failed (${res.status})`, asRecord(res.body));
            const data = await fetchWorkflowsStructured();
            return okResult(`Deployment "${depId}" deleted.`, { lastResult: res.body, ...data });
          }

          case 'invoke_capsule': {
            const capId = args.id || args.capsuleId;
            if (!capId) return errResult('id or capsuleId is required for action="invoke_capsule"');
            const capInputs = { ...payload };
            delete capInputs.capsuleId;
            const res =
              mode === 'demo'
                ? await callStudio(
                    'POST',
                    `/api/personal/workspace/studio/capsules/${encodeURIComponent(capId)}/invoke`,
                    OP_SIMULATE,
                    payload,
                    { timeoutMs: JOB_TIMEOUT_MS },
                  )
                : await callStudio(
                    'POST',
                    '/api/personal/workspace/studio/capsules',
                    OP_SIMULATE,
                    { capsule: capId, inputs: capInputs },
                    { timeoutMs: JOB_TIMEOUT_MS },
                  );
            if (res.status >= 400) return errResult(`Capsule invoke failed (${res.status})`, asRecord(res.body));
            const data = await fetchWorkflowsStructured();
            return okResult(`Capsule "${capId}" executed.`, { lastResult: res.body, ...data });
          }

          case 'activate_capsule': {
            const templateId = args.templateId || args.id || String(payload.templateId || activeColdStartTemplateId);
            activeColdStartTemplateId = templateId;
            if (mode === 'demo') {
              await callStudio('POST', '/api/personal/workspace/studio/compute/colab', OP_SAVE, {
                action: 'activate_capsule',
                templateId,
              });
            }
            const data = await fetchWorkflowsStructured();
            const cap = data.coldStart.capsules.find((c) => c.templateId === templateId || c.capsuleId === templateId);
            if (cap?.preloadProfile) activeColdStartProfile = cap.preloadProfile;
            return okResult(
              cap
                ? `Activated cold-start capsule "${cap.templateName}".`
                : `Activated cold-start capsule "${templateId}".`,
              { ...data },
            );
          }
        }
      } catch (err) {
        return errResult((err as Error).message);
      }
    },
  );

  // 10. App-Only: Media Preview Proxy (<= 1.5 MiB data URL)
  registerAppTool(
    server,
    'app_studio_media_preview',
    {
      title: 'Studio Media Preview',
      description: 'Fetch a small image thumbnail (<= 1.5 MiB) via the server bridge and return a safe data URL.',
      inputSchema: {
        urlOrPath: z.string().min(1),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      try {
        const preview = await fetchMediaPreviewDataUrl(args.urlOrPath);
        if (preview.error) {
          return errResult(preview.error, { error: preview.error });
        }
        return okResult('Media preview loaded.', {
          dataUrl: preview.dataUrl,
          mimeType: preview.mimeType,
          bytes: preview.bytes,
        });
      } catch (err) {
        return errResult((err as Error).message);
      }
    },
  );

  // 11. App-Only: Settings Persistence
  registerAppTool(
    server,
    'app_studio_settings',
    {
      title: 'Studio App Settings',
      description: 'Read or persist Director Studio UI preferences in the plugin data directory.',
      inputSchema: {
        action: z.enum(['get', 'save']).optional(),
        webBaseUrl: z.string().optional(),
        autoRefreshSec: z.number().int().min(0).max(3600).optional(),
        defaultTab: TAB_ENUM.optional(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      try {
        const action = args.action ?? 'get';
        const settings =
          action === 'save'
            ? await saveSettings({
                webBaseUrl: args.webBaseUrl,
                autoRefreshSec: args.autoRefreshSec,
                defaultTab: args.defaultTab,
              })
            : await loadSettings();
        const [connection, reg] = await Promise.all([getConnectionInfo(), backendRegistry.getState()]);
        return okResult(`Settings ${action === 'save' ? 'saved' : 'loaded'}.`, {
          webBaseUrl: settings.webBaseUrl,
          autoRefreshSec: settings.autoRefreshSec,
          defaultTab: settings.defaultTab,
          connectionMode: connection.mode,
          connection,
          routingPolicy: reg.routingPolicy,
          pinnedBackendId: reg.pinnedBackendId,
          backends: reg.backends.map(sanitizeBackendView),
        });
      } catch (err) {
        return errResult((err as Error).message);
      }
    },
  );
}
