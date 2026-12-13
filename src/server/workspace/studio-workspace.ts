/**
 * Standalone Persistent Workspace Engine for Director Studio.
 *
 * Manages local state in `${DIRECTOR_STUDIO_APP_DATA_DIR}/workspace/` so the plugin
 * runs 100% independently of any external website system, while dispatching GPU jobs
 * to Cloud Colab (`colab-cloud`), Generic ComfyUI nodes (`comfyui-node`), or an
 * optional Studio API adapter (`studio-api`).
 */

import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  H3_COLD_START_CAPSULES,
  H3_DEPLOYMENTS,
  H3_DIRECTOR_CAPSULES,
  H3_MODELS,
  H3_TEMPLATES,
  UNIFIED_CAPSULE_ID,
  UNIFIED_CAPSULE_TEMPLATE_ID,
  type H3ColdStartCapsule,
  type H3DeploymentSpec,
  type H3ModelSpec,
  type H3TemplateSpec,
} from '../../shared/h3-catalog.js';
import { backendRegistry } from '../backends/backend-registry.js';
import { inferMimeFromFilename } from '../backends/comfyui-client.js';
import { callStudioAdapter } from '../bridge.js';
import { colabEngine } from '../colab/colab-engine.js';
import {
  normalizeRefPackSlots,
  snapFramesToH3Grid,
  synthesizeWorkflowGraph,
  type LoraMountInput,
  type RefPackSlotInput,
} from '../comfy/workflow-synthesizer.js';
import {
  ensurePrivateDir,
  readJsonFile,
  resolvePluginDataDir,
  sanitizeSlugId,
  scrubSecrets,
  withDomainLock,
  writeJsonAtomic,
} from '../state/file-lock.js';

const execFileAsync = promisify(execFile);

export interface WorkspaceRequestRecord {
  id: string;
  product: string;
  model: string;
  targetId: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  prompt?: string;
  progress: number;
  backendId?: string;
  backendLabel?: string;
  workflowDigest?: string;
  seedUsed?: number;
  modality?: 'image' | 'video' | 'audio';
  storageLocation?: 'google_drive' | 'local';
  openUrl?: string;
  driveFileId?: string;
  drivePath?: string;
  accountEmail?: string;
  thumbPath?: string;
  outputUrl?: string;
  outputPath?: string;
  error?: string;
  payload?: Record<string, unknown>;
  result?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceAssetRecord {
  id: string;
  name: string;
  kind: 'image' | 'video' | 'audio' | 'ref' | 'other';
  mimeType?: string;
  sizeBytes?: number;
  storageLocation?: 'google_drive' | 'local';
  openUrl?: string;
  driveFileId?: string;
  drivePath?: string;
  accountEmail?: string;
  thumbPath?: string;
  url?: string;
  path?: string;
  tags?: string[];
  width?: number;
  height?: number;
  durationSec?: number;
  createdAt: string;
}

export interface WorkspaceRefPackRecord {
  id: string;
  filename: string;
  name: string;
  role: string;
  character: string;
  state: string;
  status: 'ready' | 'building' | 'draft' | 'archived';
  imageCount: number;
  sourceAssets?: string[];
  slots?: RefPackSlotInput[];
  isSceneBundle?: boolean;
  storageLocation?: 'google_drive' | 'local';
  openUrl?: string;
  driveFileId?: string;
  drivePath?: string;
  accountEmail?: string;
  thumbPath?: string;
  previewUrl?: string;
  anchorPrompt?: string;
  updatedAt: string;
}

export interface WorkspaceLoraRecord {
  id: string;
  name: string;
  filename: string;
  baseModel?: string;
  sizeMb?: number;
  triggerWords?: string[];
  status: string;
  path?: string;
}

export interface WorkspaceShotRecord {
  id: string;
  index: number;
  title: string;
  mode: 'obvpm' | 'film' | 'vlog';
  relation: 'new' | 'extend' | 'prepend' | 'bridge' | 'loop';
  status: 'draft' | 'generating' | 'generated' | 'upscaled' | 'approved' | 'needs_revision';
  durationSec: number;
  frames: number;
  hasMctx: boolean;
  hasCond: boolean;
  camera?: string;
  prompt?: string;
  dialogue?: string;
  storageLocation?: 'google_drive' | 'local';
  openUrl?: string;
  driveFileId?: string;
  drivePath?: string;
  accountEmail?: string;
  thumbPath?: string;
  previewUrl?: string;
  clipUrl?: string;
  clipPath?: string;
  comfyRelPath?: string;
  takes?: string[];
  seamOverrides?: Record<string, unknown>;
  score?: number;
}

export interface WorkspaceSupervisionNote {
  id: string;
  shotId?: string;
  author: string;
  severity: 'note' | 'warn' | 'blocker';
  text: string;
  resolved: boolean;
  createdAt: string;
}

export interface WorkspaceProjectRecord {
  id: string;
  title: string;
  mode: 'obvpm' | 'film' | 'vlog';
  activeBranch: string;
  branches: Record<string, WorkspaceShotRecord[]>;
  supervision: WorkspaceSupervisionNote[];
  supervisionStage?: string;
  aspectRatio: string;
  status: string;
  masterOutputPath?: string;
  createdAt: string;
  updatedAt: string;
}

interface PersistedCatalogOverlay {
  activeColdStartTemplateId: string;
  activeColdStartProfile: string;
  customModels: H3ModelSpec[];
  customTemplates: Array<H3TemplateSpec & { rawWorkflow?: Record<string, unknown>; revision?: number }>;
  deployments: H3DeploymentSpec[];
}

const DEFAULT_BUILT_IN_LORAS: WorkspaceLoraRecord[] = [
  {
    id: 'sweetsmile_v2_9step',
    name: 'SweetsmileV2 Hybrid 9-Step Few-Step',
    filename: 'minimax_h3_hybrid_b25_49-SweetsmileV2-bf16_backbone208.safetensors',
    baseModel: 'MiniMax-H3 Hybrid B25-49',
    sizeMb: 412,
    triggerWords: [],
    status: 'ready',
  },
  {
    id: 'dmad_h3_4step_critic',
    name: 'DMAD H3 4-Step Full Critic',
    filename: 'dmad_minimax_h3_4step_full_critic_comfyui.safetensors',
    baseModel: 'MiniMax-H3 Hybrid B25-49',
    sizeMb: 328,
    triggerWords: [],
    status: 'ready',
  },
  {
    id: 'realism_people_fal',
    name: 'Realism People Cinema',
    filename: 'realism_people_fal.safetensors',
    baseModel: 'MiniMax-H3',
    sizeMb: 218,
    triggerWords: ['35mm_natural_skin'],
    status: 'ready',
  },
];

export class StudioWorkspace {
  private readonly cancelledIds = new Set<string>();

  private get wsDir(): string {
    return path.join(resolvePluginDataDir(), 'workspace');
  }

  private get requestsPath(): string {
    return path.join(this.wsDir, 'requests.json');
  }

  private get assetsPath(): string {
    return path.join(this.wsDir, 'assets.json');
  }

  private get refpacksPath(): string {
    return path.join(this.wsDir, 'refpacks.json');
  }

  private get lorasPath(): string {
    return path.join(this.wsDir, 'loras.json');
  }

  private get projectsPath(): string {
    return path.join(this.wsDir, 'projects.json');
  }

  private get catalogOverlayPath(): string {
    return path.join(this.wsDir, 'catalog-overlay.json');
  }

  /**
   * Build a compact cached JPEG data URL (<= 38 KiB binary / <= 51 KB base64) for UI list views
   * so thumbnails render immediately without any extra `tools/call` round-trips or path arguments.
   */
  private async buildInlineThumbDataUrl(pathOrUrl?: string): Promise<string | undefined> {
    const trimmed = pathOrUrl?.trim();
    if (!trimmed) return undefined;
    if (trimmed.startsWith('data:image/')) return trimmed;
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return undefined;

    const allowedRoot = path.resolve(resolvePluginDataDir());
    const resolved = path.isAbsolute(trimmed) ? path.resolve(trimmed) : path.resolve(allowedRoot, trimmed);
    if (!resolved.startsWith(`${allowedRoot}${path.sep}`) || !fsSync.existsSync(resolved)) {
      return undefined;
    }

    const mime = inferMimeFromFilename(resolved);
    const isImage = mime.startsWith('image/');
    const isVideo = mime.startsWith('video/');
    if (!isImage && !isVideo) return undefined;

    try {
      const stat = await fs.stat(resolved);
      if (isImage && stat.size <= 36 * 1024) {
        const raw = await fs.readFile(resolved);
        return `data:${mime};base64,${raw.toString('base64')}`;
      }

      const thumbsDir = await ensurePrivateDir(path.join(this.wsDir, '.thumbs'), 0o700);
      const cacheKey = crypto
        .createHash('sha1')
        .update(`inline520:${resolved}:${stat.size}:${stat.mtimeMs}`)
        .digest('hex')
        .slice(0, 16);
      const thumbPath = path.join(thumbsDir, `${cacheKey}.jpg`);

      if (!fsSync.existsSync(thumbPath)) {
        const tiers = [
          { dim: 520, q: 54, ffQ: '7' },
          { dim: 380, q: 44, ffQ: '11' },
        ];
        for (const tier of tiers) {
          let ok = false;
          if (isImage && process.platform === 'darwin') {
            try {
              await execFileAsync('/usr/bin/sips', [
                '-Z',
                String(tier.dim),
                '-s',
                'format',
                'jpeg',
                '-s',
                'formatOptions',
                String(tier.q),
                resolved,
                '--out',
                thumbPath,
              ]);
              ok = fsSync.existsSync(thumbPath);
            } catch {
              ok = false;
            }
          }
          if (!ok) {
            await execFileAsync('ffmpeg', [
              '-y',
              '-i',
              resolved,
              '-frames:v',
              '1',
              '-vf',
              `scale='min(${tier.dim},iw)':-2`,
              '-q:v',
              tier.ffQ,
              thumbPath,
            ]);
          }
          const st = await fs.stat(thumbPath);
          if (st.size <= 38 * 1024) break;
        }
      }

      const buf = await fs.readFile(thumbPath);
      return `data:image/jpeg;base64,${buf.toString('base64')}`;
    } catch {
      return undefined;
    }
  }

  // ==========================================================================
  // Catalog, Models, Workflows, Deployments & Cold-Start Capsules
  // ==========================================================================

  private async loadCatalogOverlay(): Promise<PersistedCatalogOverlay> {
    const fallback: PersistedCatalogOverlay = {
      activeColdStartTemplateId: UNIFIED_CAPSULE_TEMPLATE_ID,
      activeColdStartProfile: 'director_all_in_one',
      customModels: [],
      customTemplates: [],
      deployments: [...H3_DEPLOYMENTS],
    };
    const raw = await readJsonFile<Partial<PersistedCatalogOverlay>>(this.catalogOverlayPath, fallback);
    const legacyDeploymentIds = new Set([
      'dep_d75459206b13',
      'dep_2e71c686598f',
      'dep_302ad2164d23',
      'dep_7fc7b96f9953',
      'dep_93ff64436800',
      'dep_e8d6245d994a',
      'dep_lora_cdba76dcdf',
    ]);
    let deployments = Array.isArray(raw.deployments) ? raw.deployments : fallback.deployments;
    if (deployments.some((d) => legacyDeploymentIds.has(d.id))) {
      const userCustomDeps = deployments.filter(
        (d) => !legacyDeploymentIds.has(d.id) && !H3_DEPLOYMENTS.some((b) => b.id === d.id),
      );
      deployments = [...userCustomDeps, ...H3_DEPLOYMENTS];
    }

    const activeId = H3_COLD_START_CAPSULES.some((c) => c.templateId === raw.activeColdStartTemplateId)
      ? raw.activeColdStartTemplateId!
      : UNIFIED_CAPSULE_TEMPLATE_ID;

    return {
      activeColdStartTemplateId: activeId,
      activeColdStartProfile: H3_COLD_START_CAPSULES[0]?.preloadProfile || 'director_all_in_one',
      customModels: Array.isArray(raw.customModels) ? raw.customModels : [],
      customTemplates: Array.isArray(raw.customTemplates) ? raw.customTemplates : [],
      deployments,
    };
  }

  private async saveCatalogOverlay(overlay: PersistedCatalogOverlay): Promise<void> {
    await writeJsonAtomic(this.catalogOverlayPath, overlay, { mode: 0o600 });
  }

  async getColdStartState(): Promise<{
    activeTemplateId: string;
    activeProfile: string;
    strategy: string;
    capsules: H3ColdStartCapsule[];
  }> {
    const overlay = await this.loadCatalogOverlay();
    const active =
      H3_COLD_START_CAPSULES.find((c) => c.templateId === overlay.activeColdStartTemplateId) ??
      H3_COLD_START_CAPSULES[0];
    return {
      activeTemplateId: active.templateId,
      activeProfile: active.preloadProfile || overlay.activeColdStartProfile,
      strategy: 'single_unified_production_capsule',
      capsules: H3_COLD_START_CAPSULES,
    };
  }

  async activateColdStartCapsule(templateOrCapsuleId: string): Promise<{
    capsule: H3ColdStartCapsule | undefined;
    coldStart: Awaited<ReturnType<StudioWorkspace['getColdStartState']>>;
  }> {
    return withDomainLock('ws:catalog', async () => {
      const overlay = await this.loadCatalogOverlay();
      const tplHit = H3_TEMPLATES.find((t) => t.id === templateOrCapsuleId);
      const hit =
        H3_COLD_START_CAPSULES.find(
          (c) =>
            c.templateId === templateOrCapsuleId ||
            c.capsuleId === templateOrCapsuleId ||
            (tplHit && c.capsuleId === tplHit.coldStartCapsuleId),
        ) ?? H3_COLD_START_CAPSULES[0];
      overlay.activeColdStartTemplateId = hit.templateId;
      if (hit.preloadProfile) overlay.activeColdStartProfile = hit.preloadProfile;
      await this.saveCatalogOverlay(overlay);
      return {
        capsule: hit,
        coldStart: await this.getColdStartState(),
      };
    });
  }

  async getWorkflowsData(): Promise<{
    models: H3ModelSpec[];
    templates: Array<H3TemplateSpec & { rawWorkflow?: Record<string, unknown>; revision?: number }>;
    workflows: Array<{ id: string; name: string; status: string; summary: string; stepsCount: number }>;
    deployments: H3DeploymentSpec[];
    capsules: typeof H3_DIRECTOR_CAPSULES;
    coldStart: Awaited<ReturnType<StudioWorkspace['getColdStartState']>>;
  }> {
    const overlay = await this.loadCatalogOverlay();
    const models = [...H3_MODELS, ...overlay.customModels];
    const templates = [...H3_TEMPLATES, ...overlay.customTemplates];
    const workflows = templates.map((t) => ({
      id: t.id,
      name: t.name,
      status: 'ready',
      summary: t.description,
      stepsCount: t.stepsCount,
    }));
    return {
      models,
      templates,
      workflows,
      deployments: overlay.deployments,
      capsules: H3_DIRECTOR_CAPSULES,
      coldStart: await this.getColdStartState(),
    };
  }

  async registerCustomModel(input: {
    id: string;
    name: string;
    family?: string;
    category?: H3ModelSpec['category'];
    defaultBackend?: 'local_gpu' | 'colab_live' | 'dry_run';
    vramRequiredGb?: number;
    backingTemplateId?: string;
    description?: string;
    tags?: string[];
  }): Promise<H3ModelSpec> {
    return withDomainLock('ws:catalog', async () => {
      const overlay = await this.loadCatalogOverlay();
      const spec: H3ModelSpec = {
        id: input.id.trim(),
        name: input.name.trim(),
        family: input.family?.trim() || 'Custom',
        category: input.category || 'video',
        technicalEngine: 'Custom ComfyUI Graph',
        defaultBackend: input.defaultBackend || 'colab_live',
        vramRequiredGb: input.vramRequiredGb ?? 24,
        tags: input.tags ?? ['Custom'],
        backingTemplateId: input.backingTemplateId,
        supportsLoras: true,
        description: input.description?.trim() || input.name.trim(),
        paramsSchema: [
          { key: 'prompt', label: 'Prompt', type: 'text', defaultValue: '' },
        ],
      };
      overlay.customModels = [...overlay.customModels.filter((m) => m.id !== spec.id), spec];
      await this.saveCatalogOverlay(overlay);
      return spec;
    });
  }

  async deleteCustomModel(modelId: string): Promise<boolean> {
    return withDomainLock('ws:catalog', async () => {
      const overlay = await this.loadCatalogOverlay();
      const before = overlay.customModels.length;
      overlay.customModels = overlay.customModels.filter((m) => m.id !== modelId);
      await this.saveCatalogOverlay(overlay);
      return overlay.customModels.length < before;
    });
  }

  async saveWorkflowVersion(input: {
    id?: string;
    name: string;
    description?: string;
    category?: string;
    defaultPolicy?: 'local_gpu' | 'colab_live' | 'dry_run';
    rawWorkflow?: Record<string, unknown>;
  }): Promise<H3TemplateSpec & { rawWorkflow?: Record<string, unknown>; revision: number }> {
    return withDomainLock('ws:catalog', async () => {
      const overlay = await this.loadCatalogOverlay();
      const id = input.id?.trim() || `tpl_custom_${sanitizeSlugId(input.name, 'wf')}`;
      const prev = overlay.customTemplates.find((t) => t.id === id);
      const revision = (prev?.revision ?? 0) + 1;
      const stepsCount = input.rawWorkflow ? Object.keys(input.rawWorkflow).length : prev?.stepsCount ?? 8;
      const entry = {
        id,
        name: input.name.trim(),
        category: input.category?.trim() || 'Custom Workflow',
        family: 'custom',
        description: input.description?.trim() || input.name.trim(),
        stepsCount,
        defaultPolicy: input.defaultPolicy || 'colab_live',
        tags: ['Custom', `v${revision}`],
        coldStartCapsuleId: UNIFIED_CAPSULE_ID,
        estimatedBootSec: H3_COLD_START_CAPSULES[0]?.bootSec ?? 85,
        weightGb: H3_COLD_START_CAPSULES[0]?.weightGb ?? 76.4,
        preloadModelsCount: H3_COLD_START_CAPSULES[0]?.models.length ?? 11,
        targetRuntime: 'colab_cuda_g4' as const,
        rawWorkflow: input.rawWorkflow ?? prev?.rawWorkflow,
        revision,
      };
      overlay.customTemplates = [...overlay.customTemplates.filter((t) => t.id !== id), entry];
      await this.saveCatalogOverlay(overlay);
      return entry;
    });
  }

  async createDeployment(input: {
    name: string;
    modelId: string;
    computePolicy?: string;
    colabGpuTier?: string;
    note?: string;
  }): Promise<H3DeploymentSpec> {
    return withDomainLock('ws:catalog', async () => {
      const overlay = await this.loadCatalogOverlay();
      const slug = sanitizeSlugId(input.name, 'dep');
      const id = `dep_${crypto.randomBytes(5).toString('hex')}`;
      const dep: H3DeploymentSpec = {
        id,
        name: input.name.trim(),
        slug,
        modelId: input.modelId.trim(),
        status: 'active',
        endpoint: `/deployments/${id}/inference`,
        invocations24h: 0,
        p95Ms: 0,
        computePolicy: input.computePolicy || 'colab_tier',
        colabGpuTier: input.colabGpuTier || 'G4',
        estimatedVramGb: 48,
        modality:
          input.modelId.includes('voxcpm2') || input.modelId.includes('ace-step')
            ? 'audio'
            : input.modelId.includes('image')
              ? 'image'
              : 'video',
        note: input.note?.trim() || 'Standalone Serverless Deployment',
      };
      overlay.deployments = [dep, ...overlay.deployments];
      await this.saveCatalogOverlay(overlay);
      return dep;
    });
  }

  async deleteDeployment(depId: string): Promise<boolean> {
    return withDomainLock('ws:catalog', async () => {
      const overlay = await this.loadCatalogOverlay();
      const before = overlay.deployments.length;
      overlay.deployments = overlay.deployments.filter((d) => d.id !== depId && d.slug !== depId);
      await this.saveCatalogOverlay(overlay);
      return overlay.deployments.length < before;
    });
  }

  // ==========================================================================
  // Requests & Async Execution Queue
  // ==========================================================================

  async listRequests(
    filters?: {
      status?: string;
      product?: string;
      search?: string;
      limit?: number;
    },
    options?: { includeInlinePreviews?: boolean },
  ): Promise<{ requests: WorkspaceRequestRecord[]; tasks: Array<Record<string, unknown>> }> {
    let list = await readJsonFile<WorkspaceRequestRecord[]>(this.requestsPath, []);
    if (filters?.status && filters.status !== 'all') {
      list = list.filter((r) => r.status === filters.status);
    }
    if (filters?.product && filters.product !== 'all') {
      list = list.filter((r) => r.product === filters.product);
    }
    if (filters?.search?.trim()) {
      const q = filters.search.trim().toLowerCase();
      list = list.filter(
        (r) =>
          r.id.toLowerCase().includes(q) ||
          r.model.toLowerCase().includes(q) ||
          (r.prompt ?? '').toLowerCase().includes(q),
      );
    }
    const limited = list.slice(0, filters?.limit ?? 50).map((item) => {
      const openUrl =
        item.openUrl ||
        (item.outputUrl?.startsWith('http://') || item.outputUrl?.startsWith('https://')
          ? item.outputUrl
          : item.outputPath);
      const storageLocation =
        item.storageLocation ||
        (openUrl?.includes('drive.google.com')
          ? 'google_drive'
          : item.outputPath
            ? 'local'
            : undefined);
      return {
        ...item,
        ...(openUrl ? { openUrl } : {}),
        ...(storageLocation ? { storageLocation } : {}),
      };
    });

    if (options?.includeInlinePreviews) {
      let budgetChars = 68_000;
      const enriched: WorkspaceRequestRecord[] = [];
      for (const item of limited) {
        const src = item.thumbPath || item.outputPath || item.outputUrl;
        if (src && budgetChars > 4_000) {
          const inlineUrl = await this.buildInlineThumbDataUrl(src);
          if (inlineUrl && inlineUrl.length <= budgetChars) {
            budgetChars -= inlineUrl.length;
            enriched.push({ ...item, outputUrl: inlineUrl });
            continue;
          }
        }
        enriched.push(item);
      }
      return { requests: enriched, tasks: [] };
    }

    return { requests: limited, tasks: [] };
  }

  async getRequest(id: string): Promise<WorkspaceRequestRecord | null> {
    const list = await readJsonFile<WorkspaceRequestRecord[]>(this.requestsPath, []);
    return list.find((r) => r.id === id) ?? null;
  }

  private async upsertRequest(record: WorkspaceRequestRecord): Promise<WorkspaceRequestRecord> {
    return withDomainLock('ws:requests', async () => {
      const list = await readJsonFile<WorkspaceRequestRecord[]>(this.requestsPath, []);
      const idx = list.findIndex((r) => r.id === record.id);
      if (idx >= 0) {
        list[idx] = record;
      } else {
        list.unshift(record);
      }
      await writeJsonAtomic(this.requestsPath, list.slice(0, 200), { mode: 0o600 });
      return record;
    });
  }

  async cancelRequest(id: string): Promise<WorkspaceRequestRecord | null> {
    this.cancelledIds.add(id);
    const existing = await this.getRequest(id);
    if (!existing) return null;
    if (existing.status === 'succeeded' || existing.status === 'failed') return existing;
    return this.upsertRequest({
      ...existing,
      status: 'cancelled',
      updatedAt: new Date().toISOString(),
    });
  }

  /**
   * Unified job dispatcher: synthesizes ComfyUI graph & routes to Colab Cloud,
   * Generic ComfyUI Local Backend, Studio API Adapter, or Dry-Run.
   */
  async submitJob(input: {
    product?: string;
    modelId?: string;
    templateId?: string;
    params?: Record<string, unknown>;
    loras?: LoraMountInput[];
    refPacks?: Array<RefPackSlotInput | string>;
    sceneFilename?: string;
    rawWorkflow?: Record<string, unknown>;
    policy?: string;
    backendId?: string;
    colabAccountId?: string;
    keepWarm?: boolean;
    wait?: boolean;
    timeoutMs?: number;
    outputPrefix?: string;
  }): Promise<{
    request: WorkspaceRequestRecord;
    workflowGraph: Record<string, Record<string, unknown>>;
  }> {
    const wfData = await this.getWorkflowsData();
    const customTpl = input.templateId
      ? wfData.templates.find((t) => t.id === input.templateId)
      : undefined;

    const synth = synthesizeWorkflowGraph({
      modelId: input.modelId,
      templateId: input.templateId,
      params: input.params,
      loras: input.loras,
      refPacks: input.refPacks,
      sceneFilename: input.sceneFilename,
      rawWorkflow: input.rawWorkflow ?? customTpl?.rawWorkflow,
      outputPrefix: input.outputPrefix,
    });

    const target = await backendRegistry.resolveTargetBackend({
      backendId: input.backendId,
      policy: input.policy,
      vramRequiredGb: synth.vramRequiredGb,
    });

    const reqId = `req-${crypto.randomBytes(5).toString('hex')}`;
    const nowIso = new Date().toISOString();
    const promptPreview = String(
      input.params?.prompt ?? input.params?.instruction ?? input.params?.text ?? synth.targetName,
    ).slice(0, 240);

    if (target.mode === 'dry_run') {
      const dryReq: WorkspaceRequestRecord = {
        id: reqId,
        product: input.product || 'model_api',
        model: synth.targetName,
        targetId: input.modelId || input.templateId || 'custom',
        status: 'succeeded',
        prompt: promptPreview,
        progress: 100,
        backendId: 'dry-run',
        backendLabel: 'Dry-Run Validator (0 GPU)',
        workflowDigest: synth.digest,
        seedUsed: synth.seedUsed,
        payload: input.params,
        result: {
          dryRun: true,
          workflowDigest: synth.digest,
          nodesCount: Object.keys(synth.workflow).length,
          seedUsed: synth.seedUsed,
        },
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      await this.upsertRequest(dryReq);
      return { request: dryReq, workflowGraph: synth.workflow };
    }

    const backendId = target.backend.id;
    const backendLabel = target.backend.name;
    const initialReq: WorkspaceRequestRecord = {
      id: reqId,
      product: input.product || 'model_api',
      model: synth.targetName,
      targetId: input.modelId || input.templateId || 'custom',
      status: 'running',
      prompt: promptPreview,
      progress: 10,
      backendId,
      backendLabel,
      workflowDigest: synth.digest,
      seedUsed: synth.seedUsed,
      payload: input.params,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    await this.upsertRequest(initialReq);

    const runAsync = async (): Promise<WorkspaceRequestRecord> => {
      try {
        if (this.cancelledIds.has(reqId)) {
          return (await this.getRequest(reqId)) ?? initialReq;
        }

        if (target.mode === 'studio_api') {
          const modelId = input.modelId || input.templateId || 'minimax-h3-image/t2i';
          const encId = modelId
            .split('/')
            .map((s) => encodeURIComponent(s))
            .join('/');
          const res = await callStudioAdapter(
            target.backend,
            'POST',
            `/api/personal/workspace/studio/models/${encId}/infer`,
            'workflow.simulate',
            { ...(input.params ?? {}), wait: true },
            input.timeoutMs ?? 120_000,
          );
          if (res.status >= 400) {
            throw new Error(`Studio API (${target.backend.name}) 返回 HTTP ${res.status}`);
          }
          const bodyRec = (res.body && typeof res.body === 'object' ? res.body : {}) as Record<string, unknown>;
          const outUrl =
            typeof bodyRec.outputUrl === 'string'
              ? bodyRec.outputUrl
              : typeof (bodyRec.request as Record<string, unknown> | undefined)?.outputUrl === 'string'
                ? String((bodyRec.request as Record<string, unknown>).outputUrl)
                : undefined;
          return this.upsertRequest({
            ...initialReq,
            status: 'succeeded',
            progress: 100,
            outputUrl: outUrl,
            result: bodyRec,
            updatedAt: new Date().toISOString(),
          });
        }

        // Resolve req-... / asset-... references & auto-upload local media files
        const runtimeWorkflow = JSON.parse(JSON.stringify(synth.workflow)) as Record<string, Record<string, unknown>>;
        for (const node of Object.values(runtimeWorkflow)) {
          const ct = String(node.class_type || '');
          const nInputs = (node.inputs as Record<string, unknown> | undefined) || {};
          if (ct === 'LoadVideo' && typeof nInputs.file === 'string' && nInputs.file.trim()) {
            nInputs.file = await this.resolveVideoSourceReference(nInputs.file.trim());
          }
          if (ct === 'RTXVideoSuperResolution') {
            const rtxOpts = (node._meta as Record<string, unknown> | undefined)?.rtx_vsr_options as
              | Record<string, unknown>
              | undefined;
            if (rtxOpts && typeof rtxOpts.source_video === 'string' && rtxOpts.source_video.trim()) {
              rtxOpts.source_video = await this.resolveVideoSourceReference(rtxOpts.source_video.trim());
            }
          }
          for (const key of ['image', 'audio', 'video', 'ref_audio', 'file']) {
            if (typeof nInputs[key] === 'string' && (nInputs[key] as string).trim()) {
              nInputs[key] = await this.resolveVideoSourceReference((nInputs[key] as string).trim());
            }
            const val = typeof nInputs[key] === 'string' ? (nInputs[key] as string) : '';
            const isLocalExisting = Boolean(val && path.isAbsolute(val) && fsSync.existsSync(val));
            const isColabDrivePath =
              target.mode === 'colab' &&
              ct !== 'LoadVideo' &&
              (val.startsWith('/content/') || val.startsWith('MyDrive/'));
            if (
              (ct === 'LoadImage' ||
                ct === 'LoadAudio' ||
                ct === 'VHS_LoadVideo' ||
                ct === 'LoadVideo' ||
                ct === 'VoxCPM2UltimateClone') &&
              (isLocalExisting || isColabDrivePath)
            ) {
              const uploaded = await backendRegistry.uploadInputImage(
                target,
                val,
                `ds_${reqId.slice(-6)}_${path.posix.basename(val.replace(/\\/g, '/'))}`,
                input.colabAccountId,
              );
              nInputs[key] = uploaded;
              if (ct === 'LoadVideo') {
                for (const other of Object.values(runtimeWorkflow)) {
                  const rtxOpts = (other._meta as Record<string, unknown> | undefined)?.rtx_vsr_options as
                    | Record<string, unknown>
                    | undefined;
                  if (rtxOpts) rtxOpts.source_video = uploaded;
                }
              }
            }
          }
        }

        const execRes = await backendRegistry.executeComfyGraph(target, runtimeWorkflow, {
          colabAccountId: input.colabAccountId,
          keepWarm: input.keepWarm,
          timeoutMs: input.timeoutMs,
          onProgress: (pct, stage) => {
            if (!this.cancelledIds.has(reqId)) {
              void this.upsertRequest({
                ...initialReq,
                status: 'running',
                progress: pct,
                prompt: `${promptPreview} [${stage}]`,
                updatedAt: new Date().toISOString(),
              });
            }
          },
        });

        if (this.cancelledIds.has(reqId)) {
          return (await this.getRequest(reqId))!;
        }

        if (execRes.status === 'failed') {
          return this.upsertRequest({
            ...initialReq,
            status: 'failed',
            progress: 100,
            error: execRes.error || '执行失败',
            updatedAt: new Date().toISOString(),
          });
        }

        // Auto-register primary generated artifact in My Assets (Cloud Drive link + local thumb, or Local file)
        if (execRes.primaryOutputPath || execRes.primaryOpenUrl || execRes.primaryViewUrl) {
          await this.uploadAsset({
            name: execRes.artifacts[0]?.filename || `${reqId}.${synth.modality === 'image' ? 'png' : 'mp4'}`,
            kind: synth.modality,
            storageLocation: execRes.primaryStorageLocation,
            openUrl: execRes.primaryOpenUrl,
            driveFileId: execRes.primaryDriveFileId,
            drivePath: execRes.primaryDrivePath,
            accountEmail: execRes.primaryAccountEmail,
            thumbPath: execRes.primaryThumbPath,
            sizeBytes: execRes.primarySizeBytes,
            path: execRes.primaryOutputPath,
            url: execRes.primaryOpenUrl || execRes.primaryViewUrl,
            tags: [
              synth.targetName,
              execRes.primaryStorageLocation === 'google_drive' ? 'google-drive' : backendId,
            ],
          }).catch(() => {});
        }

        return this.upsertRequest({
          ...initialReq,
          status: 'succeeded',
          progress: 100,
          modality: synth.modality,
          storageLocation: execRes.primaryStorageLocation,
          openUrl: execRes.primaryOpenUrl || execRes.primaryOutputPath || execRes.primaryViewUrl,
          driveFileId: execRes.primaryDriveFileId,
          drivePath: execRes.primaryDrivePath,
          accountEmail: execRes.primaryAccountEmail,
          thumbPath: execRes.primaryThumbPath,
          outputPath: execRes.primaryOutputPath,
          outputUrl: execRes.primaryThumbPath || execRes.primaryOutputPath || execRes.primaryViewUrl,
          result: {
            promptId: execRes.promptId,
            backendId: execRes.backendId,
            backendName: execRes.backendName,
            storageLocation: execRes.primaryStorageLocation,
            openUrl: execRes.primaryOpenUrl,
            driveFileId: execRes.primaryDriveFileId,
            drivePath: execRes.primaryDrivePath,
            artifacts: execRes.artifacts,
            ...(execRes.rawOutputs ? { rawOutputs: execRes.rawOutputs } : {}),
          },
          updatedAt: new Date().toISOString(),
        });
      } catch (err) {
        const errMsg = scrubSecrets(err instanceof Error ? err.message : String(err));
        return this.upsertRequest({
          ...initialReq,
          status: this.cancelledIds.has(reqId) ? 'cancelled' : 'failed',
          error: errMsg,
          updatedAt: new Date().toISOString(),
        });
      }
    };

    if (input.wait) {
      const finalReq = await runAsync();
      return { request: finalReq, workflowGraph: synth.workflow };
    }

    void runAsync();
    return { request: initialReq, workflowGraph: synth.workflow };
  }

  // ==========================================================================
  // Assets, LoRAs & RefPacks
  // ==========================================================================

  async listAssetsData(
    filters?: { kind?: string; search?: string },
    options?: { includeInlinePreviews?: boolean },
  ): Promise<{
    assets: WorkspaceAssetRecord[];
    refpacks: WorkspaceRefPackRecord[];
    loras: WorkspaceLoraRecord[];
    storage: { totalGb: number; usedGb: number; cacheGb: number; itemsCount: number };
  }> {
    let assets = await readJsonFile<WorkspaceAssetRecord[]>(this.assetsPath, []);
    const refpacks = await readJsonFile<WorkspaceRefPackRecord[]>(this.refpacksPath, []);
    const savedLoras = await readJsonFile<WorkspaceLoraRecord[] | null>(this.lorasPath, null);
    const loras = savedLoras ?? DEFAULT_BUILT_IN_LORAS;

    if (filters?.kind && filters.kind !== 'all') {
      assets = assets.filter((a) => a.kind === filters.kind);
    }
    if (filters?.search?.trim()) {
      const q = filters.search.trim().toLowerCase();
      assets = assets.filter((a) => a.name.toLowerCase().includes(q));
    }

    assets = assets.map((a) => {
      const openUrl =
        a.openUrl ||
        (a.url?.startsWith('http://') || a.url?.startsWith('https://') ? a.url : a.path);
      const storageLocation =
        a.storageLocation ||
        (openUrl?.includes('drive.google.com') ? 'google_drive' : a.path ? 'local' : undefined);
      return {
        ...a,
        ...(openUrl ? { openUrl } : {}),
        ...(storageLocation ? { storageLocation } : {}),
      };
    });

    let enrichedRefpacks = refpacks.map((rp) => {
      const openUrl =
        rp.openUrl ||
        (rp.previewUrl?.startsWith('http://') || rp.previewUrl?.startsWith('https://') ? rp.previewUrl : undefined);
      return openUrl ? { ...rp, openUrl } : rp;
    });

    const totalBytes = assets
      .filter((a) => a.storageLocation !== 'google_drive')
      .reduce((s, a) => s + (a.sizeBytes ?? 0), 0);
    const usedGb = Number((totalBytes / 1024 ** 3).toFixed(2));

    if (options?.includeInlinePreviews) {
      let budgetChars = 68_000;
      const enriched: WorkspaceAssetRecord[] = [];
      for (const a of assets) {
        const src = a.thumbPath || a.path || a.url;
        if (src && budgetChars > 4_000) {
          const inlineUrl = await this.buildInlineThumbDataUrl(src);
          if (inlineUrl && inlineUrl.length <= budgetChars) {
            budgetChars -= inlineUrl.length;
            enriched.push({ ...a, url: inlineUrl });
            continue;
          }
        }
        enriched.push(a);
      }
      assets = enriched;

      const nextRps: WorkspaceRefPackRecord[] = [];
      for (const rp of enrichedRefpacks) {
        const src = rp.thumbPath || rp.previewUrl;
        if (src && budgetChars > 4_000) {
          const inlineUrl = await this.buildInlineThumbDataUrl(src);
          if (inlineUrl && inlineUrl.length <= budgetChars) {
            budgetChars -= inlineUrl.length;
            nextRps.push({ ...rp, previewUrl: inlineUrl });
            continue;
          }
        }
        nextRps.push(rp);
      }
      enrichedRefpacks = nextRps;
    }

    return {
      assets,
      refpacks: enrichedRefpacks,
      loras,
      storage: {
        totalGb: 100,
        usedGb,
        cacheGb: 0,
        itemsCount: assets.length + refpacks.length,
      },
    };
  }

  async uploadAsset(input: {
    name?: string;
    kind?: string;
    storageLocation?: 'google_drive' | 'local';
    openUrl?: string;
    driveFileId?: string;
    drivePath?: string;
    accountEmail?: string;
    thumbPath?: string;
    sizeBytes?: number;
    url?: string;
    path?: string;
    base64?: string;
    mimeType?: string;
    tags?: string[];
    width?: number;
    height?: number;
    durationSec?: number;
  }): Promise<WorkspaceAssetRecord> {
    return withDomainLock('ws:assets', async () => {
      const assets = await readJsonFile<WorkspaceAssetRecord[]>(this.assetsPath, []);
      const id = `asset-${crypto.randomBytes(4).toString('hex')}`;
      const name = input.name?.trim() || `${id}.png`;
      let storedPath = input.path;
      let sizeBytes: number | undefined = input.sizeBytes;

      if (input.base64) {
        const mediaDir = await ensurePrivateDir(path.join(this.wsDir, 'media'), 0o700);
        const buf = Buffer.from(input.base64, 'base64');
        storedPath = path.join(mediaDir, `${id}_${path.basename(name)}`);
        await fs.writeFile(storedPath, buf);
        sizeBytes = buf.byteLength;
      } else if (!sizeBytes && storedPath && fsSync.existsSync(storedPath)) {
        const st = await fs.stat(storedPath).catch(() => null);
        sizeBytes = st?.size;
      }

      const normKind: WorkspaceAssetRecord['kind'] =
        input.kind === 'video' || input.kind === 'audio' || input.kind === 'ref' || input.kind === 'image'
          ? input.kind
          : input.kind?.includes('ref')
            ? 'ref'
            : 'image';

      const resolvedOpenUrl =
        input.openUrl ||
        (input.url?.startsWith('http://') || input.url?.startsWith('https://') ? input.url : storedPath);
      const resolvedStorage: 'google_drive' | 'local' | undefined =
        input.storageLocation ||
        (resolvedOpenUrl?.includes('drive.google.com')
          ? 'google_drive'
          : storedPath
            ? 'local'
            : undefined);

      const record: WorkspaceAssetRecord = {
        id,
        name,
        kind: normKind,
        mimeType: input.mimeType,
        sizeBytes,
        ...(resolvedStorage ? { storageLocation: resolvedStorage } : {}),
        ...(resolvedOpenUrl ? { openUrl: resolvedOpenUrl } : {}),
        ...(input.driveFileId ? { driveFileId: input.driveFileId } : {}),
        ...(input.drivePath ? { drivePath: input.drivePath } : {}),
        ...(input.accountEmail ? { accountEmail: input.accountEmail } : {}),
        ...(input.thumbPath ? { thumbPath: input.thumbPath } : {}),
        url: input.url || storedPath,
        path: storedPath,
        tags: input.tags ?? [],
        width: input.width,
        height: input.height,
        durationSec: input.durationSec,
        createdAt: new Date().toISOString(),
      };
      assets.unshift(record);
      await writeJsonAtomic(this.assetsPath, assets, { mode: 0o600 });
      return record;
    });
  }

  async updateAsset(
    id: string,
    patch: { name?: string; tags?: string[]; kind?: WorkspaceAssetRecord['kind'] },
  ): Promise<WorkspaceAssetRecord> {
    return withDomainLock('ws:assets', async () => {
      const assets = await readJsonFile<WorkspaceAssetRecord[]>(this.assetsPath, []);
      const idx = assets.findIndex((a) => a.id === id);
      if (idx < 0) throw new Error(`未找到素材: ${id}`);
      assets[idx] = {
        ...assets[idx],
        ...(patch.name?.trim() ? { name: patch.name.trim() } : {}),
        ...(Array.isArray(patch.tags) ? { tags: patch.tags } : {}),
        ...(patch.kind ? { kind: patch.kind } : {}),
      };
      await writeJsonAtomic(this.assetsPath, assets, { mode: 0o600 });
      return assets[idx];
    });
  }

  async deleteAsset(id: string): Promise<void> {
    await withDomainLock('ws:assets', async () => {
      const assets = await readJsonFile<WorkspaceAssetRecord[]>(this.assetsPath, []);
      await writeJsonAtomic(
        this.assetsPath,
        assets.filter((a) => a.id !== id),
        { mode: 0o600 },
      );
    });
  }

  async scanOrUpdateLoras(input?: { scanDir?: string; addLora?: Partial<WorkspaceLoraRecord> }): Promise<WorkspaceLoraRecord[]> {
    return withDomainLock('ws:loras', async () => {
      const current = (await readJsonFile<WorkspaceLoraRecord[] | null>(this.lorasPath, null)) ?? [
        ...DEFAULT_BUILT_IN_LORAS,
      ];
      const byFilename = new Map(current.map((l) => [l.filename, l]));

      if (input?.addLora?.filename) {
        const fn = input.addLora.filename.trim();
        byFilename.set(fn, {
          id: input.addLora.id || sanitizeSlugId(fn, 'lora'),
          name: input.addLora.name || fn,
          filename: fn,
          baseModel: input.addLora.baseModel || 'MiniMax-H3',
          sizeMb: input.addLora.sizeMb,
          triggerWords: input.addLora.triggerWords ?? [],
          status: 'ready',
          path: input.addLora.path,
        });
      }

      if (input?.scanDir && fsSync.existsSync(input.scanDir)) {
        const files = await fs.readdir(input.scanDir).catch(() => []);
        for (const f of files) {
          if (!f.endsWith('.safetensors')) continue;
          const full = path.join(input.scanDir, f);
          const st = await fs.stat(full).catch(() => null);
          byFilename.set(f, {
            id: sanitizeSlugId(f.replace(/\.safetensors$/i, ''), 'lora'),
            name: f.replace(/\.safetensors$/i, ''),
            filename: f,
            baseModel: 'Scanned Local',
            sizeMb: st ? Math.round(st.size / (1024 * 1024)) : undefined,
            status: 'ready',
            path: full,
          });
        }
      }

      const list = Array.from(byFilename.values());
      await writeJsonAtomic(this.lorasPath, list, { mode: 0o600 });
      return list;
    });
  }

  async manageRefPacks(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const action = String(body.action || 'list');
    if (action === 'list') {
      const refpacks = await readJsonFile<WorkspaceRefPackRecord[]>(this.refpacksPath, []);
      return { ok: true, refpacks };
    }

    if (action === 'inspect') {
      const refpacks = await readJsonFile<WorkspaceRefPackRecord[]>(this.refpacksPath, []);
      const slots = normalizeRefPackSlots(body.slots as Array<RefPackSlotInput | string> | undefined);
      const sceneFn = typeof body.sceneFilename === 'string' ? body.sceneFilename : undefined;
      const scene = sceneFn ? refpacks.find((r) => r.filename === sceneFn || r.id === sceneFn) : undefined;
      const effectiveSlots = scene?.slots?.length ? [...scene.slots, ...slots] : slots;
      const missing = effectiveSlots
        .filter((s) => !refpacks.some((r) => r.filename === s.filename || r.id === s.filename))
        .map((s) => s.filename);
      const audioCount = effectiveSlots.filter((s) => s.role === 'audio').length;
      const warnings: string[] = [];
      if (audioCount > 1) {
        warnings.push(
          `检测到 ${audioCount} 条 audio 声纹同镜混绑；建议单镜仅绑定当前唯一开口角色的 1 份 audio 声纹以防串音。`,
        );
      }
      return {
        ok: true,
        valid: missing.length === 0,
        slotsCount: effectiveSlots.length,
        audioSlotsCount: audioCount,
        missingFilenames: missing,
        warnings,
      };
    }

    if (action === 'encode' || action === 'create' || action === 'save_scene') {
      const isScene = action === 'save_scene';
      const rawName = String(body.filename || body.name || body.character || (isScene ? 'scene' : 'char_ref'));
      const cleanBase = rawName.replace(/\.(references\.)?safetensors$/i, '');
      const filename = isScene ? `${cleanBase}.references.safetensors` : `${cleanBase}.safetensors`;
      const sourcePath = typeof body.sourcePath === 'string' ? body.sourcePath.trim() : '';
      let gpuEncodeResult: Record<string, unknown> | undefined;

      let rpStorageLocation: 'google_drive' | 'local' | undefined;
      let rpOpenUrl: string | undefined;
      let rpDriveFileId: string | undefined;
      let rpAccountEmail: string | undefined;

      // Optional live GPU `.safetensors` RefPack encoding on active ComfyUI (image / audio / video motion)
      const colabAccountId = typeof body.colabAccountId === 'string' ? body.colabAccountId : undefined;
      const rawCandidates: string[] = Array.isArray(body.sourcePaths)
        ? body.sourcePaths.map(String)
        : sourcePath
          ? [sourcePath]
          : [];
      const sourcePaths: string[] = [];
      for (const cand of rawCandidates) {
        if (!cand.trim()) continue;
        const resolved = await this.resolveVideoSourceReference(cand.trim());
        if (
          resolved.startsWith('/content/') ||
          resolved.startsWith('MyDrive/') ||
          fsSync.existsSync(resolved)
        ) {
          sourcePaths.push(resolved);
        }
      }

      if (!isScene && body.encodeOnGpu === true && sourcePaths.length > 0) {
        const target = await backendRegistry.resolveTargetBackend({
          backendId: typeof body.backendId === 'string' ? body.backendId : undefined,
          policy: typeof body.computePolicy === 'string' ? body.computePolicy : undefined,
          vramRequiredGb: 16,
        });
        if (target.mode === 'colab' || target.mode === 'comfyui') {
          const roleStr = String(body.role || '').toLowerCase();
          const firstExt = path.extname(sourcePaths[0]).toLowerCase();
          const inferredKind: 'image' | 'audio' | 'video' =
            body.kind === 'audio' ||
            body.mediaKind === 'audio' ||
            roleStr === 'audio' ||
            ['.wav', '.mp3', '.flac', '.m4a', '.ogg'].includes(firstExt)
              ? 'audio'
              : body.kind === 'video' ||
                  body.mediaKind === 'video' ||
                  roleStr === 'motion' ||
                  roleStr === 'video' ||
                  ['.mp4', '.mov', '.webm', '.mkv'].includes(firstExt)
                ? 'video'
                : 'image';

          const displayName = String(body.name || cleanBase);
          const refMp = Number(body.referenceMegapixels ?? 1.0);
          const encodeGraph: Record<string, Record<string, unknown>> = {};

          if (inferredKind === 'audio') {
            const uploadedAudio = await backendRegistry.uploadInputImage(
              target,
              sourcePaths[0],
              `refpack_aud_${cleanBase}${firstExt || '.wav'}`,
              colabAccountId,
            );
            encodeGraph['audio_vae'] = {
              class_type: 'VAELoader',
              inputs: { vae_name: 'minimax_h3_audio_vae_fp32.safetensors' },
            };
            encodeGraph['load_audio'] = {
              class_type: 'LoadAudio',
              inputs: { audio: uploadedAudio },
            };
            encodeGraph['encode'] = {
              class_type: 'BExplainsH3EncodeAudio',
              inputs: {
                audio_vae: ['audio_vae', 0],
                audio: ['load_audio', 0],
                name: displayName,
              },
            };
          } else if (inferredKind === 'video') {
            const uploadedVideo = await backendRegistry.uploadInputImage(
              target,
              sourcePaths[0],
              `refpack_vid_${cleanBase}${firstExt || '.mp4'}`,
              colabAccountId,
            );
            encodeGraph['vae'] = {
              class_type: 'VAELoader',
              inputs: { vae_name: 'minimax_h3_video_vae_fp16.safetensors' },
            };
            encodeGraph['load_video'] = {
              class_type: 'LoadVideo',
              inputs: { file: uploadedVideo },
            };
            encodeGraph['vid_comp'] = {
              class_type: 'GetVideoComponents',
              inputs: { video: ['load_video', 0] },
            };
            encodeGraph['encode'] = {
              class_type: 'BExplainsH3EncodeVideo',
              inputs: {
                vae: ['vae', 0],
                frames: ['vid_comp', 0],
                fps: Number(body.fps ?? 24),
                name: displayName,
                reference_megapixels: refMp,
                frame_policy: body.framePolicy === 'trim tail' ? 'trim tail' : 'pad final frame',
              },
            };
          } else {
            encodeGraph['vae'] = {
              class_type: 'VAELoader',
              inputs: { vae_name: 'minimax_h3_video_vae_fp16.safetensors' },
            };
            const uploadedImgs: string[] = [];
            for (let i = 0; i < sourcePaths.length; i += 1) {
              const ext = path.extname(sourcePaths[i]) || '.png';
              uploadedImgs.push(
                await backendRegistry.uploadInputImage(
                  target,
                  sourcePaths[i],
                  `refpack_img_${cleanBase}_${i}${ext}`,
                  colabAccountId,
                ),
              );
            }
            uploadedImgs.forEach((imgName, idx) => {
              encodeGraph[`img_${idx}`] = { class_type: 'LoadImage', inputs: { image: imgName } };
            });
            let batchOut: [string, number] = ['img_0', 0];
            for (let idx = 1; idx < uploadedImgs.length; idx += 1) {
              const bId = `batch_${idx}`;
              encodeGraph[bId] = {
                class_type: 'ImageBatch',
                inputs: { image1: batchOut, image2: [`img_${idx}`, 0] },
              };
              batchOut = [bId, 0];
            }
            encodeGraph['encode'] = {
              class_type: 'BExplainsH3EncodeImages',
              inputs: {
                vae: ['vae', 0],
                images: batchOut,
                name: displayName,
                reference_megapixels: refMp,
              },
            };
          }

          encodeGraph['save'] = {
            class_type: 'BExplainsSaveRefPack',
            inputs: {
              refpack: ['encode', 0],
              filename,
              overwrite: true,
            },
          };
          const execRes = await backendRegistry.executeComfyGraph(target, encodeGraph, {
            colabAccountId,
            timeoutMs: 240_000,
          });
          if (execRes.status === 'failed') {
            throw new Error(execRes.error || `GPU 编码 RefPack (${filename}) 失败`);
          }
          if (target.mode === 'colab') {
            const lookedUp = await colabEngine.lookupDriveFileByName(undefined, filename).catch(() => ({}));
            rpStorageLocation = 'google_drive';
            rpDriveFileId = 'id' in lookedUp ? lookedUp.id : undefined;
            rpAccountEmail = 'email' in lookedUp ? lookedUp.email : undefined;
            rpOpenUrl = colabEngine.buildDriveOpenUrl(rpDriveFileId, filename, rpAccountEmail);
          } else {
            rpStorageLocation = 'local';
          }
          gpuEncodeResult = {
            encodedOnBackend: execRes.backendId,
            backendName: execRes.backendName,
            promptId: execRes.promptId,
            ...(rpOpenUrl ? { openUrl: rpOpenUrl } : {}),
            ...(rpDriveFileId ? { driveFileId: rpDriveFileId } : {}),
          };
        }
      }

      return withDomainLock('ws:refpacks', async () => {
        const refpacks = await readJsonFile<WorkspaceRefPackRecord[]>(this.refpacksPath, []);
        const role = String(body.role || (isScene ? 'scene' : 'character'));
        const slots = isScene
          ? normalizeRefPackSlots(body.slots as Array<RefPackSlotInput | string> | undefined)
          : undefined;
        const sourceAssets = Array.isArray(body.assetIds)
          ? body.assetIds.map(String)
          : sourcePath
            ? [sourcePath]
            : [];

        const record: WorkspaceRefPackRecord = {
          id: filename,
          filename,
          name: String(body.name || cleanBase),
          role,
          character: String(body.character || body.target || cleanBase),
          state: String(body.state || 'default'),
          status: 'ready',
          imageCount: isScene ? (slots?.length ?? 0) : Math.max(1, sourceAssets.length),
          sourceAssets,
          ...(slots ? { slots, isSceneBundle: true } : {}),
          ...(rpStorageLocation ? { storageLocation: rpStorageLocation } : {}),
          ...(rpOpenUrl ? { openUrl: rpOpenUrl } : {}),
          ...(rpDriveFileId ? { driveFileId: rpDriveFileId } : {}),
          ...(rpAccountEmail ? { accountEmail: rpAccountEmail } : {}),
          previewUrl:
            typeof body.previewUrl === 'string'
              ? body.previewUrl
              : sourcePath || undefined,
          anchorPrompt: typeof body.anchorPrompt === 'string' ? body.anchorPrompt : undefined,
          updatedAt: new Date().toISOString(),
        };

        const next = [record, ...refpacks.filter((r) => r.id !== record.id)];
        await writeJsonAtomic(this.refpacksPath, next, { mode: 0o600 });
        return {
          ok: true,
          refpack: record,
          refpacks: next,
          ...(gpuEncodeResult ? { gpuEncode: gpuEncodeResult } : {}),
        };
      });
    }

    if (action === 'mark_ready' || action === 'profile' || action === 'review') {
      return withDomainLock('ws:refpacks', async () => {
        const refpacks = await readJsonFile<WorkspaceRefPackRecord[]>(this.refpacksPath, []);
        const targetId = String(body.refpackId || body.id || body.filename || '');
        const next = refpacks.map((r) =>
          r.id === targetId || r.filename === targetId
            ? {
                ...r,
                status: 'ready' as const,
                ...(typeof body.anchorPrompt === 'string' ? { anchorPrompt: body.anchorPrompt } : {}),
                updatedAt: new Date().toISOString(),
              }
            : r,
        );
        await writeJsonAtomic(this.refpacksPath, next, { mode: 0o600 });
        return { ok: true, refpacks: next };
      });
    }

    if (action === 'delete' || action === 'delete_pack' || action === 'delete_scene') {
      return withDomainLock('ws:refpacks', async () => {
        const refpacks = await readJsonFile<WorkspaceRefPackRecord[]>(this.refpacksPath, []);
        const targetId = String(body.refpackId || body.id || body.filename || '');
        const next = refpacks.filter((r) => r.id !== targetId && r.filename !== targetId);
        await writeJsonAtomic(this.refpacksPath, next, { mode: 0o600 });
        return { ok: true, refpacks: next };
      });
    }

    if (action === 'generate') {
      const mode = body.mode === 'video' ? 'video' : 'image';
      const modelId = mode === 'image' ? 'minimax-h3-refpacks/image' : 'minimax-h3-refpacks/video';
      const { request } = await this.submitJob({
        product: 'refpacks',
        modelId,
        params: body,
        refPacks: body.slots as Array<RefPackSlotInput | string> | undefined,
        sceneFilename: typeof body.sceneFilename === 'string' ? body.sceneFilename : undefined,
        policy: typeof body.computePolicy === 'string' ? body.computePolicy : undefined,
        wait: Boolean(body.wait),
      });
      return { ok: true, request };
    }

    throw new Error(`未知 RefPack 操作: ${action}`);
  }

  async cleanupCache(): Promise<{ freedBytes: number }> {
    const outDir = path.join(this.wsDir, 'tmp');
    await fs.rm(outDir, { recursive: true, force: true }).catch(() => {});
    return { freedBytes: 0 };
  }

  // ==========================================================================
  // OBVPM / Multi-Shot Film / Vlog Timeline & Supervision Engine
  // ==========================================================================

  private async ensureProjectsLoaded(): Promise<WorkspaceProjectRecord[]> {
    const existing = await readJsonFile<WorkspaceProjectRecord[] | null>(this.projectsPath, null);
    if (existing && existing.length > 0) return existing;

    const nowIso = new Date().toISOString();
    const starter: WorkspaceProjectRecord = {
      id: 'obvpm_main',
      title: 'OBVPM 主时间轴项目',
      mode: 'obvpm',
      activeBranch: 'main',
      branches: { main: [] },
      supervision: [],
      aspectRatio: '16:9',
      status: 'active',
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    await writeJsonAtomic(this.projectsPath, [starter], { mode: 0o600 });
    return [starter];
  }

  async getTimelineData(
    projectId?: string,
    branch?: string,
    options?: { includeInlinePreviews?: boolean },
  ): Promise<{
    projects: Array<{ id: string; title: string; mode: 'obvpm' | 'film' | 'vlog'; status: string }>;
    activeProjectId: string;
    activeBranch: string;
    shots: WorkspaceShotRecord[];
    supervision: WorkspaceSupervisionNote[];
  }> {
    const projects = await this.ensureProjectsLoaded();
    const active = (projectId ? projects.find((p) => p.id === projectId) : undefined) ?? projects[0];
    const br = branch && active.branches[branch] ? branch : active.activeBranch;
    let shots = (active.branches[br] ?? []).map((s) => {
      const openUrl =
        s.openUrl ||
        (s.clipUrl?.startsWith('http://') || s.clipUrl?.startsWith('https://')
          ? s.clipUrl
          : s.clipPath && path.isAbsolute(s.clipPath)
            ? s.clipPath
            : undefined);
      const storageLocation =
        s.storageLocation ||
        (openUrl?.includes('drive.google.com')
          ? 'google_drive'
          : s.clipPath && path.isAbsolute(s.clipPath)
            ? 'local'
            : undefined);
      return {
        ...s,
        ...(openUrl ? { openUrl } : {}),
        ...(storageLocation ? { storageLocation } : {}),
      };
    });

    if (options?.includeInlinePreviews && shots.length > 0) {
      let budgetChars = 68_000;
      const enriched: WorkspaceShotRecord[] = [];
      for (const s of shots) {
        const src = s.thumbPath || s.previewUrl || s.clipPath;
        if (src && budgetChars > 4_000) {
          const inlineUrl = await this.buildInlineThumbDataUrl(src);
          if (inlineUrl && inlineUrl.length <= budgetChars) {
            budgetChars -= inlineUrl.length;
            enriched.push({ ...s, previewUrl: inlineUrl });
            continue;
          }
        }
        enriched.push(s);
      }
      shots = enriched;
    }

    return {
      projects: projects.map((p) => ({ id: p.id, title: p.title, mode: p.mode, status: p.status })),
      activeProjectId: active.id,
      activeBranch: br,
      shots,
      supervision: active.supervision,
    };
  }

  async inspectObvpmProject(projectId?: string, branch?: string): Promise<Record<string, unknown>> {
    const data = await this.getTimelineData(projectId, branch);
    const nonMctxClips = data.shots.filter((s) => !s.hasMctx).map((s) => s.id);
    return {
      ok: true,
      projectId: data.activeProjectId,
      branch: data.activeBranch,
      shotsCount: data.shots.length,
      nonMctxClips,
      canUpscale: data.shots.length > 0 && nonMctxClips.length === 0,
      totalDurationSec: Number(data.shots.reduce((acc, s) => acc + s.durationSec, 0).toFixed(2)),
    };
  }

  async createOrDeleteObvpmProject(input: {
    action: 'create' | 'delete';
    projectId: string;
    title?: string;
    mode?: 'obvpm' | 'film' | 'vlog';
  }): Promise<Record<string, unknown>> {
    return withDomainLock('ws:projects', async () => {
      const projects = await this.ensureProjectsLoaded();
      if (input.action === 'delete') {
        const filtered = projects.filter((p) => p.id !== input.projectId);
        await writeJsonAtomic(this.projectsPath, filtered, { mode: 0o600 });
        return { ok: true, projects: filtered.map((p) => p.id) };
      }
      const id = sanitizeSlugId(input.projectId, 'proj');
      const nowIso = new Date().toISOString();
      if (!projects.some((p) => p.id === id)) {
        projects.unshift({
          id,
          title: input.title?.trim() || id,
          mode: input.mode || 'obvpm',
          activeBranch: 'main',
          branches: { main: [] },
          supervision: [],
          aspectRatio: '16:9',
          status: 'active',
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        await writeJsonAtomic(this.projectsPath, projects, { mode: 0o600 });
      }
      return { ok: true, projectId: id };
    });
  }

  async generateFilmClip(input: {
    projectId?: string;
    branch?: string;
    shotId?: string;
    mode?: 'new' | 'extend' | 'prepend' | 'bridge' | 'loop';
    prompt: string;
    negativePrompt?: string;
    dialogue?: string;
    durationSec?: number;
    fromClipIndex?: number;
    toClipIndex?: number;
    firstFrame?: string;
    lastFrame?: string;
    preset?: string;
    steps?: number;
    seed?: number;
    pinWindow?: string;
    width?: number;
    height?: number;
    refPacks?: Array<RefPackSlotInput | string>;
    sceneFilename?: string;
    loras?: LoraMountInput[];
    policy?: string;
    backendId?: string;
    colabAccountId?: string;
    keepWarm?: boolean;
    autoAppend?: boolean;
    wait?: boolean;
  }): Promise<Record<string, unknown>> {
    const relation = input.mode || 'new';
    // Enforce OBVPM control guard: extend/prepend/bridge must NOT carry firstFrame (prevents idx=0 dual-RoPE collision)
    const cleanFirstFrame =
      relation === 'extend' || relation === 'prepend' || relation === 'bridge'
        ? undefined
        : input.firstFrame;

    const durationSec = Number(input.durationSec ?? 5.875);
    const frames = snapFramesToH3Grid(durationSec, 24);
    const snappedSec = Number((frames / 24).toFixed(2));

    const projects = await this.ensureProjectsLoaded();
    const proj = (input.projectId ? projects.find((p) => p.id === input.projectId) : undefined) ?? projects[0];
    const activeBr = input.branch && proj.branches[input.branch] ? input.branch : proj.activeBranch;
    const existingShots = proj.branches[activeBr] ?? [];
    const sequenceStr = existingShots
      .map((s) => s.comfyRelPath || `${proj.id}/${s.title}`)
      .filter(Boolean)
      .join('\n');

    let pinState = '';
    const pinWin = String((input as Record<string, unknown>).pinWindow || '22');
    if (relation === 'extend' && existingShots.length > 0) {
      const srcIdx =
        typeof input.fromClipIndex === 'number' && existingShots[input.fromClipIndex]
          ? input.fromClipIndex
          : existingShots.length - 1;
      const srcClip = existingShots[srcIdx].comfyRelPath || `${proj.id}/${existingShots[srcIdx].title}`;
      pinState = JSON.stringify({ role: 'extend', source: srcClip, mode: 'both', window: pinWin });
    } else if (relation === 'prepend' && existingShots.length > 0) {
      const dstIdx =
        typeof input.toClipIndex === 'number' && existingShots[input.toClipIndex]
          ? input.toClipIndex
          : 0;
      const dstClip = existingShots[dstIdx].comfyRelPath || `${proj.id}/${existingShots[dstIdx].title}`;
      pinState = JSON.stringify({ role: 'prepend', source: dstClip, mode: 'both', window: pinWin });
    } else if (relation === 'bridge' && existingShots.length >= 2) {
      const fromIdx =
        typeof input.fromClipIndex === 'number' && existingShots[input.fromClipIndex]
          ? input.fromClipIndex
          : 0;
      const toIdx =
        typeof input.toClipIndex === 'number' && existingShots[input.toClipIndex]
          ? input.toClipIndex
          : existingShots.length - 1;
      const src1 = existingShots[fromIdx].comfyRelPath || `${proj.id}/${existingShots[fromIdx].title}`;
      const src2 = existingShots[toIdx].comfyRelPath || `${proj.id}/${existingShots[toIdx].title}`;
      pinState = JSON.stringify({ role: 'bridge', source: src1, source2: src2, window: '39' });
    }

    const { request } = await this.submitJob({
      product: 'obvpm_shot',
      modelId: 'minimax-h3-obvpm/generate',
      params: {
        project: proj.id,
        mode: relation,
        sequence: sequenceStr,
        pinState,
        prompt: input.prompt,
        negativePrompt: input.negativePrompt,
        durationSeconds: snappedSec,
        fromClipIndex: input.fromClipIndex,
        toClipIndex: input.toClipIndex,
        firstFrame: cleanFirstFrame,
        lastFrame: input.lastFrame,
        preset: input.preset || 'sweetsmile_v2_9step_hq',
        ...(input.steps ? { steps: input.steps } : {}),
        ...(typeof input.seed === 'number' ? { seed: input.seed } : {}),
        ...(input.width ? { width: input.width } : {}),
        ...(input.height ? { height: input.height } : {}),
      },
      refPacks: input.refPacks,
      sceneFilename: input.sceneFilename,
      loras: input.loras,
      policy: input.policy || 'colab_live',
      backendId: input.backendId,
      colabAccountId: input.colabAccountId,
      keepWarm: input.keepWarm !== false,
      wait: input.wait,
      outputPrefix: `${proj.id}/clip`,
    });

    // Extract actual saved ComfyUI output-relative clip path & measured seam continuity from H3ResultPreview
    let actualComfyRel: string | undefined;
    let measuredSeam: Record<string, unknown> | undefined;
    const rawOutputs = (request.result?.rawOutputs as Record<string, Record<string, unknown>> | undefined) || {};
    for (const nodeOut of Object.values(rawOutputs)) {
      const h3Res = nodeOut?.h3_result;
      if (Array.isArray(h3Res) && h3Res[0] && typeof h3Res[0] === 'object') {
        const rec = h3Res[0] as Record<string, unknown>;
        if (typeof rec.clip === 'string' && rec.clip.trim()) {
          actualComfyRel = rec.clip.trim().replace(/^\/+/, '');
        }
        if (rec.seam && typeof rec.seam === 'object') {
          measuredSeam = rec.seam as Record<string, unknown>;
        }
      }
    }

    if (input.autoAppend !== false && request.status !== 'failed') {
      await withDomainLock('ws:projects', async () => {
        const all = await this.ensureProjectsLoaded();
        const target = all.find((p) => p.id === proj.id) ?? all[0];
        const br = input.branch && target.branches[input.branch] ? input.branch : target.activeBranch;
        const shots = [...(target.branches[br] ?? [])];
        const idx = input.shotId ? shots.findIndex((s) => s.id === input.shotId) : -1;
        const shotNumber = idx >= 0 ? shots[idx].index : shots.length + 1;
        const clipName = actualComfyRel
          ? path.posix.basename(actualComfyRel)
          : `clip_${String(shotNumber).padStart(5, '0')}.mp4`;
        const comfyRel = actualComfyRel || `${proj.id}/${clipName}`;
        const shotOpenUrl = request.openUrl || request.outputPath;
        const shotRecord: WorkspaceShotRecord = {
          id: input.shotId || comfyRel,
          index: shotNumber,
          title: clipName,
          mode: target.mode,
          relation,
          status: request.status === 'succeeded' ? 'generated' : 'generating',
          durationSec: snappedSec,
          frames,
          hasMctx: true,
          hasCond: true,
          camera: `${relation} · ${frames}f · mctx`,
          prompt: input.prompt,
          dialogue: input.dialogue,
          ...(request.storageLocation ? { storageLocation: request.storageLocation } : {}),
          ...(shotOpenUrl ? { openUrl: shotOpenUrl } : {}),
          ...(request.driveFileId ? { driveFileId: request.driveFileId } : {}),
          ...(request.drivePath ? { drivePath: request.drivePath } : {}),
          ...(request.accountEmail ? { accountEmail: request.accountEmail } : {}),
          ...(request.thumbPath ? { thumbPath: request.thumbPath } : {}),
          clipPath: request.outputPath || comfyRel,
          comfyRelPath: comfyRel,
          clipUrl: shotOpenUrl || request.outputUrl,
          takes: [shotOpenUrl || request.outputPath || comfyRel],
          ...(measuredSeam ? { seamOverrides: { measuredSeam } } : {}),
        };
        if (idx >= 0) shots[idx] = shotRecord;
        else shots.push(shotRecord);
        target.branches[br] = shots;
        target.updatedAt = new Date().toISOString();
        await writeJsonAtomic(this.projectsPath, all, { mode: 0o600 });
      });
    }

    const timeline = await this.getTimelineData(proj.id, input.branch);
    return { ok: true, request, ...timeline };
  }

  async mutateObvpmTimeline(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const op = String(body.op || body.action || '');
    const projectId = typeof body.projectId === 'string' ? body.projectId : typeof body.project === 'string' ? body.project : undefined;

    if (op === 'export' && body.dryRun === true) {
      const tl = await this.getTimelineData(projectId);
      return {
        ok: true,
        dryRun: true,
        sequence: tl.shots.map((s) => s.clipPath || s.id),
      };
    }

    return withDomainLock('ws:projects', async () => {
      const all = await this.ensureProjectsLoaded();
      const proj = (projectId ? all.find((p) => p.id === projectId) : undefined) ?? all[0];
      const shots = [...(proj.branches[proj.activeBranch] ?? [])];
      const clipIndex = typeof body.clipIndex === 'number' ? body.clipIndex : shots.findIndex((s) => s.id === body.shotId);

      if (op === 'duplicate_timeline' || op === 'branch') {
        const targetBranch = sanitizeSlugId(String(body.targetBranch || body.newTimelineName || 'v2'), 'branch');
        proj.branches[targetBranch] = JSON.parse(JSON.stringify(shots)) as WorkspaceShotRecord[];
        proj.activeBranch = targetBranch;
      } else if (op === 'switch_timeline') {
        const targetBranch = String(body.targetBranch || body.timelineName || 'main');
        if (!proj.branches[targetBranch]) throw new Error(`分支不存在: ${targetBranch}`);
        proj.activeBranch = targetBranch;
      } else if ((op === 'swap_take' || op === 'swap') && clipIndex >= 0 && shots[clipIndex]) {
        const newPath = String(body.newClipPath || body.clipPath || shots[clipIndex].clipPath || '');
        const existingTakes = shots[clipIndex].takes ?? [];
        shots[clipIndex] = {
          ...shots[clipIndex],
          clipPath: newPath,
          takes: Array.from(new Set([newPath, ...existingTakes])),
          status: 'generated',
        };
        proj.branches[proj.activeBranch] = shots;
      } else if ((op === 'prepare_dialogue_retake' || op === 'cut_out_for_retake') && clipIndex >= 0 && shots[clipIndex]) {
        shots[clipIndex] = {
          ...shots[clipIndex],
          relation: 'bridge',
          status: 'needs_revision',
        };
        proj.branches[proj.activeBranch] = shots;
      } else if (op === 'split_clip' && clipIndex >= 0 && shots[clipIndex]) {
        const orig = shots[clipIndex];
        const halfSec = Number((orig.durationSec / 2).toFixed(2));
        const halfFrames = Math.max(22, Math.round(orig.frames / 2));
        const partA: WorkspaceShotRecord = { ...orig, durationSec: halfSec, frames: halfFrames };
        const partB: WorkspaceShotRecord = {
          ...orig,
          id: `${orig.id}_part2`,
          title: `${orig.title} (B)`,
          durationSec: halfSec,
          frames: halfFrames,
        };
        shots.splice(clipIndex, 1, partA, partB);
        shots.forEach((s, i) => {
          s.index = i + 1;
        });
        proj.branches[proj.activeBranch] = shots;
      } else if (
        (op === 'trim_clip' || op === 'cut_left' || op === 'cut_right' || op === 'uncut_clip') &&
        clipIndex >= 0 &&
        shots[clipIndex]
      ) {
        const nextDur = typeof body.durationSec === 'number' ? body.durationSec : shots[clipIndex].durationSec;
        shots[clipIndex] = {
          ...shots[clipIndex],
          durationSec: nextDur,
          frames: snapFramesToH3Grid(nextDur, 24),
        };
        proj.branches[proj.activeBranch] = shots;
      } else if (op === 'set_seam_overrides' && clipIndex >= 0 && shots[clipIndex]) {
        shots[clipIndex] = {
          ...shots[clipIndex],
          seamOverrides: (body.overrides as Record<string, unknown>) ?? {},
        };
        proj.branches[proj.activeBranch] = shots;
      }

      proj.updatedAt = new Date().toISOString();
      await writeJsonAtomic(this.projectsPath, all, { mode: 0o600 });
      return { ok: true, op, ...(await this.getTimelineData(proj.id)) };
    });
  }

  async produceObvpm(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const recipe = String(body.recipe || 'shot');
    const projectId = typeof body.project === 'string' ? body.project : typeof body.projectId === 'string' ? body.projectId : undefined;
    const policy = String(body.computePolicy || body.compute || 'colab_tier');

    if (recipe === 'upscale') {
      return this.upscaleFilm({
        projectId,
        preset: typeof body.preset === 'string' ? body.preset : 'upscale_detail_vae_2x_clean',
        policy,
        keepWarm: body.keepWarm !== false,
        wait: Boolean(body.wait),
      });
    }

    if (recipe === 'anti_degradation_plan') {
      const beats = Array.isArray(body.beats) ? (body.beats as Array<Record<string, unknown>>) : [];
      const anchorSeed = typeof body.anchorSeed === 'number' ? body.anchorSeed : 42026;
      const wave1OddRoots = beats
        .map((b, i) => ({ index: i + 1, mode: (i + 1) % 2 === 1 ? 'new' : 'bridge', seed: anchorSeed, beat: b }))
        .filter((x) => x.mode === 'new');
      const wave2EvenBridges = beats
        .map((b, i) => ({ index: i + 1, mode: (i + 1) % 2 === 1 ? 'new' : 'bridge', beat: b }))
        .filter((x) => x.mode === 'bridge');

      if (body.executeWave1) {
        for (const root of wave1OddRoots) {
          await this.generateFilmClip({
            projectId,
            mode: 'new',
            prompt: String(root.beat.prompt || `Anchor Shot ${root.index}`),
            durationSec: Number(root.beat.durationSec ?? 5.875),
            refPacks: body.refPacks as Array<RefPackSlotInput | string> | undefined,
            sceneFilename: typeof body.sceneFilename === 'string' ? body.sceneFilename : undefined,
            policy,
            keepWarm: true,
            wait: Boolean(body.wait),
          });
        }
      }

      return {
        ok: true,
        method: 'odd_roots_even_bridges',
        anchorSeed,
        wave1OddRoots: wave1OddRoots.map((w) => w.index),
        wave2EvenBridges: wave2EvenBridges.map((w) => w.index),
        ...(await this.getTimelineData(projectId)),
      };
    }

    return this.generateFilmClip({
      projectId,
      mode: (body.mode as 'new' | 'extend' | 'prepend' | 'bridge' | 'loop') || 'new',
      prompt: String(body.prompt || 'Cinematic OBVPM shot'),
      durationSec: Number(body.durationSeconds ?? body.durationSec ?? 5.875),
      refPacks: body.refPacks as Array<RefPackSlotInput | string> | undefined,
      sceneFilename: typeof body.sceneFilename === 'string' ? body.sceneFilename : undefined,
      policy,
      keepWarm: body.keepWarm !== false,
      autoAppend: body.autoAcceptToTimeline !== false,
      wait: Boolean(body.wait),
    });
  }

  async resolveVideoSourceReference(rawRef: string): Promise<string> {
    const trimmed = rawRef.trim();
    if (!trimmed) return trimmed;
    if (trimmed.startsWith('req-')) {
      const req = await this.getRequest(trimmed);
      if (req?.drivePath) return `/content/drive/${req.drivePath.replace(/^\/+/, '')}`;
      if (req?.outputPath) return req.outputPath;
    }
    if (trimmed.startsWith('asset-')) {
      const assets = await readJsonFile<WorkspaceAssetRecord[]>(this.assetsPath, []);
      const hit = assets.find((a) => a.id === trimmed);
      if (hit?.drivePath) return `/content/drive/${hit.drivePath.replace(/^\/+/, '')}`;
      if (hit?.path) return hit.path;
    }
    return trimmed;
  }

  /**
   * Stage 3 Terminal Atomic Upscale Service: NVIDIA RTX Video Super Resolution (`nvidia-rtx/vsr-upscale`).
   * Runs standalone streaming `nvvfx.VideoSuperRes` + NVENC by default (zero ComfyUI memory bottleneck),
   * or via ComfyUI 5-node `LoadVideo -> GetVideoComponents -> RTXVideoSuperResolution -> CreateVideo -> SaveVideo`.
   */
  async upscaleVideoRtxVsr(input: {
    sourceVideo?: string;
    sourceRequestId?: string;
    assetId?: string;
    projectId?: string;
    resizeType?: 'scale by multiplier' | 'target dimensions';
    scale?: number;
    width?: number;
    height?: number;
    quality?: string;
    strength?: number;
    imageEncoding?: string;
    engine?: 'standalone' | 'comfyui';
    codec?: 'hevc_10bit' | 'h264';
    crf?: number;
    policy?: string;
    backendId?: string;
    colabAccountId?: string;
    keepWarm?: boolean;
    wait?: boolean;
  }): Promise<Record<string, unknown>> {
    let source = (input.sourceVideo || input.sourceRequestId || input.assetId || '').trim();
    if (!source && input.projectId) {
      const tl = await this.getTimelineData(input.projectId);
      const lastShot = tl.shots[tl.shots.length - 1];
      if (lastShot?.drivePath) {
        source = `/content/drive/${lastShot.drivePath.replace(/^\/+/, '')}`;
      } else if (lastShot?.comfyRelPath) {
        source = lastShot.comfyRelPath;
      } else if (lastShot?.clipPath) {
        source = lastShot.clipPath;
      }
    }
    source = await this.resolveVideoSourceReference(source);

    const { request, workflowGraph } = await this.submitJob({
      product: 'rtx_vsr_upscale',
      modelId: 'nvidia-rtx/vsr-upscale',
      params: {
        source_video: source,
        resize_type: input.resizeType || 'scale by multiplier',
        scale: input.scale ?? 2.0,
        ...(input.width ? { width: input.width } : {}),
        ...(input.height ? { height: input.height } : {}),
        quality: input.quality || 'ULTRA',
        strength: input.strength ?? 1.0,
        image_encoding: input.imageEncoding || '8-bit RGB',
        engine: input.engine || 'standalone',
        codec: input.codec || 'hevc_10bit',
        crf: input.crf ?? 14,
      },
      policy: input.policy || 'colab_live',
      backendId: input.backendId,
      colabAccountId: input.colabAccountId,
      keepWarm: input.keepWarm !== false,
      wait: input.wait,
      outputPrefix: input.projectId ? `${input.projectId}_rtxvsr` : 'rtx_vsr_master',
    });

    return {
      ok: request.status !== 'failed',
      engine: input.engine || 'standalone',
      request,
      ...(request.backendId === 'dry-run' ? { workflowGraph } : {}),
    };
  }

  async upscaleFilm(input: {
    projectId?: string;
    shotId?: string;
    preset?: string;
    crf?: number;
    denoise?: number;
    steps?: number;
    rtxVsrPostprocess?: boolean;
    rtxVsrScale?: number;
    rtxVsrQuality?: string;
    rtxVsrResizeType?: 'scale by multiplier' | 'target dimensions';
    rtxVsrWidth?: number;
    rtxVsrHeight?: number;
    relayVsrPostprocess?: boolean;
    true2kMode?: string;
    deliveryPreset?: string;
    policy?: string;
    backendId?: string;
    colabAccountId?: string;
    keepWarm?: boolean;
    wait?: boolean;
  }): Promise<Record<string, unknown>> {
    const projects = await this.ensureProjectsLoaded();
    const proj = (input.projectId ? projects.find((p) => p.id === input.projectId) : undefined) ?? projects[0];
    const preset = input.preset || 'upscale_detail_vae_2x_clean';
    const activeShots = proj.branches[proj.activeBranch] ?? [];
    const targetShots = input.shotId
      ? activeShots.filter((s) => s.id === input.shotId || s.comfyRelPath === input.shotId)
      : activeShots;
    const sequenceStr = targetShots
      .map((s) => s.comfyRelPath || `${proj.id}/${s.title}`)
      .filter(Boolean)
      .join('\n');

    const wantRtxVsr = Boolean(input.rtxVsrPostprocess || input.relayVsrPostprocess);

    const { request } = await this.submitJob({
      product: 'obvpm_upscale',
      modelId: 'minimax-h3-obvpm/upscale',
      params: {
        project: proj.id,
        shotId: input.shotId,
        sequence: sequenceStr,
        preset,
        ...(typeof input.crf === 'number' ? { crf: input.crf } : {}),
        targetMp: 2.1,
        denoise: input.denoise ?? 0.2,
        ...(input.steps ? { steps: input.steps } : {}),
        rtxVsrPostprocess: wantRtxVsr,
        true2kMode: input.true2kMode || 'true2k_direct',
        deliveryPreset: input.deliveryPreset || 'yt_2k_flagship_hevc',
      },
      policy: input.policy || 'colab_live',
      backendId: input.backendId,
      colabAccountId: input.colabAccountId,
      keepWarm: input.keepWarm !== false,
      wait: input.wait,
      outputPrefix: `${proj.id}/upscale_2k`,
    });

    let rtxVsrRequest: WorkspaceRequestRecord | undefined;
    if (wantRtxVsr && input.wait && request.status === 'succeeded') {
      const vsrOut = await this.upscaleVideoRtxVsr({
        sourceRequestId: request.id,
        projectId: proj.id,
        resizeType: input.rtxVsrResizeType || 'scale by multiplier',
        scale: input.rtxVsrScale ?? 2.0,
        ...(input.rtxVsrWidth ? { width: input.rtxVsrWidth } : {}),
        ...(input.rtxVsrHeight ? { height: input.rtxVsrHeight } : {}),
        quality: input.rtxVsrQuality || 'HIGHBITRATE_ULTRA',
        engine: 'standalone',
        codec: 'hevc_10bit',
        crf: 14,
        policy: input.policy || 'colab_live',
        backendId: input.backendId,
        colabAccountId: input.colabAccountId,
        keepWarm: input.keepWarm !== false,
        wait: true,
      });
      rtxVsrRequest = vsrOut.request as WorkspaceRequestRecord | undefined;
    }

    return {
      ok: true,
      preset,
      request,
      ...(rtxVsrRequest ? { rtxVsrRequest } : {}),
      ...(await this.getTimelineData(proj.id)),
    };
  }

  async mutateSupervision(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const projectId = typeof body.projectId === 'string' ? body.projectId : typeof body.project === 'string' ? body.project : undefined;
    return withDomainLock('ws:projects', async () => {
      const all = await this.ensureProjectsLoaded();
      const proj = (projectId ? all.find((p) => p.id === projectId) : undefined) ?? all[0];
      const op = String(body.op || body.action || 'get');

      if (op === 'add') {
        const note: WorkspaceSupervisionNote = {
          id: `note-${crypto.randomBytes(3).toString('hex')}`,
          shotId: typeof body.shotId === 'string' && body.shotId ? body.shotId : undefined,
          author: String(body.author || 'Co-Director'),
          severity: body.severity === 'blocker' || body.severity === 'warn' ? body.severity : 'note',
          text: String(body.text || '').trim(),
          resolved: false,
          createdAt: new Date().toISOString(),
        };
        proj.supervision.unshift(note);
      } else if (op === 'toggle_resolve' || op === 'resolve') {
        const noteId = String(body.noteId || '');
        proj.supervision = proj.supervision.map((n) =>
          n.id === noteId ? { ...n, resolved: op === 'resolve' ? true : !n.resolved } : n,
        );
      } else {
        proj.supervisionStage = op;
      }

      proj.updatedAt = new Date().toISOString();
      await writeJsonAtomic(this.projectsPath, all, { mode: 0o600 });
      return {
        ok: true,
        stage: proj.supervisionStage || 'active',
        ...(await this.getTimelineData(proj.id)),
      };
    });
  }

  async renderFinalFilm(input: {
    projectId?: string;
    deliveryPreset?: string;
    targetLufs?: number;
  }): Promise<Record<string, unknown>> {
    const tl = await this.getTimelineData(input.projectId);
    const preset = input.deliveryPreset || 'yt_2k_flagship_hevc';
    const localClips = tl.shots
      .map((s) => s.clipPath)
      .filter((p): p is string => Boolean(p && fsSync.existsSync(p)));

    let outputPath: string | undefined;
    if (localClips.length > 0) {
      try {
        const outDir = await ensurePrivateDir(path.join(this.wsDir, 'exports'), 0o700);
        const listFile = path.join(outDir, `${tl.activeProjectId}_concat.txt`);
        await fs.writeFile(
          listFile,
          localClips.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n') + '\n',
          'utf-8',
        );
        outputPath = path.join(outDir, `${tl.activeProjectId}_${preset}.mp4`);
        const is4k = preset.includes('4k');
        const is1080 = preset.includes('1080');
        const crf = is4k ? '17' : is1080 ? '22' : '18';
        const maxrate = is4k ? '35M' : is1080 ? '4.5M' : '16M';
        const bufsize = is4k ? '70M' : is1080 ? '9M' : '32M';
        await execFileAsync('ffmpeg', [
          '-y',
          '-f',
          'concat',
          '-safe',
          '0',
          '-i',
          listFile,
          '-c:v',
          'libx265',
          '-tag:v',
          'hvc1',
          '-pix_fmt',
          'yuv420p10le',
          '-crf',
          crf,
          '-maxrate',
          maxrate,
          '-bufsize',
          bufsize,
          '-x265-params',
          'sao=0:deblock=-1,-1:aq-mode=3',
          '-colorspace',
          'bt709',
          '-color_primaries',
          'bt709',
          '-color_trc',
          'bt709',
          '-color_range',
          'tv',
          '-c:a',
          'aac',
          '-ar',
          '48000',
          '-b:a',
          '256k',
          outputPath,
        ]);
      } catch {
        outputPath = undefined;
      }
    }

    return {
      ok: true,
      projectId: tl.activeProjectId,
      deliveryPreset: preset,
      targetLufs: input.targetLufs ?? -16,
      shotsRendered: tl.shots.length,
      ...(outputPath ? { outputPath } : {}),
      ...tl,
    };
  }

  /**
   * Open a cloud Google Drive media link (`https://drive.google.com/file/d/.../view?authuser=...`)
   * in the user's system browser for online video/audio/image playback, or open a local output file
   * inside `resolvePluginDataDir()` in the system default media player.
   */
  async openResource(input: {
    id?: string;
    url?: string;
    localPath?: string;
    dryRun?: boolean;
  }): Promise<{
    ok: boolean;
    openedTarget: string;
    targetKind: 'cloud_url' | 'local_file';
    dryRun?: boolean;
  }> {
    let candidate = input.url?.trim() || input.localPath?.trim() || '';

    if (!candidate && input.id?.trim()) {
      const targetId = input.id.trim();
      const [reqs, assets, rps, projs] = await Promise.all([
        readJsonFile<WorkspaceRequestRecord[]>(this.requestsPath, []),
        readJsonFile<WorkspaceAssetRecord[]>(this.assetsPath, []),
        readJsonFile<WorkspaceRefPackRecord[]>(this.refpacksPath, []),
        this.ensureProjectsLoaded(),
      ]);
      const hitReq = reqs.find((r) => r.id === targetId);
      const hitAsset = assets.find((a) => a.id === targetId);
      const hitRp = rps.find((rp) => rp.id === targetId || rp.filename === targetId);
      let hitShot: WorkspaceShotRecord | undefined;
      for (const p of projs) {
        for (const shots of Object.values(p.branches)) {
          const found = shots.find((s) => s.id === targetId);
          if (found) {
            hitShot = found;
            break;
          }
        }
        if (hitShot) break;
      }

      candidate =
        hitAsset?.openUrl ||
        hitAsset?.path ||
        (hitAsset?.url && !hitAsset.url.startsWith('data:') ? hitAsset.url : '') ||
        hitReq?.openUrl ||
        hitReq?.outputPath ||
        (hitReq?.outputUrl && !hitReq.outputUrl.startsWith('data:') ? hitReq.outputUrl : '') ||
        hitShot?.openUrl ||
        (hitShot?.clipPath && path.isAbsolute(hitShot.clipPath) ? hitShot.clipPath : '') ||
        hitRp?.openUrl ||
        '';
    }

    if (!candidate) {
      throw new Error('未找到可打开的云端 Google Drive 链接或本地文件路径。');
    }

    let targetKind: 'cloud_url' | 'local_file';
    let finalTarget: string;

    if (candidate.startsWith('https://') || candidate.startsWith('http://')) {
      const parsed = new URL(candidate);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new Error('仅支持打开 http/https 云端资源链接。');
      }
      targetKind = 'cloud_url';
      finalTarget = parsed.toString();
    } else {
      const allowedRoot = path.resolve(resolvePluginDataDir());
      const resolved = path.isAbsolute(candidate) ? path.resolve(candidate) : path.resolve(allowedRoot, candidate);
      if (!resolved.startsWith(`${allowedRoot}${path.sep}`)) {
        throw new Error('安全策略拦截：仅允许打开插件工作区目录内的本地媒体文件。');
      }
      if (!fsSync.existsSync(resolved)) {
        throw new Error(`本地媒体文件不存在: ${path.basename(resolved)}`);
      }
      targetKind = 'local_file';
      finalTarget = resolved;
    }

    if (input.dryRun) {
      return { ok: true, openedTarget: finalTarget, targetKind, dryRun: true };
    }

    if (process.platform === 'darwin') {
      await execFileAsync('/usr/bin/open', [finalTarget]);
    } else if (process.platform === 'win32') {
      await execFileAsync('rundll32.exe', ['url.dll,FileProtocolHandler', finalTarget]);
    } else {
      await execFileAsync('xdg-open', [finalTarget]);
    }

    return { ok: true, openedTarget: finalTarget, targetKind };
  }

  /**
   * Ensure a local cached preview thumbnail exists in `.thumbs/` for a local media file and return its path.
   */
  async ensureCachedThumbFile(localMediaPath: string): Promise<string | undefined> {
    if (!localMediaPath || !fsSync.existsSync(localMediaPath)) return undefined;
    const dataUrl = await this.buildInlineThumbDataUrl(localMediaPath);
    if (!dataUrl || !dataUrl.startsWith('data:image/')) return undefined;
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx < 0) return undefined;
    const b64 = dataUrl.slice(commaIdx + 1);
    const buf = Buffer.from(b64, 'base64');
    const thumbsDir = await ensurePrivateDir(path.join(this.wsDir, '.thumbs'), 0o700);
    const hash = crypto.createHash('sha1').update(localMediaPath).digest('hex').slice(0, 14);
    const out = path.join(thumbsDir, `migrated_${hash}.jpg`);
    await fs.writeFile(out, buf);
    return out;
  }
}

export const studioWorkspace = new StudioWorkspace();
