/**
 * Stateful in-memory demo dataset and mock API router for Director Studio MCP App.
 * Used when neither SSH (`DIRECTOR_SSH_TARGET`) nor HTTP (`STUDIO_BASE_URL` + `STUDIO_API_KEY`)
 * is configured, so the MCP App and standalone web cockpit work interactively out of the box.
 */

export type DemoHttpMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

export interface DemoLocalGpu {
  online: boolean;
  name: string;
  arch: string;
  vramTotalGb: number;
  vramUsedGb: number;
  vramFreeGb: number;
  utilPercent: number;
  tempC: number;
  comfyStatus: string;
  loadedModels: string[];
}

export interface DemoColabAccount {
  name: string;
  label: string;
  tier: string;
  activeCount: number;
  maxSlots: number;
  ccuRemaining: number;
  status: string;
  tokenExpiresAt: string;
}

export interface DemoColabRuntime {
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
  uptimeSec: number;
  keepAliveEnabled: boolean;
  expiresAt: string;
}

export interface DemoColabRace {
  id: string;
  status: 'racing' | 'won' | 'stopped' | 'failed';
  gpus: string[];
  targetCount: number;
  account: string;
  autoMountComfy: boolean;
  attempts: number;
  elapsedSec: number;
  wonRuntimeId?: string;
  message: string;
  startedAt: string;
}

export interface DemoColabPreset {
  id: string;
  name: string;
  gpus: string[];
  description: string;
}

export interface DemoRequestItem {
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

export interface DemoTaskItem {
  id: string;
  title: string;
  kind: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  progress?: number;
  backend?: string;
  createdAt: string;
  result?: Record<string, unknown>;
}

export interface DemoAssetItem {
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

export interface DemoRefPackItem {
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

export interface DemoLoraItem {
  id: string;
  name: string;
  filename: string;
  baseModel?: string;
  sizeMb?: number;
  triggerWords?: string[];
  status?: string;
  path?: string;
}

export interface DemoTimelineProject {
  id: string;
  title: string;
  mode: 'obvpm' | 'film' | 'vlog';
  aspectRatio?: string;
  durationSec?: number;
  status: string;
}

export interface DemoTimelineShot {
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

export interface DemoSupervisionNote {
  id: string;
  shotId?: string;
  author: string;
  severity: 'note' | 'warn' | 'blocker';
  text: string;
  resolved: boolean;
  createdAt: string;
}

export interface DemoModelItem {
  id: string;
  name: string;
  family: string;
  category: 't2v' | 'i2v' | 't2i' | 'tts' | 'upscale' | 'audio';
  defaultBackend: 'local_gpu' | 'colab_live' | 'dry_run';
  vramRequiredGb?: number;
  description: string;
  paramsSchema?: Array<{
    key: string;
    label: string;
    type: 'text' | 'number' | 'select';
    defaultValue: string | number;
    options?: string[];
  }>;
}

export interface DemoTemplateItem {
  id: string;
  name: string;
  category: string;
  description: string;
  stepsCount: number;
  defaultPolicy: 'local_gpu' | 'colab_live' | 'dry_run';
  tags?: string[];
}

export interface DemoDeploymentItem {
  id: string;
  name: string;
  modelId: string;
  status: 'active' | 'sleeping' | 'error';
  endpoint: string;
  invocations24h: number;
  p95Ms?: number;
}

export interface DemoCapsuleItem {
  id: string;
  name: string;
  version: string;
  description: string;
  entryTool?: string;
}

export interface DemoState {
  localGpu: DemoLocalGpu;
  colabAccounts: DemoColabAccount[];
  races: DemoColabRace[];
  runtimes: DemoColabRuntime[];
  requests: DemoRequestItem[];
  tasks: DemoTaskItem[];
  assets: DemoAssetItem[];
  refpacks: DemoRefPackItem[];
  loras: DemoLoraItem[];
  lastLoraScanAt: string;
  storage: {
    totalGb: number;
    usedGb: number;
    cacheGb: number;
    itemsCount: number;
  };
  projects: DemoTimelineProject[];
  activeProjectId: string;
  shotsByProject: Record<string, DemoTimelineShot[]>;
  supervisionByProject: Record<string, DemoSupervisionNote[]>;
  vlog: {
    segmentsCount: number;
    paceScore: number;
    audioLufs: number;
    status: string;
  };
  models: DemoModelItem[];
  templates: DemoTemplateItem[];
  workflows: Array<{ id: string; name: string; stepsCount: number; status: string }>;
  deployments: DemoDeploymentItem[];
  capsules: DemoCapsuleItem[];
}

const PRESETS: DemoColabPreset[] = [
  {
    id: 'cinema_2k',
    name: 'Cinema 2K (G4 / H100)',
    gpus: ['G4 96G', 'H100 80G'],
    description: 'High-VRAM 80GB+ targets for OBVPM Cinema 2K and 14B video synthesis.',
  },
  {
    id: 'high_vram',
    name: 'High VRAM Pool',
    gpus: ['G4 96G', 'H100 80G', 'A100 80G'],
    description: 'Broadest 80GB+ pool for fast GPU allocation.',
  },
  {
    id: 'balanced',
    name: 'Balanced (A100 40G / L4)',
    gpus: ['A100 40G', 'L4 24G'],
    description: 'Cost-efficient tiers for Flux RefPacks and 5B I2V clips.',
  },
  {
    id: 'fast_fallback',
    name: 'Fast Fallback (L4 / T4)',
    gpus: ['L4 24G', 'T4 16G'],
    description: 'Quick acquisition for captioning, TTS, and lightweight inference.',
  },
];

function createInitialState(): DemoState {
  const now = new Date().toISOString();
  const tenMinAgo = new Date(Date.now() - 10 * 60_000).toISOString();
  const hourAgo = new Date(Date.now() - 60 * 60_000).toISOString();

  return {
    localGpu: {
      online: true,
      name: 'Radeon RX 7900 XTX 24GB',
      arch: 'RDNA3 / ROCm',
      vramTotalGb: 24,
      vramUsedGb: 11.6,
      vramFreeGb: 12.4,
      utilPercent: 42,
      tempC: 61,
      comfyStatus: 'online',
      loadedModels: ['wan2.2-ti2v-5b-fp16', 'kokoro-tts-v1'],
    },
    colabAccounts: [
      {
        name: 'colab-alpha',
        label: 'Studio Alpha (Ultra)',
        tier: 'Pro+',
        activeCount: 1,
        maxSlots: 2,
        ccuRemaining: 1840,
        status: 'connected',
        tokenExpiresAt: new Date(Date.now() + 54 * 60_000).toISOString(),
      },
      {
        name: 'colab-beta',
        label: 'Studio Beta (Pro)',
        tier: 'Pro',
        activeCount: 0,
        maxSlots: 2,
        ccuRemaining: 920,
        status: 'connected',
        tokenExpiresAt: new Date(Date.now() + 39 * 60_000).toISOString(),
      },
    ],
    races: [
      {
        id: 'race-g4-demo-01',
        status: 'won',
        gpus: ['G4 96G', 'H100 80G'],
        targetCount: 1,
        account: 'colab-alpha',
        autoMountComfy: true,
        attempts: 3,
        elapsedSec: 47,
        wonRuntimeId: 'rt-g4-96g-demo',
        message: 'Matched G4 96G on attempt #3; ComfyUI tunnel mounted.',
        startedAt: hourAgo,
      },
    ],
    runtimes: [
      {
        id: 'rt-g4-96g-demo',
        account: 'colab-alpha',
        gpu: 'G4 96G',
        vramTotalGb: 96,
        vramUsedGb: 38.4,
        ramTotalGb: 128,
        ramUsedGb: 44.2,
        diskTotalGb: 256,
        diskUsedGb: 88.5,
        status: 'running',
        comfyUrl: 'https://demo-tunnel.example.invalid/comfy/rt-g4-96g',
        uptimeSec: 3420,
        keepAliveEnabled: true,
        expiresAt: new Date(Date.now() + 174 * 60_000).toISOString(),
      },
    ],
    requests: [
      {
        id: 'req-film-092',
        product: 'film',
        model: 'cinema-2k-obvpm',
        status: 'running',
        prompt: 'Shot 03: Neon rain alley dolly-in, detective trench coat turning toward camera, 24fps.',
        progress: 68,
        durationMs: 18_400,
        createdAt: tenMinAgo,
        updatedAt: now,
        payload: { projectId: 'proj-neon-noir', shotId: 'shot-03', durationSec: 5 },
      },
      {
        id: 'req-obvpm-091',
        product: 'obvpm',
        model: 'cinema-2k-obvpm',
        status: 'succeeded',
        prompt: 'Grand Pastel Lobby lateral tracking pan across concierge desk (2.39:1).',
        progress: 100,
        durationMs: 42_100,
        createdAt: hourAgo,
        updatedAt: tenMinAgo,
        outputUrl: '/api/personal/workspace/assets/asset-shot-02/preview',
        payload: { projectId: 'proj-pastel-lobby', segment: 2 },
      },
      {
        id: 'req-wf-090',
        product: 'workflow',
        model: 'seedvr2-upscale-2k',
        status: 'queued',
        prompt: 'SeedVR2 2K refinement + NR1.0 pass on Shot 01 platform arrival.',
        progress: 0,
        createdAt: tenMinAgo,
        updatedAt: tenMinAgo,
        payload: { templateId: 'tpl-upscale-2k', policy: 'local_gpu' },
      },
      {
        id: 'req-vlog-089',
        product: 'vlog',
        model: 'kokoro-tts-director',
        status: 'succeeded',
        prompt: 'Walk-and-talk episode 04 narration + continuous 0.5s breath-gap alignment.',
        progress: 100,
        durationMs: 6_200,
        createdAt: hourAgo,
        updatedAt: hourAgo,
        outputUrl: '/api/personal/workspace/assets/asset-foley-rain/preview',
        payload: { voice: 'af_heart', lufsTarget: -18 },
      },
    ],
    tasks: [
      {
        id: 'task-render-201',
        title: 'Shot 03 Cinema 2K Synthesis',
        kind: 'video_gen',
        status: 'running',
        progress: 68,
        backend: 'colab_live',
        createdAt: tenMinAgo,
      },
      {
        id: 'task-upscale-202',
        title: 'Shot 01 2K Refinement Queue',
        kind: 'upscale',
        status: 'queued',
        progress: 0,
        backend: 'local_gpu',
        createdAt: tenMinAgo,
      },
    ],
    assets: [
      {
        id: 'asset-hero-ref',
        name: 'detective_hero_front_8mp.png',
        kind: 'ref',
        mimeType: 'image/png',
        sizeBytes: 4_820_110,
        url: '/api/personal/workspace/assets/asset-hero-ref/preview',
        path: 'refpacks/detective_k/hero_front_8mp.png',
        tags: ['refpack', 'protagonist', '8mp'],
        createdAt: hourAgo,
        width: 3840,
        height: 2160,
      },
      {
        id: 'asset-shot-01',
        name: 'shot01_train_platform_24fps.mp4',
        kind: 'video',
        mimeType: 'video/mp4',
        sizeBytes: 24_510_000,
        url: '/api/personal/workspace/assets/asset-shot-01/preview',
        path: 'renders/proj-neon-noir/shot01.mp4',
        tags: ['film', 'shot-01', 'approved'],
        createdAt: hourAgo,
        width: 2048,
        height: 858,
        durationSec: 5,
      },
      {
        id: 'asset-shot-02',
        name: 'shot02_lobby_lateral_2k.mp4',
        kind: 'video',
        mimeType: 'video/mp4',
        sizeBytes: 38_100_400,
        url: '/api/personal/workspace/assets/asset-shot-02/preview',
        path: 'renders/proj-pastel-lobby/shot02_2k.mp4',
        tags: ['obvpm', '2k', '2.39:1'],
        createdAt: tenMinAgo,
        width: 2048,
        height: 858,
        durationSec: 6,
      },
      {
        id: 'asset-foley-rain',
        name: 'city_neon_rain_ambience.wav',
        kind: 'audio',
        mimeType: 'audio/wav',
        sizeBytes: 8_340_000,
        url: '/api/personal/workspace/assets/asset-foley-rain/preview',
        path: 'audio/city_neon_rain_ambience.wav',
        tags: ['audio', 'ambience'],
        createdAt: hourAgo,
        durationSec: 18,
      },
    ],
    refpacks: [
      {
        id: 'rp-detective-k',
        name: 'Detective K — Trench & Rain',
        character: 'Detective K',
        state: 'wet_trench_night',
        status: 'ready',
        imageCount: 8,
        previewUrl: '/api/personal/workspace/studio/refpacks/rp-detective-k/preview',
        anchorPrompt: 'Detective in charcoal wool trench coat, damp collar, warm sodium streetlamp rim light.',
        updatedAt: hourAgo,
      },
      {
        id: 'rp-concierge-m',
        name: 'Concierge M — Pastel Uniform',
        character: 'Concierge M',
        state: 'lobby_formal',
        status: 'ready',
        imageCount: 6,
        previewUrl: '/api/personal/workspace/studio/refpacks/rp-concierge-m/preview',
        anchorPrompt: 'Deadpan hotel concierge in plum-and-brass double-breasted jacket, centered framing.',
        updatedAt: tenMinAgo,
      },
      {
        id: 'rp-cyber-courier',
        name: 'Courier V — Helmet Open',
        character: 'Courier V',
        state: 'visor_retracted',
        status: 'building',
        imageCount: 4,
        previewUrl: '/api/personal/workspace/studio/refpacks/rp-cyber-courier/preview',
        anchorPrompt: 'Courier with articulated carbon collar and retracted translucent visor.',
        updatedAt: now,
      },
    ],
    loras: [
      {
        id: 'lora-pastel-35mm',
        name: 'Pastel 35mm Anamorphic',
        filename: 'pastel_35mm_anamorphic_v2.safetensors',
        baseModel: 'Wan2.2-14B',
        sizeMb: 312,
        triggerWords: ['35mm_pastel', 'symmetrical_pan'],
        status: 'ready',
        path: 'loras/wan22/pastel_35mm_anamorphic_v2.safetensors',
      },
      {
        id: 'lora-neon-rain',
        name: 'Neon Rain Reflections',
        filename: 'neon_rain_reflections_fp16.safetensors',
        baseModel: 'Flux-Dev',
        sizeMb: 184,
        triggerWords: ['wet_asphalt', 'neon_bounce'],
        status: 'ready',
        path: 'loras/flux/neon_rain_reflections_fp16.safetensors',
      },
      {
        id: 'lora-handheld-vlog',
        name: 'Natural Walk-Talk Lens',
        filename: 'natural_selfie_24mm.safetensors',
        baseModel: 'Wan2.2-TI2V',
        sizeMb: 228,
        triggerWords: ['selfie_24mm', 'natural_motion'],
        status: 'indexed',
        path: 'loras/wan22/natural_selfie_24mm.safetensors',
      },
    ],
    lastLoraScanAt: hourAgo,
    storage: {
      totalGb: 2000,
      usedGb: 486.2,
      cacheGb: 14.8,
      itemsCount: 548,
    },
    projects: [
      {
        id: 'proj-neon-noir',
        title: 'Midnight Platform 9',
        mode: 'film',
        aspectRatio: '2.39:1',
        durationSec: 16,
        status: 'review',
      },
      {
        id: 'proj-pastel-lobby',
        title: 'Grand Pastel Lobby',
        mode: 'obvpm',
        aspectRatio: '2.39:1',
        durationSec: 30,
        status: 'in_production',
      },
      {
        id: 'vlog-ep04',
        title: 'Studio Devlog #04 — Hybrid GPU',
        mode: 'vlog',
        aspectRatio: '9:16',
        durationSec: 20,
        status: 'editing',
      },
    ],
    activeProjectId: 'proj-neon-noir',
    shotsByProject: {
      'proj-neon-noir': [
        {
          id: 'shot-01',
          index: 1,
          title: 'Platform Steam Arrival',
          mode: 'film',
          status: 'approved',
          durationSec: 5,
          camera: 'Anamorphic 40mm Static Wide',
          prompt: 'Midnight commuter train pulling into wet station platform through warm steam.',
          previewUrl: '/api/personal/workspace/studio/film/shots/shot-01/preview',
          score: 0.94,
        },
        {
          id: 'shot-02',
          index: 2,
          title: 'Ticket Booth Exchange',
          mode: 'film',
          status: 'needs_revision',
          durationSec: 6,
          camera: '50mm Over-Shoulder Two-Shot',
          prompt: 'Detective hands folded voucher across brass ticket grate under amber desk lamp.',
          dialogue: 'Last train to Sector Four left twelve minutes ago.',
          previewUrl: '/api/personal/workspace/studio/film/shots/shot-02/preview',
          score: 0.78,
        },
        {
          id: 'shot-03',
          index: 3,
          title: 'Alley Umbrella Reveal',
          mode: 'film',
          status: 'generating',
          durationSec: 5,
          camera: '35mm Dolly-In Tracking',
          prompt: 'Smooth dolly-in behind wet wool trench coat turning beneath neon rain.',
          previewUrl: '/api/personal/workspace/studio/film/shots/shot-03/preview',
          score: 0.86,
        },
      ],
      'proj-pastel-lobby': [
        {
          id: 'obvpm-01',
          index: 1,
          title: 'Brass Elevator Symmetry',
          mode: 'obvpm',
          status: 'upscaled',
          durationSec: 5,
          camera: '28mm Dead-Center Locked',
          prompt: 'Symmetrical brass elevator doors part to reveal pastel mint corridor.',
          previewUrl: '/api/personal/workspace/studio/obvpm/shots/obvpm-01/preview',
          score: 0.95,
        },
        {
          id: 'obvpm-02',
          index: 2,
          title: 'Concierge Lateral Pan',
          mode: 'obvpm',
          status: 'approved',
          durationSec: 6,
          camera: '35mm Stately Lateral Track',
          prompt: 'Smooth lateral whip-pan across key rack to concierge desk.',
          dialogue: 'Room 402 has been expecting your parcel since Tuesday.',
          previewUrl: '/api/personal/workspace/studio/obvpm/shots/obvpm-02/preview',
          score: 0.92,
        },
      ],
      'vlog-ep04': [
        {
          id: 'vlog-01',
          index: 1,
          title: 'Walk Hook — Hybrid GPU Intro',
          mode: 'vlog',
          status: 'generated',
          durationSec: 8,
          camera: '24mm Handheld Selfie',
          prompt: 'Natural daylight street walk-and-talk introducing 96G Colab + 24G Local workflow.',
          dialogue: 'Here is how we race a 96GB cloud card without touching local render queues.',
          previewUrl: '/api/personal/workspace/studio/vlog/shots/vlog-01/preview',
          score: 0.9,
        },
        {
          id: 'vlog-02',
          index: 2,
          title: 'Stop Anchor — VRAM Split',
          mode: 'vlog',
          status: 'approved',
          durationSec: 12,
          camera: '24mm Locked Stop Anchor',
          prompt: 'Stationary framing explaining VRAM partitioning and keepalive tuning.',
          previewUrl: '/api/personal/workspace/studio/vlog/shots/vlog-02/preview',
          score: 0.93,
        },
      ],
    },
    supervisionByProject: {
      'proj-neon-noir': [
        {
          id: 'note-01',
          shotId: 'shot-02',
          author: 'Co-Director',
          severity: 'warn',
          text: 'Hold eyeline 12 frames longer before turning toward the ticket slot.',
          resolved: false,
          createdAt: tenMinAgo,
        },
        {
          id: 'note-02',
          shotId: 'shot-01',
          author: 'Continuity',
          severity: 'note',
          text: 'RefPack rain sheen matches Shot 03 trench wetness.',
          resolved: true,
          createdAt: hourAgo,
        },
      ],
      'proj-pastel-lobby': [
        {
          id: 'note-03',
          shotId: 'obvpm-02',
          author: 'Audio QC',
          severity: 'note',
          text: 'Mastered at -18 LUFS with clean room-tone floor.',
          resolved: true,
          createdAt: hourAgo,
        },
      ],
      'vlog-ep04': [],
    },
    vlog: {
      segmentsCount: 2,
      paceScore: 91,
      audioLufs: -18,
      status: 'editing',
    },
    models: [
      {
        id: 'wan2.2-ti2v-5b',
        name: 'Wan 2.2 TI2V 5B',
        family: 'Wan 2.2',
        category: 'i2v',
        defaultBackend: 'local_gpu',
        vramRequiredGb: 18,
        description: 'Fast 24fps image-to-video synthesis optimized for 24GB local GPUs.',
        paramsSchema: [
          { key: 'prompt', label: 'Prompt', type: 'text', defaultValue: 'Slow cinema dolly-in, 24fps film grain' },
          { key: 'frames', label: 'Frames', type: 'number', defaultValue: 121 },
          { key: 'aspect', label: 'Aspect Ratio', type: 'select', defaultValue: '16:9', options: ['16:9', '2.39:1', '9:16'] },
        ],
      },
      {
        id: 'cinema-2k-obvpm',
        name: 'OBVPM Cinema 2K Fast',
        family: 'OBVPM',
        category: 't2v',
        defaultBackend: 'colab_live',
        vramRequiredGb: 72,
        description: 'Full-dense 2.39:1 2K cinema generator with shared-AV voice continuity.',
        paramsSchema: [
          { key: 'prompt', label: 'Scene Direction', type: 'text', defaultValue: 'Symmetrical lateral pan across pastel corridor' },
          { key: 'frames', label: 'Frames', type: 'number', defaultValue: 145 },
          { key: 'aspect', label: 'Aspect Ratio', type: 'select', defaultValue: '2.39:1', options: ['2.39:1', '16:9'] },
        ],
      },
      {
        id: 'seedvr2-upscale-2k',
        name: 'SeedVR2 2K + NR1.0',
        family: 'SeedVR2',
        category: 'upscale',
        defaultBackend: 'local_gpu',
        vramRequiredGb: 16,
        description: 'Temporal-consistent 2K video restoration & de-noise pass.',
        paramsSchema: [
          { key: 'sigma', label: 'Refine Sigma', type: 'number', defaultValue: 0.8 },
          { key: 'nr', label: 'Noise Reduction', type: 'number', defaultValue: 1.0 },
        ],
      },
      {
        id: 'kokoro-tts-director',
        name: 'Kokoro Narration TTS',
        family: 'Kokoro',
        category: 'tts',
        defaultBackend: 'local_gpu',
        vramRequiredGb: 4,
        description: 'Natural conversational voice synthesis with breath-gap preservation.',
        paramsSchema: [
          { key: 'text', label: 'Script', type: 'text', defaultValue: 'Welcome back to the studio floor.' },
          { key: 'voice', label: 'Voice', type: 'select', defaultValue: 'af_heart', options: ['af_heart', 'am_michael', 'bf_emma'] },
        ],
      },
    ],
    templates: [
      {
        id: 'tpl-upscale-2k',
        name: 'Cinema 2K Refinement + Loudnorm',
        category: 'postprocess',
        description: 'Upscales clip to 2K and normalizes audio track to -18 LUFS.',
        stepsCount: 4,
        defaultPolicy: 'local_gpu',
        tags: ['2k', 'seedvr2', 'loudnorm'],
      },
      {
        id: 'tpl-refpack-turnaround',
        name: 'Character RefPack 6-Angle Sheet',
        category: 'assets',
        description: 'Generates consistent multi-angle character turnaround locked to seed.',
        stepsCount: 6,
        defaultPolicy: 'colab_live',
        tags: ['refpack', 'consistency'],
      },
      {
        id: 'tpl-vlog-anchor',
        name: 'Walk-Talk Beat Anchor Cut',
        category: 'vlog',
        description: 'Aligns speech cadence with stop-anchor visual framing.',
        stepsCount: 5,
        defaultPolicy: 'local_gpu',
        tags: ['vlog', 'audio'],
      },
    ],
    workflows: [
      { id: 'wf-comfy-wan-i2v', name: 'ComfyUI Wan2.2 I2V + LoRA Stack', stepsCount: 18, status: 'ready' },
      { id: 'wf-flux-refpack', name: 'Flux RefPack Consistency Pipeline', stepsCount: 14, status: 'ready' },
    ],
    deployments: [
      {
        id: 'dep-cinema-fast',
        name: 'cinema-2k-serverless',
        modelId: 'cinema-2k-obvpm',
        status: 'active',
        endpoint: '/api/studio/v1/deployments/dep-cinema-fast/run',
        invocations24h: 37,
        p95Ms: 4200,
      },
      {
        id: 'dep-upscale-nr',
        name: 'seedvr2-2k-worker',
        modelId: 'seedvr2-upscale-2k',
        status: 'sleeping',
        endpoint: '/api/studio/v1/deployments/dep-upscale-nr/run',
        invocations24h: 112,
        p95Ms: 1850,
      },
    ],
    capsules: [
      {
        id: 'cap-continuity-audit',
        name: 'Shot Continuity Auditor',
        version: '1.2.0',
        description: 'Checks wardrobe, props, and eyeline consistency against active RefPack.',
        entryTool: 'audit_continuity',
      },
      {
        id: 'cap-vram-balancer',
        name: 'Hybrid VRAM Router',
        version: '1.0.4',
        description: 'Recommends local 24GB vs Colab 96GB placement based on model footprint.',
        entryTool: 'route_compute',
      },
    ],
  };
}

let state: DemoState = createInitialState();

export function resetDemoState(): void {
  state = createInitialState();
}

export function getDemoState(): DemoState {
  return state;
}

function makeId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
}

function buildOverview() {
  const activeRacesCount = state.races.filter((r) => r.status === 'racing').length;
  const activeColabCount = state.runtimes.filter((r) => r.status === 'running' || r.status === 'idle').length;
  const runningRequests = state.requests.filter((r) => r.status === 'running').length;
  const queuedRequests = state.requests.filter((r) => r.status === 'queued').length;
  return {
    localGpuOnline: state.localGpu.online,
    localGpuName: state.localGpu.name,
    localVramUsedGb: Number(state.localGpu.vramUsedGb.toFixed(1)),
    localVramTotalGb: state.localGpu.vramTotalGb,
    activeColabCount,
    activeRacesCount,
    queuedRequests,
    runningRequests,
    assetsCount: state.assets.length,
    refpacksCount: state.refpacks.length,
    modelsCount: state.models.length,
    deploymentsCount: state.deployments.length,
    updatedAt: new Date().toISOString(),
  };
}

function buildRacerDashboard() {
  return {
    accounts: state.colabAccounts,
    runtimes: state.runtimes,
    races: state.races,
    presets: PRESETS,
  };
}

function handleColabAction(body: Record<string, unknown>): { status: number; body: unknown } {
  const action = String(body.action || 'racer_dashboard');
  const now = new Date().toISOString();

  switch (action) {
    case 'racer_dashboard':
      return { status: 200, body: buildRacerDashboard() };

    case 'race_start': {
      const rawGpus = body.gpus ?? body.gpuTypes;
      const gpus = Array.isArray(rawGpus) && rawGpus.length > 0 ? rawGpus.map(String) : ['G4 96G', 'H100 80G'];
      const targetCount = Math.max(1, Math.min(4, Number(body.count ?? body.targetCount ?? 1)));
      const account = String(body.account || body.accountId || state.colabAccounts[0]?.name || 'colab-alpha');
      const autoMountComfy = Boolean(body.autoMountComfy ?? true);

      const newRace: DemoColabRace = {
        id: makeId('race'),
        status: 'racing',
        gpus,
        targetCount,
        account,
        autoMountComfy,
        attempts: 1,
        elapsedSec: 2,
        message: `Racing ${gpus.join(' / ')} x${targetCount} on ${account}...`,
        startedAt: now,
      };
      state.races.unshift(newRace);
      return { status: 200, body: { ok: true, race: newRace, ...buildRacerDashboard() } };
    }

    case 'race_stop': {
      const raceId = String(body.raceId || '');
      const race = state.races.find((r) => r.id === raceId) ?? state.races.find((r) => r.status === 'racing');
      if (race) {
        race.status = 'stopped';
        race.message = 'Race stopped by operator.';
      }
      return { status: 200, body: { ok: true, race, ...buildRacerDashboard() } };
    }

    case 'stop_card':
    case 'stop_runtime': {
      const runtimeId = String(body.runtimeId || '');
      const rt = state.runtimes.find((r) => r.id === runtimeId);
      if (!rt) {
        return { status: 404, body: { error: `Runtime not found: ${runtimeId}` } };
      }
      rt.status = 'stopped';
      rt.comfyUrl = undefined;
      const acct = state.colabAccounts.find((a) => a.name === rt.account);
      if (acct) {
        acct.activeCount = state.runtimes.filter((r) => r.account === acct.name && r.status !== 'stopped').length;
      }
      return { status: 200, body: { ok: true, runtime: rt, ...buildRacerDashboard() } };
    }

    case 'keep_alive':
    case 'keepalive': {
      const runtimeId = String(body.runtimeId || state.runtimes[0]?.id || '');
      const rt = state.runtimes.find((r) => r.id === runtimeId);
      if (!rt) {
        return { status: 404, body: { error: `Runtime not found: ${runtimeId}` } };
      }
      rt.keepAliveEnabled = !rt.keepAliveEnabled || action === 'keepalive';
      rt.expiresAt = new Date(Date.now() + 180 * 60_000).toISOString();
      if (rt.status === 'snoozed') rt.status = 'running';
      return { status: 200, body: { ok: true, runtime: rt, ...buildRacerDashboard() } };
    }

    case 'refresh_token':
    case 'token_refresh': {
      const runtimeId = String(body.runtimeId || '');
      const rt = runtimeId ? state.runtimes.find((r) => r.id === runtimeId) : undefined;
      const accountName = String(body.account || body.accountId || rt?.account || state.colabAccounts[0]?.name || '');
      const acct = state.colabAccounts.find((a) => a.name === accountName);
      if (!acct) {
        return { status: 404, body: { error: `Account not found: ${accountName}` } };
      }
      acct.status = 'connected';
      acct.tokenExpiresAt = new Date(Date.now() + 60 * 60_000).toISOString();
      return { status: 200, body: { ok: true, account: acct, ...buildRacerDashboard() } };
    }

    case 'snooze': {
      const runtimeId = String(body.runtimeId || state.runtimes[0]?.id || '');
      const minutes = Math.max(5, Math.min(240, Number(body.minutes ?? 30)));
      const rt = state.runtimes.find((r) => r.id === runtimeId);
      if (!rt) {
        return { status: 404, body: { error: `Runtime not found: ${runtimeId}` } };
      }
      rt.status = rt.status === 'snoozed' ? 'running' : 'snoozed';
      rt.expiresAt = new Date(Date.now() + minutes * 60_000).toISOString();
      return { status: 200, body: { ok: true, runtime: rt, ...buildRacerDashboard() } };
    }

    case 'mount_comfy': {
      const runtimeId = String(body.runtimeId || state.runtimes[0]?.id || '');
      const rt = state.runtimes.find((r) => r.id === runtimeId);
      if (!rt) {
        return { status: 404, body: { error: `Runtime not found: ${runtimeId}` } };
      }
      rt.comfyUrl = `https://demo-tunnel.example.invalid/comfy/${rt.id}`;
      return { status: 200, body: { ok: true, runtime: rt, ...buildRacerDashboard() } };
    }

    default:
      return { status: 200, body: { ok: true, action, ...buildRacerDashboard() } };
  }
}

export function renderDemoPreviewSvg(label: string): { dataUrl: string; mimeType: string; bytes: number } {
  const safeLabel = label.replace(/[<>&"']/g, '').slice(0, 36) || 'Director Studio';
  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="270" viewBox="0 0 480 270">',
    '<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">',
    '<stop offset="0%" stop-color="#09090b"/><stop offset="100%" stop-color="#161820"/>',
    '</linearGradient></defs>',
    '<rect width="480" height="270" fill="url(#bg)"/>',
    '<rect x="16" y="16" width="448" height="238" rx="12" fill="none" stroke="#d2ff00" stroke-opacity="0.35"/>',
    '<circle cx="240" cy="118" r="34" fill="none" stroke="#d2ff00" stroke-width="3"/>',
    '<polygon points="230,104 260,118 230,132" fill="#d2ff00"/>',
    `<text x="240" y="185" fill="#f5f7fa" font-family="monospace" font-size="14" text-anchor="middle">${safeLabel}</text>`,
    '<text x="240" y="210" fill="#8e9299" font-family="monospace" font-size="11" text-anchor="middle">DEMO PREVIEW • 24FPS</text>',
    '</svg>',
  ].join('');
  const buf = Buffer.from(svg, 'utf-8');
  return {
    dataUrl: `data:image/svg+xml;base64,${buf.toString('base64')}`,
    mimeType: 'image/svg+xml',
    bytes: buf.byteLength,
  };
}

export function handleDemoRequest(
  method: DemoHttpMethod,
  pathnameWithQuery: string,
  body?: unknown,
): { status: number; body: unknown } {
  const [pathname] = pathnameWithQuery.split('?');
  const payload = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const now = new Date().toISOString();

  // Overview & Bootstrap
  if (pathname === '/api/personal/workspace/studio/overview' || pathname === '/api/personal/workspace/bootstrap') {
    return { status: 200, body: buildOverview() };
  }

  // Compute
  if (pathname === '/api/personal/workspace/studio/compute/backends' && method === 'GET') {
    return {
      status: 200,
      body: {
        localGpu: state.localGpu,
        colabAccounts: state.colabAccounts,
        runtimes: state.runtimes,
      },
    };
  }

  if (pathname === '/api/personal/workspace/studio/compute/colab' && method === 'POST') {
    return handleColabAction(payload);
  }

  if (pathname === '/api/personal/workspace/studio/compute/vram-free' && method === 'POST') {
    const previousUsed = state.localGpu.vramUsedGb;
    state.localGpu.vramUsedGb = 1.0;
    state.localGpu.vramFreeGb = Number((state.localGpu.vramTotalGb - state.localGpu.vramUsedGb).toFixed(1));
    state.localGpu.utilPercent = 4;
    state.localGpu.loadedModels = [];
    return {
      status: 200,
      body: {
        ok: true,
        freedGb: Number(Math.max(0, previousUsed - state.localGpu.vramUsedGb).toFixed(1)),
        localGpu: state.localGpu,
      },
    };
  }

  // Requests
  if (pathname === '/api/personal/workspace/studio/requests/query' && method === 'POST') {
    const statusFilter = typeof payload.status === 'string' && payload.status !== 'all' ? payload.status : null;
    const productFilter = typeof payload.product === 'string' && payload.product !== 'all' ? payload.product : null;
    const search = typeof payload.search === 'string' ? payload.search.trim().toLowerCase() : '';
    const limit = typeof payload.limit === 'number' ? Math.max(1, Math.min(200, payload.limit)) : 50;

    const filtered = state.requests
      .filter((r) => (!statusFilter || r.status === statusFilter))
      .filter((r) => (!productFilter || r.product === productFilter))
      .filter((r) => (!search || r.id.toLowerCase().includes(search) || (r.prompt ?? '').toLowerCase().includes(search)))
      .slice(0, limit);
    return { status: 200, body: { requests: filtered, total: filtered.length } };
  }

  const reqMatch = pathname.match(/^\/api\/personal\/workspace\/studio\/requests\/([^/]+)(\/cancel)?$/);
  if (reqMatch) {
    const id = reqMatch[1];
    const isCancel = Boolean(reqMatch[2]);
    const item = state.requests.find((r) => r.id === id);
    if (!item) return { status: 404, body: { error: `Request not found: ${id}` } };
    if (isCancel && method === 'POST') {
      item.status = 'cancelled';
      item.updatedAt = now;
      return { status: 200, body: { ok: true, request: item } };
    }
    return { status: 200, body: { request: item } };
  }

  // Tasks
  if (pathname === '/api/personal/workspace/tasks' && method === 'GET') {
    return { status: 200, body: { tasks: state.tasks, total: state.tasks.length } };
  }
  if (pathname === '/api/personal/workspace/tasks' && method === 'POST') {
    const task: DemoTaskItem = {
      id: makeId('task'),
      title: String(payload.title || 'Studio Pipeline Task'),
      kind: String(payload.kind || payload.type || 'workflow'),
      status: 'queued',
      progress: 0,
      backend: String(payload.policy || payload.backend || 'local_gpu'),
      createdAt: now,
    };
    state.tasks.unshift(task);
    return { status: 200, body: { ok: true, task } };
  }
  const taskMatch = pathname.match(/^\/api\/personal\/workspace\/tasks\/([^/]+)$/);
  if (taskMatch) {
    const id = taskMatch[1];
    const task = state.tasks.find((t) => t.id === id);
    if (!task) return { status: 404, body: { error: `Task not found: ${id}` } };
    if (method === 'DELETE') {
      task.status = 'cancelled';
      return { status: 200, body: { ok: true, task } };
    }
    return { status: 200, body: { task } };
  }

  // Assets
  if (pathname === '/api/personal/workspace/assets' && method === 'GET') {
    return { status: 200, body: { assets: state.assets, total: state.assets.length } };
  }
  if (pathname === '/api/personal/workspace/assets' && method === 'POST') {
    const id = makeId('asset');
    const created: DemoAssetItem = {
      id,
      name: String(payload.name || `uploaded_${id}.png`),
      kind: (payload.kind as DemoAssetItem['kind']) || 'image',
      mimeType: String(payload.mimeType || 'image/png'),
      sizeBytes: Number(payload.sizeBytes ?? 1_240_000),
      url: `/api/personal/workspace/assets/${id}/preview`,
      path: String(payload.path || `uploads/${id}.png`),
      tags: Array.isArray(payload.tags) ? payload.tags.map(String) : ['demo-upload'],
      createdAt: now,
    };
    state.assets.unshift(created);
    state.storage.itemsCount += 1;
    return { status: 200, body: { ok: true, asset: created } };
  }
  const assetMatch = pathname.match(/^\/api\/personal\/workspace\/assets\/([^/]+)$/);
  if (assetMatch) {
    const id = assetMatch[1];
    const idx = state.assets.findIndex((a) => a.id === id);
    if (idx === -1) return { status: 404, body: { error: `Asset not found: ${id}` } };
    if (method === 'PATCH') {
      const existing = state.assets[idx];
      state.assets[idx] = {
        ...existing,
        name: typeof payload.name === 'string' ? payload.name : existing.name,
        tags: Array.isArray(payload.tags) ? payload.tags.map(String) : existing.tags,
      };
      return { status: 200, body: { ok: true, asset: state.assets[idx] } };
    }
    if (method === 'DELETE') {
      const [removed] = state.assets.splice(idx, 1);
      state.storage.itemsCount = Math.max(0, state.storage.itemsCount - 1);
      return { status: 200, body: { ok: true, deletedId: removed.id } };
    }
    return { status: 200, body: { asset: state.assets[idx] } };
  }

  // RefPacks
  if (pathname === '/api/personal/workspace/studio/refpacks' && method === 'GET') {
    return { status: 200, body: { refpacks: state.refpacks } };
  }
  if (pathname === '/api/personal/workspace/studio/refpacks' && method === 'POST') {
    const action = String(payload.op || payload.action || 'create');
    const id = String(payload.refpackId || payload.id || '');
    if (action === 'delete' && id) {
      state.refpacks = state.refpacks.filter((rp) => rp.id !== id);
      return { status: 200, body: { ok: true, deletedId: id, refpacks: state.refpacks } };
    }
    if ((action === 'rebuild' || action === 'mark_ready') && id) {
      const rp = state.refpacks.find((r) => r.id === id);
      if (rp) {
        rp.status = 'ready';
        if (action === 'rebuild') rp.imageCount += 1;
        rp.updatedAt = now;
      }
      return { status: 200, body: { ok: true, refpack: rp, refpacks: state.refpacks } };
    }
    const newRpId = makeId('rp');
    const created: DemoRefPackItem = {
      id: newRpId,
      name: String(payload.name || `Character Pack ${newRpId}`),
      character: String(payload.character || payload.characterName || 'New Character'),
      state: String(payload.state || 'default'),
      status: 'ready',
      imageCount: Number(payload.imageCount ?? 4),
      previewUrl: `/api/personal/workspace/studio/refpacks/${newRpId}/preview`,
      anchorPrompt: typeof payload.anchorPrompt === 'string' ? payload.anchorPrompt : undefined,
      updatedAt: now,
    };
    state.refpacks.unshift(created);
    return { status: 200, body: { ok: true, refpack: created, refpacks: state.refpacks } };
  }

  // LoRAs
  if (pathname === '/api/personal/workspace/studio/lora-assets' && method === 'GET') {
    return { status: 200, body: { loras: state.loras, lastScannedAt: state.lastLoraScanAt } };
  }
  if (pathname === '/api/personal/workspace/studio/lora-assets/scan' && method === 'POST') {
    state.lastLoraScanAt = now;
    for (const l of state.loras) {
      l.status = 'ready';
    }
    return {
      status: 200,
      body: { ok: true, scannedCount: state.loras.length, lastScannedAt: state.lastLoraScanAt, loras: state.loras },
    };
  }

  // Storage Library & Cache Cleanup
  if (pathname === '/api/personal/workspace/studio/storage/library' && method === 'GET') {
    return { status: 200, body: { storage: state.storage } };
  }
  if (pathname === '/api/personal/workspace/studio/storage/cleanup' && method === 'POST') {
    const reclaimedGb = state.storage.cacheGb;
    state.storage.usedGb = Number(Math.max(0, state.storage.usedGb - reclaimedGb).toFixed(1));
    state.storage.cacheGb = 0;
    return { status: 200, body: { ok: true, reclaimedGb, storage: state.storage } };
  }

  // Timeline: OBVPM, Film, Supervision, Vlog
  if (pathname === '/api/personal/workspace/studio/obvpm/overview' && method === 'GET') {
    return {
      status: 200,
      body: {
        projects: state.projects.filter((p) => p.mode === 'obvpm'),
        activeProjectId: state.activeProjectId,
        shots: state.shotsByProject['proj-pastel-lobby'] ?? [],
      },
    };
  }
  if (pathname === '/api/personal/workspace/studio/obvpm/mutate' && method === 'POST') {
    const projId = String(payload.projectId || 'proj-pastel-lobby');
    const shots = state.shotsByProject[projId] ?? [];
    const shot = shots.find((s) => s.id === String(payload.shotId || ''));
    if (shot) {
      if (typeof payload.status === 'string') shot.status = payload.status as DemoTimelineShot['status'];
      if (typeof payload.prompt === 'string') shot.prompt = payload.prompt;
    }
    return { status: 200, body: { ok: true, shots } };
  }
  if (pathname === '/api/personal/workspace/studio/obvpm/produce' && method === 'POST') {
    const reqId = makeId('req-obvpm');
    state.requests.unshift({
      id: reqId,
      product: 'obvpm',
      model: 'cinema-2k-obvpm',
      status: 'running',
      prompt: `OBVPM Cinema 2K produce (${String(payload.projectId || 'proj-pastel-lobby')})`,
      progress: 15,
      createdAt: now,
      updatedAt: now,
      payload,
    });
    return { status: 200, body: { ok: true, requestId: reqId } };
  }

  if (pathname === '/api/personal/workspace/studio/film/state' && method === 'POST') {
    const requestedProj = typeof payload.projectId === 'string' && payload.projectId ? payload.projectId : state.activeProjectId;
    if (state.shotsByProject[requestedProj]) {
      state.activeProjectId = requestedProj;
    }
    return {
      status: 200,
      body: {
        projects: state.projects,
        activeProjectId: state.activeProjectId,
        shots: state.shotsByProject[state.activeProjectId] ?? [],
      },
    };
  }
  if (pathname === '/api/personal/workspace/studio/film/generate-clip' && method === 'POST') {
    const projId = String(payload.projectId || state.activeProjectId);
    const shotId = String(payload.shotId || 'shot-03');
    const shots = state.shotsByProject[projId] ?? [];
    const shot = shots.find((s) => s.id === shotId);
    if (shot) shot.status = 'generating';
    const reqId = makeId('req-film');
    state.requests.unshift({
      id: reqId,
      product: 'film',
      model: 'cinema-2k-obvpm',
      status: 'running',
      prompt: `Generate clip for ${shotId} (${projId})`,
      progress: 12,
      createdAt: now,
      updatedAt: now,
      payload,
    });
    return { status: 200, body: { ok: true, requestId: reqId, shots } };
  }
  if (pathname === '/api/personal/workspace/studio/film/edit-timeline' && method === 'POST') {
    const projId = String(payload.projectId || state.activeProjectId);
    const shotId = String(payload.shotId || '');
    const shots = state.shotsByProject[projId] ?? [];
    const shot = shots.find((s) => s.id === shotId);
    if (shot) {
      if (typeof payload.durationSec === 'number') shot.durationSec = payload.durationSec;
      if (typeof payload.status === 'string') shot.status = payload.status as DemoTimelineShot['status'];
    }
    return { status: 200, body: { ok: true, shots } };
  }
  if (pathname === '/api/personal/workspace/studio/film/upscale' && method === 'POST') {
    const projId = String(payload.projectId || state.activeProjectId);
    const shotId = String(payload.shotId || 'shot-02');
    const shots = state.shotsByProject[projId] ?? [];
    const shot = shots.find((s) => s.id === shotId);
    if (shot) shot.status = 'upscaled';
    const reqId = makeId('req-upscale');
    state.requests.unshift({
      id: reqId,
      product: 'film',
      model: 'seedvr2-upscale-2k',
      status: 'running',
      prompt: `SeedVR2 2K Upscale (${shotId})`,
      progress: 25,
      createdAt: now,
      updatedAt: now,
      payload,
    });
    return { status: 200, body: { ok: true, requestId: reqId, shots } };
  }
  if (pathname === '/api/personal/workspace/studio/film/render' && method === 'POST') {
    const reqId = makeId('req-render');
    state.requests.unshift({
      id: reqId,
      product: 'film',
      model: 'cinema-2k-obvpm',
      status: 'running',
      prompt: `Final master render (${String(payload.projectId || state.activeProjectId)})`,
      progress: 18,
      createdAt: now,
      updatedAt: now,
      payload,
    });
    return { status: 200, body: { ok: true, requestId: reqId } };
  }

  const supMatch = pathname.match(/^\/api\/personal\/workspace\/studio\/film\/supervision\/([^/]+)$/);
  if (supMatch) {
    const proj = decodeURIComponent(supMatch[1]);
    if (!state.supervisionByProject[proj]) state.supervisionByProject[proj] = [];
    if (method === 'GET') {
      return { status: 200, body: { projectId: proj, notes: state.supervisionByProject[proj] } };
    }
    if (method === 'POST') {
      const op = String(payload.op || payload.action || 'add');
      if (op === 'resolve' || op === 'reopen' || op === 'toggle' || op === 'toggle_resolve') {
        const targetId = String(payload.noteId || '');
        let note = state.supervisionByProject[proj].find((n) => n.id === targetId);
        if (!note) {
          for (const notes of Object.values(state.supervisionByProject)) {
            note = notes.find((n) => n.id === targetId);
            if (note) break;
          }
        }
        if (note) {
          note.resolved = op === 'toggle' || op === 'toggle_resolve' ? !note.resolved : op === 'resolve';
        }
        return { status: 200, body: { ok: true, projectId: proj, notes: state.supervisionByProject[proj] } };
      }
      if (op === 'delete') {
        const noteId = String(payload.noteId || '');
        state.supervisionByProject[proj] = state.supervisionByProject[proj].filter((n) => n.id !== noteId);
        return { status: 200, body: { ok: true, projectId: proj, notes: state.supervisionByProject[proj] } };
      }
      const created: DemoSupervisionNote = {
        id: makeId('note'),
        shotId: typeof payload.shotId === 'string' ? payload.shotId : undefined,
        author: String(payload.author || 'Director'),
        severity: (payload.severity as DemoSupervisionNote['severity']) || 'note',
        text: String(payload.text || 'Review frame composition'),
        resolved: false,
        createdAt: now,
      };
      state.supervisionByProject[proj].unshift(created);
      return { status: 200, body: { ok: true, note: created, projectId: proj, notes: state.supervisionByProject[proj] } };
    }
  }

  if (pathname === '/api/personal/workspace/studio/vlog/overview' && method === 'GET') {
    return { status: 200, body: { projects: state.projects.filter((p) => p.mode === 'vlog'), vlog: state.vlog } };
  }

  // Models, Templates, Workflows, Deployments, Capsules
  if (pathname === '/api/personal/workspace/studio/models' && method === 'GET') {
    return { status: 200, body: { models: state.models } };
  }
  const modelRunMatch = pathname.match(/^\/api\/personal\/workspace\/studio\/models\/([^/]+)\/run$/);
  if (modelRunMatch && method === 'POST') {
    const modelId = modelRunMatch[1];
    const model = state.models.find((m) => m.id === modelId);
    const reqId = makeId('req-model');
    const createdReq: DemoRequestItem = {
      id: reqId,
      product: 'model',
      model: modelId,
      status: 'running',
      prompt: String(payload.prompt || `Run ${model?.name ?? modelId}`),
      progress: 12,
      createdAt: now,
      updatedAt: now,
      payload,
    };
    state.requests.unshift(createdReq);
    state.tasks.unshift({
      id: makeId('task'),
      title: `Model: ${model?.name ?? modelId}`,
      kind: 'model_run',
      status: 'running',
      progress: 12,
      backend: String(payload.policy || model?.defaultBackend || 'local_gpu'),
      createdAt: now,
    });
    return { status: 200, body: { ok: true, request: createdReq } };
  }

  if (pathname === '/api/personal/workspace/templates' && method === 'GET') {
    return { status: 200, body: { templates: state.templates } };
  }
  if (pathname === '/api/personal/workspace/studio/workflows' && method === 'GET') {
    return { status: 200, body: { workflows: state.workflows } };
  }
  const wfRunMatch = pathname.match(/^\/api\/personal\/workspace\/studio\/workflows\/([^/]+)\/run$/);
  if (wfRunMatch && method === 'POST') {
    const wfId = wfRunMatch[1];
    const reqId = makeId('req-wf');
    const policy = String(payload.policy || 'local_gpu');
    const createdReq: DemoRequestItem = {
      id: reqId,
      product: 'workflow',
      model: wfId,
      status: policy === 'dry_run' ? 'succeeded' : 'running',
      prompt: `Workflow ${wfId} (${policy})`,
      progress: policy === 'dry_run' ? 100 : 15,
      createdAt: now,
      updatedAt: now,
      payload,
    };
    state.requests.unshift(createdReq);
    return { status: 200, body: { ok: true, request: createdReq } };
  }

  if (pathname === '/api/personal/workspace/studio/deployments' && method === 'GET') {
    return { status: 200, body: { deployments: state.deployments } };
  }
  if (pathname === '/api/personal/workspace/studio/deployments' && method === 'POST') {
    const id = makeId('dep');
    const created: DemoDeploymentItem = {
      id,
      name: String(payload.name || `worker-${id}`),
      modelId: String(payload.modelId || state.models[0].id),
      status: 'active',
      endpoint: `/api/studio/v1/deployments/${id}/run`,
      invocations24h: 0,
      p95Ms: 1200,
    };
    state.deployments.unshift(created);
    return { status: 200, body: { ok: true, deployment: created } };
  }
  const depMatch = pathname.match(/^\/api\/personal\/workspace\/studio\/deployments\/([^/]+)(\/run)?$/);
  if (depMatch) {
    const depId = depMatch[1];
    const isRun = Boolean(depMatch[2]);
    const idx = state.deployments.findIndex((d) => d.id === depId);
    if (idx === -1) return { status: 404, body: { error: `Deployment not found: ${depId}` } };
    if (isRun && method === 'POST') {
      state.deployments[idx].invocations24h += 1;
      state.deployments[idx].status = 'active';
      return {
        status: 200,
        body: { ok: true, deployment: state.deployments[idx], output: { status: 'succeeded', latencyMs: 410 } },
      };
    }
    if (method === 'DELETE') {
      const [removed] = state.deployments.splice(idx, 1);
      return { status: 200, body: { ok: true, deletedId: removed.id } };
    }
  }

  if (pathname === '/api/personal/workspace/studio/capsules' && method === 'GET') {
    return { status: 200, body: { capsules: state.capsules } };
  }
  const capMatch = pathname.match(/^\/api\/personal\/workspace\/studio\/capsules\/([^/]+)\/invoke$/);
  if (capMatch && method === 'POST') {
    const capId = capMatch[1];
    const cap = state.capsules.find((c) => c.id === capId);
    if (!cap) return { status: 404, body: { error: `Capsule not found: ${capId}` } };
    return {
      status: 200,
      body: {
        ok: true,
        capsule: cap,
        result: { summary: `Capsule ${cap.name} executed cleanly in demo mode.` },
      },
    };
  }

  return { status: 404, body: { error: `Unknown demo endpoint: ${method} ${pathname}` } };
}
