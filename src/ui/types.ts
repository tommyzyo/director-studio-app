export type TabId = 'compute' | 'requests' | 'assets' | 'timeline' | 'workflows' | 'settings';

export type ConnectionMode = 'colab' | 'comfyui' | 'ssh' | 'http' | 'demo';

export type ExecutionPolicy = 'local_gpu' | 'colab_live' | 'dry_run';

export type GlobalRoutingPolicy =
  | 'colab_primary'
  | 'colab_only'
  | 'local_first'
  | 'pinned_backend'
  | 'dry_run';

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
  routingPolicy?: GlobalRoutingPolicy | string;
  activeBackendId?: string;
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

export interface BackendViewItem {
  id: string;
  name: string;
  kind: 'colab-cloud' | 'comfyui-node' | 'studio-api';
  enabled: boolean;
  baseUrl?: string;
  transport?: 'ssh' | 'http';
  sshTarget?: string;
  sshTunnel?: { target: string; remoteHost?: string; remotePort?: number };
  hasApiKey?: boolean;
  apiKeyMasked?: string;
  autoRaceOnDemand?: boolean;
  webBaseUrl?: string;
}

export interface LocalBackendProbeItem {
  id: string;
  name: string;
  kind: string;
  enabled: boolean;
  telemetry?: {
    online: boolean;
    name: string;
    vramTotalGb: number;
    vramUsedGb: number;
    vramFreeGb: number;
    comfyStatus: string;
    endpoint: string;
    error?: string;
  };
}

export interface ColabAccount {
  id?: string;
  name: string;
  label?: string;
  tier?: string;
  activeCount?: number;
  maxSlots?: number;
  ccuRemaining?: number;
  frozen?: boolean;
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
  driveStatus?: 'unmounted' | 'mounting' | 'mounted' | 'auth_required' | 'failed' | string;
  driveAuthUrl?: string;
  driveError?: string;
  comfyStatus?: 'offline' | 'booting' | 'ready' | 'failed' | string;
  comfyVersion?: string;
  comfyError?: string;
  comfyUrl?: string;
  uptimeSec?: number;
  keepAliveEnabled?: boolean;
  expiresAt?: string;
}

export interface ColabRaceLane {
  key: string;
  account: string;
  gpu: string;
  attempts: number;
  state: 'probing' | 'allocating' | 'retrying' | 'won' | 'blocked' | string;
  detail: string;
  updatedAt: string;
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
  maxDurationSec?: number;
  postBootStage?: 'mounting_drive' | 'booting_comfy' | 'ready' | 'failed' | string;
  lanes?: ColabRaceLane[];
  wonRuntimeId?: string;
  message?: string;
  startedAt: string;
  finishedAt?: string;
}

export interface ColabPreset {
  id: string;
  name: string;
  gpus: string[];
  description: string;
}

export interface ColdStartModelDep {
  role: string;
  pillar?: 'video' | 'image' | 'tts' | 'music' | 'shared' | string;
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

export interface ColabEngineUiConfig {
  routingPolicy?: string;
  activeAccountId?: string | null;
  proxyEnabled?: boolean;
  defaultKeepAlive?: boolean;
  driveRootPath?: string;
  capsuleArchiveName?: string;
  comfyPort?: number;
}

export interface ComputeData {
  connection: StudioConnectionInfo;
  routingPolicy?: GlobalRoutingPolicy;
  pinnedBackendId?: string | null;
  backends?: BackendViewItem[];
  localBackends?: LocalBackendProbeItem[];
  localGpu: LocalGpuInfo;
  colab: {
    config?: ColabEngineUiConfig;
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
  modality?: 'image' | 'video' | 'audio';
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  prompt?: string;
  progress?: number;
  durationMs?: number;
  backendLabel?: string;
  createdAt: string;
  updatedAt?: string;
  storageLocation?: 'google_drive' | 'local';
  openUrl?: string;
  driveFileId?: string;
  drivePath?: string;
  accountEmail?: string;
  outputUrl?: string;
  outputPath?: string;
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
  storageLocation?: 'google_drive' | 'local';
  openUrl?: string;
  driveFileId?: string;
  drivePath?: string;
  accountEmail?: string;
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
  storageLocation?: 'google_drive' | 'local';
  openUrl?: string;
  driveFileId?: string;
  drivePath?: string;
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
  relation?: string;
  status: 'draft' | 'generating' | 'generated' | 'upscaled' | 'approved' | 'needs_revision';
  durationSec: number;
  camera?: string;
  prompt?: string;
  dialogue?: string;
  storageLocation?: 'google_drive' | 'local';
  openUrl?: string;
  driveFileId?: string;
  drivePath?: string;
  previewUrl?: string;
  clipUrl?: string;
  clipPath?: string;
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
  routingPolicy?: GlobalRoutingPolicy;
  pinnedBackendId?: string | null;
  backends?: BackendViewItem[];
}

export interface BackendsRegistryResponse {
  ok?: boolean;
  message?: string;
  routingPolicy?: GlobalRoutingPolicy;
  pinnedBackendId?: string | null;
  backends?: BackendViewItem[];
  localBackends?: LocalBackendProbeItem[];
  connection?: StudioConnectionInfo;
}

export interface MediaPreviewResult {
  dataUrl?: string;
  mimeType?: string;
  bytes?: number;
  error?: string;
}
