export type TabId = 'compute' | 'requests' | 'assets' | 'timeline' | 'workflows' | 'settings';

export type ConnectionMode = 'ssh' | 'http' | 'demo';

export type ExecutionPolicy = 'local_gpu' | 'colab_live' | 'dry_run';

export interface HostCapabilities {
  serverTools: boolean;
  message: boolean;
  updateModelContext: boolean;
  openLinks: boolean;
  standalone: boolean;
}

export interface StudioConnectionInfo {
  mode: ConnectionMode;
  label: string;
  endpoint?: string;
  webBaseUrl?: string;
  authenticated?: boolean;
}

export interface OverviewData {
  connection: StudioConnectionInfo;
  localGpuOnline: boolean;
  localGpuName: string;
  localVramUsedGb: number;
  localVramTotalGb: number;
  activeColabCount: number;
  activeRacesCount: number;
  queuedRequests: number;
  runningRequests: number;
  assetsCount: number;
  refpacksCount: number;
  modelsCount: number;
  deploymentsCount: number;
  updatedAt: string;
}

export interface LocalGpuInfo {
  online: boolean;
  name: string;
  arch?: string;
  vramTotalGb: number;
  vramUsedGb: number;
  vramFreeGb: number;
  utilPercent?: number;
  tempC?: number;
  comfyStatus?: string;
  loadedModels?: string[];
}

export interface ColabAccount {
  name: string;
  label?: string;
  tier?: string;
  activeCount?: number;
  maxSlots?: number;
  ccuRemaining?: number;
  status?: string;
}

export interface ColabRuntime {
  id: string;
  account: string;
  gpu: string;
  vramTotalGb: number;
  vramUsedGb: number;
  ramTotalGb: number;
  ramUsedGb: number;
  diskTotalGb: number;
  diskUsedGb: number;
  status: 'running' | 'idle' | 'snoozed' | 'stopped';
  comfyUrl?: string;
  uptimeSec?: number;
  keepAliveEnabled?: boolean;
  expiresAt?: string;
}

export interface ColabRace {
  id: string;
  status: 'racing' | 'won' | 'stopped' | 'failed';
  gpus: string[];
  targetCount: number;
  account?: string;
  autoMountComfy?: boolean;
  attempts: number;
  elapsedSec: number;
  wonRuntimeId?: string;
  message?: string;
  startedAt: string;
}

export interface ColabPreset {
  id: string;
  name: string;
  gpus: string[];
  description: string;
}

export interface ColdStartModelDep {
  role: string;
  filename: string;
  classType: string;
  inManifest: boolean;
}

export interface ColdStartCapsule {
  capsuleId: string;
  templateId: string;
  templateName: string;
  family?: string;
  targetRuntime: 'colab_cuda_g4' | 'local_rocm';
  baseArchiveName: string;
  bootSec: number;
  weightGb: number;
  preloadProfile?: string;
  customNodeClasses: string[];
  models: ColdStartModelDep[];
}

export interface ColdStartState {
  activeTemplateId: string;
  activeProfile: string;
  strategy: string;
  capsules: ColdStartCapsule[];
}

export interface ComputeData {
  connection: StudioConnectionInfo;
  localGpu: LocalGpuInfo;
  colab: {
    accounts: ColabAccount[];
    runtimes: ColabRuntime[];
    races: ColabRace[];
    presets: ColabPreset[];
  };
  coldStart?: ColdStartState;
}

export interface StudioRequestItem {
  id: string;
  product: string;
  model?: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  prompt?: string;
  progress?: number;
  durationMs?: number;
  createdAt: string;
  updatedAt?: string;
  outputUrl?: string;
  error?: string;
  payload?: Record<string, unknown>;
}

export interface StudioTaskItem {
  id: string;
  title: string;
  kind: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  progress?: number;
  backend?: string;
  createdAt: string;
  result?: Record<string, unknown>;
}

export interface RequestsData {
  requests: StudioRequestItem[];
  tasks: StudioTaskItem[];
}

export interface AssetItem {
  id: string;
  name: string;
  kind: 'image' | 'video' | 'audio' | 'ref' | 'other';
  mimeType?: string;
  sizeBytes?: number;
  url?: string;
  path?: string;
  tags?: string[];
  createdAt: string;
  width?: number;
  height?: number;
  durationSec?: number;
}

export interface RefPackItem {
  id: string;
  name: string;
  character: string;
  state: string;
  status: 'ready' | 'building' | 'draft' | 'archived';
  imageCount: number;
  previewUrl?: string;
  anchorPrompt?: string;
  updatedAt: string;
}

export interface LoraAssetItem {
  id: string;
  name: string;
  filename: string;
  baseModel?: string;
  sizeMb?: number;
  triggerWords?: string[];
  status?: string;
  path?: string;
}

export interface StorageLibrarySummary {
  totalGb: number;
  usedGb: number;
  cacheGb: number;
  itemsCount: number;
}

export interface AssetsData {
  assets: AssetItem[];
  refpacks: RefPackItem[];
  loras: LoraAssetItem[];
  storage: StorageLibrarySummary;
}

export interface TimelineProject {
  id: string;
  title: string;
  mode: 'obvpm' | 'film' | 'vlog';
  aspectRatio?: string;
  durationSec?: number;
  status: string;
}

export interface TimelineShot {
  id: string;
  index: number;
  title: string;
  mode: 'obvpm' | 'film' | 'vlog';
  status: 'draft' | 'generating' | 'generated' | 'upscaled' | 'approved' | 'needs_revision';
  durationSec: number;
  camera?: string;
  prompt?: string;
  dialogue?: string;
  previewUrl?: string;
  clipUrl?: string;
  score?: number;
}

export interface SupervisionNote {
  id: string;
  shotId?: string;
  author: string;
  severity: 'note' | 'warn' | 'blocker';
  text: string;
  resolved: boolean;
  createdAt: string;
}

export interface TimelineData {
  projects: TimelineProject[];
  activeProjectId: string;
  shots: TimelineShot[];
  supervision: SupervisionNote[];
  vlog?: {
    segmentsCount: number;
    paceScore?: number;
    audioLufs?: number;
    status?: string;
  };
}

export interface ModelParamField {
  key: string;
  label: string;
  type: 'text' | 'number' | 'select';
  defaultValue: string | number;
  options?: string[];
}

export interface StudioModelItem {
  id: string;
  name: string;
  family: string;
  category: 'image' | 'video' | 'audio' | 't2v' | 'i2v' | 't2i' | 'tts' | 'upscale';
  technicalEngine?: string;
  defaultBackend: ExecutionPolicy;
  vramRequiredGb?: number;
  tags?: string[];
  backingTemplateId?: string;
  supportsLoras?: boolean;
  description: string;
  paramsSchema?: ModelParamField[];
}

export interface WorkflowTemplateItem {
  id: string;
  name: string;
  category: string;
  family?: string;
  description: string;
  stepsCount: number;
  defaultPolicy: ExecutionPolicy;
  tags?: string[];
  coldStartCapsuleId?: string;
  estimatedBootSec?: number;
  weightGb?: number;
  preloadModelsCount?: number;
  targetRuntime?: 'colab_cuda_g4' | 'local_rocm';
}

export interface DeploymentItem {
  id: string;
  name: string;
  slug?: string;
  modelId: string;
  status: 'active' | 'sleeping' | 'error';
  endpoint: string;
  invocations24h: number;
  p95Ms?: number;
  computePolicy?: string;
  colabGpuTier?: string;
  estimatedVramGb?: number;
  modality?: 'image' | 'video' | 'audio';
  note?: string;
}

export interface CapsuleItem {
  id: string;
  name: string;
  version: string;
  category?: string;
  modality?: 'image' | 'video' | 'audio';
  backingTarget?: string;
  description: string;
  entryTool?: string;
  defaults?: Record<string, unknown>;
  parameters?: string[];
}

export interface WorkflowsData {
  models: StudioModelItem[];
  templates: WorkflowTemplateItem[];
  deployments: DeploymentItem[];
  capsules: CapsuleItem[];
  coldStart?: ColdStartState;
}

export interface SettingsData {
  webBaseUrl: string;
  autoRefreshSec: number;
  defaultTab: TabId;
  connectionMode: ConnectionMode;
}

export interface MediaPreviewResult {
  dataUrl?: string;
  mimeType?: string;
  bytes?: number;
  error?: string;
}
