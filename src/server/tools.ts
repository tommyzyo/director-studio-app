/**
 * MCP App tool & resource registration for Director Studio.
 * Exposes 1 model-visible entrypoint tool (`director_open_studio`),
 * 1 `ui://` HTML resource (`ui://director-studio/app.html`),
 * and 9 `visibility: ['app']` UI-only backend tools.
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
  callStudio,
  fetchMediaPreviewDataUrl,
  getConnectionInfo,
  getTransportMode,
  loadSettings,
  saveSettings,
  type StudioConnectionInfo,
} from './bridge.js';
import { H3_COLD_START_CAPSULES, type H3ColdStartCapsule } from '../shared/h3-catalog.js';

export const APP_VERSION = '1.0.0';
export const RESOURCE_URI = 'ui://director-studio/app.html';

const TAB_ENUM = z.enum(['compute', 'requests', 'assets', 'timeline', 'workflows', 'settings']);
const POLICY_ENUM = z.enum(['local_gpu', 'colab_live', 'dry_run']);

const OP_READ = 'project.read';
const OP_PREVIEW = 'workflow.preview';
const OP_SAVE = 'workflow.save';
const OP_SIMULATE = 'workflow.simulate';

const BYTES_PER_GB = 1024 ** 3;
const BYTES_PER_MB = 1024 ** 2;

const APP_ONLY_META = {
  ui: {
    resourceUri: RESOURCE_URI,
    visibility: ['app'] as ('app' | 'model')[],
  },
};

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
  const online = Boolean(raw.online ?? raw.available ?? (raw.comfyStatus !== 'offline' && raw.comfyuiStatus !== 'offline'));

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
    typeof raw.expiresAt === 'string'
      ? raw.expiresAt
      : typeof raw.tokenExpiresInSeconds === 'number'
        ? new Date(Date.now() + raw.tokenExpiresInSeconds * 1000).toISOString()
        : undefined;

  return {
    id: String(raw.endpoint || raw.id || ''),
    account: String(raw.accountEmail || raw.accountLabel || raw.accountId || raw.account || ''),
    gpu: String(raw.accelerator || raw.gpu || 'GPU'),
    vramTotalGb: Number(resources.vramTotalGb ?? raw.vramTotalGb ?? 0),
    vramUsedGb: Number(resources.vramUsedGb ?? raw.vramUsedGb ?? 0),
    ramTotalGb: Number(resources.ramTotalGb ?? raw.ramTotalGb ?? 0),
    ramUsedGb: Number(resources.ramUsedGb ?? raw.ramUsedGb ?? 0),
    diskTotalGb: Number(resources.diskTotalGb ?? raw.diskTotalGb ?? 0),
    diskUsedGb: Number(resources.diskUsedGb ?? raw.diskUsedGb ?? 0),
    status,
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
  const elapsedSec =
    typeof raw.elapsedSec === 'number'
      ? raw.elapsedSec
      : typeof raw.startedAt === 'string'
        ? Math.max(0, Math.round((Date.now() - Date.parse(raw.startedAt)) / 1000))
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
    wonRuntimeId:
      typeof raw.wonRuntimeId === 'string'
        ? raw.wonRuntimeId
        : typeof wonCards[0]?.endpoint === 'string'
          ? wonCards[0].endpoint
          : undefined,
    message: typeof raw.statusMessage === 'string' ? raw.statusMessage : typeof raw.message === 'string' ? raw.message : undefined,
    startedAt: String(raw.startedAt || new Date().toISOString()),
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
  const gpuName = String(overview.localGpuName || 'Local GPU');
  const vramUsed = Number(overview.localVramUsedGb ?? 0);
  const vramTotal = Number(overview.localVramTotalGb ?? 0);
  const colabCount = Number(overview.activeColabCount ?? 0);
  const races = Number(overview.activeRacesCount ?? 0);
  const running = Number(overview.runningRequests ?? 0);
  const queued = Number(overview.queuedRequests ?? 0);

  return [
    `Director Studio (${conn.label})`,
    `Local GPU: ${gpuName} (${vramUsed}/${vramTotal} GB VRAM)`,
    `Colab: ${colabCount} live runtime(s), ${races} active race(s)`,
    `Queue: ${running} running, ${queued} queued`,
  ].join(' | ');
}

async function fetchOverviewStructured() {
  const [connection, overviewRes, backendsRes, tasksRes] = await Promise.allSettled([
    getConnectionInfo(),
    callStudio('GET', '/api/personal/workspace/studio/overview', OP_READ),
    callStudio('GET', '/api/personal/workspace/studio/compute/backends', OP_READ),
    callStudio('GET', '/api/personal/workspace/tasks', OP_READ),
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
  const localRaw = asRecord(
    Object.keys(asRecord(bk.localGpu)).length > 0 ? bk.localGpu : ov.localGpu,
  );
  const localGpu = normalizeLocalGpu(localRaw);
  const tasks = asArray(tk.tasks);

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
        asArray(bk.runtimes).length ??
        0,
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

let activeColdStartTemplateId = 'tpl_h3_hybrid_selflift_2x';
let activeColdStartProfile = 'ten_eros';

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
        : known?.preloadProfile ?? 'ten_eros',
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
    strategy: 'minimal_base_plus_per_workflow_capsule',
    capsules,
  };
}

async function fetchComputeStructured(force = false) {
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

async function fetchRequestsStructured(filters: {
  status?: string;
  product?: string;
  search?: string;
  limit?: number;
} = {}) {
  const [reqRes, taskRes] = await Promise.all([
    callStudio('POST', '/api/personal/workspace/studio/requests/query', OP_PREVIEW, {
      status: filters.status,
      product: filters.product,
      search: filters.search,
      limit: filters.limit ?? 50,
    }),
    callStudio('GET', '/api/personal/workspace/tasks', OP_READ),
  ]);

  const reqBody = asRecord(reqRes.body);
  const taskBody = asRecord(taskRes.body);
  return {
    requests: asArray<Record<string, unknown>>(reqBody.requests ?? reqBody.items).map(normalizeRequestItem),
    tasks: asArray(taskBody.tasks ?? taskBody.items),
  };
}

async function fetchAssetsStructured(filters: { kind?: string; search?: string } = {}) {
  const [assetsRes, refpacksRes, lorasRes, storageRes] = await Promise.all([
    callStudio('GET', '/api/personal/workspace/assets', OP_READ),
    callStudio('GET', '/api/personal/workspace/studio/refpacks', OP_READ),
    callStudio('GET', '/api/personal/workspace/studio/lora-assets', OP_READ),
    callStudio('GET', '/api/personal/workspace/studio/storage/library', OP_READ),
  ]);
  const aBody = asRecord(assetsRes.body);
  const rBody = asRecord(refpacksRes.body);
  const lBody = asRecord(lorasRes.body);
  const sBody = asRecord(storageRes.body);
  const storageRaw = asRecord(sBody.storage ?? sBody);

  let assets = asArray<Record<string, unknown>>(aBody.assets ?? aBody.items);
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
  const defaultProj = projectId || 'proj-neon-noir';
  const [obvpmRes, filmRes, vlogRes, supRes] = await Promise.all([
    callStudio('GET', '/api/personal/workspace/studio/obvpm/overview', OP_READ),
    callStudio('POST', '/api/personal/workspace/studio/film/state', OP_PREVIEW, { projectId }),
    callStudio('GET', '/api/personal/workspace/studio/vlog/overview', OP_READ),
    callStudio(
      'GET',
      `/api/personal/workspace/studio/film/supervision/${encodeURIComponent(defaultProj)}`,
      OP_READ,
    ),
  ]);

  const filmBody = asRecord(filmRes.body);
  const obvpmBody = asRecord(obvpmRes.body);
  const vlogBody = asRecord(vlogRes.body);
  const supBody = asRecord(supRes.body);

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
    filmBody.activeProjectId ?? obvpmBody.activeProjectId ?? projectId ?? projects[0]?.id ?? defaultProj,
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
    shots: asArray(filmBody.shots ?? obvpmBody.shots),
    supervision: asArray(supBody.notes),
    vlog,
  };
}

async function fetchWorkflowsStructured() {
  const [modelsRes, templatesRes, workflowsRes, deploymentsRes, capsulesRes] = await Promise.all([
    callStudio('GET', '/api/personal/workspace/studio/models', OP_READ),
    callStudio('GET', '/api/personal/workspace/templates', OP_READ),
    callStudio('GET', '/api/personal/workspace/studio/workflows', OP_READ),
    callStudio('GET', '/api/personal/workspace/studio/deployments', OP_READ),
    callStudio('GET', '/api/personal/workspace/studio/capsules', OP_READ),
  ]);
  const mBody = asRecord(modelsRes.body);
  const tBody = asRecord(templatesRes.body);
  const wBody = asRecord(workflowsRes.body);
  const dBody = asRecord(deploymentsRes.body);
  const cBody = asRecord(capsulesRes.body);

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
      description: 'Interactive cockpit UI for Director Studio (Compute, Requests, Assets, Timeline, Workflows, Settings)',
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

  // 2. Single Model-Visible Entrypoint Tool
  registerAppTool(
    server,
    'director_open_studio',
    {
      title: 'Director Studio',
      description:
        'Open the Director Studio interactive cockpit (GPU compute & Colab racer, render requests, assets & RefPacks, timeline review, models & workflows). All arguments are optional.',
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
      description: 'Fetch Local GPU telemetry and Colab GPU Racer dashboard.',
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

  // 5. App-Only: Compute Action
  registerAppTool(
    server,
    'app_studio_compute_action',
    {
      title: 'Studio Compute Action',
      description: 'Execute local VRAM free or Colab GPU racer/runtime actions.',
      inputSchema: {
        action: z.string().min(1),
        payload: z.record(z.unknown()).optional(),
        runtimeId: z.string().optional(),
        raceId: z.string().optional(),
        account: z.string().optional(),
        accountId: z.string().optional(),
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

        if (args.action === 'activate_capsule' && getTransportMode() !== 'demo') {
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
        if (action === 'get') {
          if (!args.id) return errResult('id is required for action="get"');
          const endpoint =
            args.kind === 'task'
              ? `/api/personal/workspace/tasks/${encodeURIComponent(args.id)}`
              : `/api/personal/workspace/studio/requests/${encodeURIComponent(args.id)}`;
          const res = await callStudio('GET', endpoint, OP_READ);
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
        action: z.enum(['list', 'upload', 'update', 'delete', 'scan_loras', 'refpacks_action', 'cache_cleanup']).optional(),
        id: z.string().optional(),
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
            const res = await callStudio(
              'DELETE',
              `/api/personal/workspace/assets/${encodeURIComponent(args.id)}`,
              OP_SAVE,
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
            const res = await callStudio(
              'POST',
              isInspect ? '/api/personal/workspace/studio/refpacks/inspect' : '/api/personal/workspace/studio/refpacks',
              isInspect ? OP_PREVIEW : OP_SAVE,
              body,
            );
            if (res.status >= 400) return errResult(`RefPacks action failed (${res.status})`, asRecord(res.body));
            const data = await fetchAssetsStructured();
            return okResult('RefPack updated.', { ...asRecord(res.body), ...data });
          }

          case 'cache_cleanup': {
            const res = await callStudio('POST', '/api/personal/workspace/studio/storage/cleanup', OP_SAVE, payload);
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
        shotId: z.string().optional(),
        noteId: z.string().optional(),
        op: z.string().optional(),
        severity: z.string().optional(),
        text: z.string().optional(),
        author: z.string().optional(),
        status: z.string().optional(),
        durationSec: z.number().optional(),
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
        if (action === 'list') {
          const data = await fetchTimelineStructured(args.projectId);
          return okResult('Timeline loaded.', data);
        }

        const proj = args.projectId || 'proj-neon-noir';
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
        const res = await callStudio('POST', target.path, target.op, payload);
        if (res.status >= 400) return errResult(`Timeline action ${action} failed (${res.status})`, asRecord(res.body));
        const data = await fetchTimelineStructured(args.projectId);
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
      };

      try {
        switch (action) {
          case 'list': {
            const data = await fetchWorkflowsStructured();
            return okResult('Models & workflows loaded.', data);
          }

          case 'run_model': {
            const modelId = args.id || args.modelId || String(payload.modelId || 'workflow/hybrid-selflift-2x');
            const endpoint =
              getTransportMode() === 'demo'
                ? `/api/personal/workspace/studio/models/${encodeURIComponent(modelId)}/run`
                : `/api/personal/workspace/studio/models/${encodeURIComponent(modelId)}/infer`;
            const res = await callStudio('POST', endpoint, OP_SIMULATE, payload);
            if (res.status >= 400) return errResult(`Model run failed (${res.status})`, asRecord(res.body));
            const data = await fetchWorkflowsStructured();
            return okResult(`Model "${modelId}" submitted.`, { lastResult: res.body, ...data });
          }

          case 'run_deployment': {
            const depId = args.id || args.deploymentId;
            if (!depId) return errResult('id or deploymentId is required for action="run_deployment"');
            const endpoint =
              getTransportMode() === 'demo'
                ? `/api/personal/workspace/studio/deployments/${encodeURIComponent(depId)}/run`
                : `/api/personal/workspace/studio/deployments/${encodeURIComponent(depId)}/inference`;
            const res = await callStudio('POST', endpoint, OP_SIMULATE, payload);
            if (res.status >= 400) return errResult(`Deployment run failed (${res.status})`, asRecord(res.body));
            const data = await fetchWorkflowsStructured();
            return okResult(`Deployment "${depId}" invoked.`, { lastResult: res.body, ...data });
          }

          case 'submit_task': {
            const wfOrTplId = args.id || args.templateId;
            const endpoint = wfOrTplId
              ? `/api/personal/workspace/studio/workflows/${encodeURIComponent(wfOrTplId)}/run`
              : '/api/personal/workspace/tasks';
            const res = await callStudio('POST', endpoint, OP_SIMULATE, payload);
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
              OP_SAVE,
            );
            if (res.status >= 400) return errResult(`Delete deployment failed (${res.status})`, asRecord(res.body));
            const data = await fetchWorkflowsStructured();
            return okResult(`Deployment "${depId}" deleted.`, { lastResult: res.body, ...data });
          }

          case 'invoke_capsule': {
            const capId = args.id || args.capsuleId;
            if (!capId) return errResult('id or capsuleId is required for action="invoke_capsule"');
            const res = await callStudio(
              'POST',
              `/api/personal/workspace/studio/capsules/${encodeURIComponent(capId)}/invoke`,
              OP_SIMULATE,
              payload,
            );
            if (res.status >= 400) return errResult(`Capsule invoke failed (${res.status})`, asRecord(res.body));
            const data = await fetchWorkflowsStructured();
            return okResult(`Capsule "${capId}" executed.`, { lastResult: res.body, ...data });
          }

          case 'activate_capsule': {
            const templateId = args.templateId || args.id || String(payload.templateId || activeColdStartTemplateId);
            activeColdStartTemplateId = templateId;
            if (getTransportMode() === 'demo') {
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
        const connection = await getConnectionInfo();
        return okResult(`Settings ${action === 'save' ? 'saved' : 'loaded'}.`, {
          webBaseUrl: settings.webBaseUrl,
          autoRefreshSec: settings.autoRefreshSec,
          defaultTab: settings.defaultTab,
          connectionMode: connection.mode,
          connection,
        });
      } catch (err) {
        return errResult((err as Error).message);
      }
    },
  );
}
