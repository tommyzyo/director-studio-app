import type {
  AssetsData,
  ComputeData,
  MediaPreviewResult,
  OverviewData,
  RequestsData,
  SettingsData,
  TabId,
  TimelineData,
  WorkflowsData,
} from '../types';

function makeSvgPreview(title: string, subtitle: string, accent = '#d2ff00', bg = '#101116'): string {
  const safeTitle = title.replace(/[<>&"']/g, '');
  const safeSub = subtitle.replace(/[<>&"']/g, '');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" width="640" height="360">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#050507"/>
        <stop offset="100%" stop-color="${bg}"/>
      </linearGradient>
    </defs>
    <rect width="640" height="360" fill="url(#g)"/>
    <rect x="18" y="18" width="604" height="324" rx="14" fill="none" stroke="${accent}" stroke-opacity="0.35" stroke-width="2"/>
    <line x1="18" y1="74" x2="622" y2="74" stroke="#ffffff" stroke-opacity="0.08"/>
    <circle cx="48" cy="46" r="7" fill="${accent}"/>
    <text x="68" y="51" fill="#f5f7fa" font-family="monospace" font-size="16" font-weight="700">DIRECTOR STUDIO // FRAME</text>
    <text x="320" y="185" text-anchor="middle" fill="${accent}" font-family="sans-serif" font-size="28" font-weight="700">${safeTitle}</text>
    <text x="320" y="222" text-anchor="middle" fill="#cbd5e1" font-family="monospace" font-size="15">${safeSub}</text>
    <text x="38" y="320" fill="#8e9299" font-family="monospace" font-size="13">2.39:1 OBVPM SANDBOX PREVIEW</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

function nowIso(): string {
  return new Date().toISOString();
}

const demoCompute: ComputeData = {
  connection: {
    mode: 'demo',
    label: 'Demo Sandbox',
    endpoint: 'in-memory://director-studio-sandbox',
    webBaseUrl: 'https://studio.example.com',
    authenticated: true,
  },
  localGpu: {
    online: true,
    name: 'Radeon RX 7900 XTX (24GB)',
    arch: 'RDNA3 / ROCm 6.3',
    vramTotalGb: 24,
    vramUsedGb: 16.8,
    vramFreeGb: 7.2,
    utilPercent: 64,
    tempC: 61,
    comfyStatus: 'ready (port 8188)',
    loadedModels: ['Wan2.2-14B-FP8', 'Qwen3-TTS-1.7B', 'RealESRGAN-x4'],
  },
  colab: {
    accounts: [
      {
        name: 'colab-ultra-01',
        label: 'Ultra Pool A',
        tier: 'Colab Enterprise Ultra',
        activeCount: 1,
        maxSlots: 4,
        ccuRemaining: 842,
        status: 'ready',
      },
      {
        name: 'colab-pro-02',
        label: 'Pro Pool B',
        tier: 'Colab Pro+',
        activeCount: 0,
        maxSlots: 2,
        ccuRemaining: 310,
        status: 'ready',
      },
    ],
    runtimes: [
      {
        id: 'rt-g4-8812',
        account: 'colab-ultra-01',
        gpu: 'G4 96G',
        vramTotalGb: 96,
        vramUsedGb: 41.2,
        ramTotalGb: 128,
        ramUsedGb: 38.4,
        diskTotalGb: 256,
        diskUsedGb: 84.0,
        status: 'running',
        comfyUrl: 'https://colab-rt-8812.example.com',
        uptimeSec: 2740,
        keepAliveEnabled: true,
        expiresAt: new Date(Date.now() + 4 * 3600_000).toISOString(),
      },
    ],
    races: [
      {
        id: 'race-g4-demo',
        status: 'won',
        gpus: ['G4 96G', 'H100 80G', 'A100 80G'],
        targetCount: 1,
        account: 'colab-ultra-01',
        autoMountComfy: true,
        attempts: 4,
        elapsedSec: 38,
        wonRuntimeId: 'rt-g4-8812',
        message: 'Acquired G4 96G runtime & mounted ComfyUI workflow bridge',
        startedAt: new Date(Date.now() - 2800_000).toISOString(),
      },
    ],
    presets: [
      {
        id: 'cinema_2k_hunt',
        name: 'Cinema 2K 猎手 (G4/H100)',
        gpus: ['G4 96G', 'H100 80G'],
        description: '优先抢占 80G+ 大显存卡用于 OBVPM 2K 与 14B 满载推理',
      },
      {
        id: 'high_vram_any',
        name: '大显存全选 (G4/H100/A100-80)',
        gpus: ['G4 96G', 'H100 80G', 'A100 80G'],
        description: '最高命中率并发池，适合长镜头视频批处理',
      },
      {
        id: 'fast_tts_lora',
        name: '轻量推理 (A100-40/L4/T4)',
        gpus: ['A100 40G', 'L4 24G', 'T4 16G'],
        description: '低 CCU 消耗，适合 TTS 配音、字幕与 LoRA 采样',
      },
    ],
  },
};

const demoRequests: RequestsData = {
  requests: [
    {
      id: 'req-obvpm-904',
      product: 'obvpm-cinema-2k',
      model: 'Wan2.2-OBVPM-Fast',
      status: 'running',
      prompt: 'Pastel grand hotel lobby, symmetrical tracking shot, 35mm film grain, deadpan concierge',
      progress: 68,
      durationMs: 42100,
      createdAt: new Date(Date.now() - 90_000).toISOString(),
      payload: { ratio: '2.39:1', steps: 24, backend: 'colab_live', runtime: 'rt-g4-8812' },
    },
    {
      id: 'req-upscale-903',
      product: 'video-upscale-2k',
      model: 'RealESRGAN-V2-Joint',
      status: 'queued',
      prompt: 'Shot 03 2K mastering + -18 LUFS audio loudnorm',
      progress: 0,
      createdAt: new Date(Date.now() - 40_000).toISOString(),
      payload: { sigma: 0.8, nr: 1.0, targetLufs: -18 },
    },
    {
      id: 'req-vlog-902',
      product: 'vlog-walk-talk',
      model: 'SelfLift-2X-DualRes',
      status: 'succeeded',
      prompt: 'Morning studio walk-and-talk segment #2 with continuous breath gaps',
      progress: 100,
      durationMs: 63800,
      createdAt: new Date(Date.now() - 600_000).toISOString(),
      outputUrl: makeSvgPreview('VLOG CLIP #902', '1080x1920 • 24fps • -16 LUFS'),
      payload: { fps: 24, voice: 'Qwen3-TTS-Conversational' },
    },
    {
      id: 'req-tts-901',
      product: 'tts-audition',
      model: 'Qwen3-TTS-1.7B',
      status: 'failed',
      prompt: 'Dry narrator monologue take 4',
      progress: 22,
      createdAt: new Date(Date.now() - 1200_000).toISOString(),
      error: 'Local VRAM pressure (19.4/24GB); retry after freeing VRAM or routing to Colab',
      payload: { speaker: 'narrator-deadpan' },
    },
  ],
  tasks: [
    {
      id: 'task-sync-11',
      title: 'Sync ComfyUI LoRA index on rt-g4-8812',
      kind: 'runtime-sync',
      status: 'running',
      progress: 75,
      backend: 'colab_live',
      createdAt: new Date(Date.now() - 55_000).toISOString(),
    },
    {
      id: 'task-qc-10',
      title: '362-frame patch_max visual QC (Shot 01-02)',
      kind: 'visual-qc',
      status: 'completed',
      progress: 100,
      backend: 'local_gpu',
      createdAt: new Date(Date.now() - 420_000).toISOString(),
      result: { maxPatchScore: 0.041, checkerboard: false, status: 'PASS' },
    },
  ],
};

const demoAssets: AssetsData = {
  assets: [
    {
      id: 'asset-hero-lobby',
      name: 'Grand-Lobby-Symmetry-Key.png',
      kind: 'image',
      mimeType: 'image/svg+xml',
      sizeBytes: 2480120,
      url: makeSvgPreview('LOBBY KEYFRAME', '3840x1608 • 2.39:1 • Pastel Matte'),
      path: 'library/keyframes/grand-lobby-symmetry.png',
      tags: ['obvpm', 'keyframe', 'lobby'],
      createdAt: new Date(Date.now() - 3600_000).toISOString(),
      width: 3840,
      height: 1608,
    },
    {
      id: 'asset-concierge-portrait',
      name: 'Concierge-Anchor-8MP.png',
      kind: 'ref',
      mimeType: 'image/svg+xml',
      sizeBytes: 4120400,
      url: makeSvgPreview('CONCIERGE ANCHOR', '8.4 MP • Burgundy Coat • Mustache'),
      path: 'library/refpacks/concierge-anchor.png',
      tags: ['character', 'anchor', '8mp'],
      createdAt: new Date(Date.now() - 7200_000).toISOString(),
      width: 2880,
      height: 2920,
    },
    {
      id: 'asset-shot02-render',
      name: 'Shot02-Elevator-Tracking.mp4',
      kind: 'video',
      mimeType: 'video/mp4',
      sizeBytes: 18420900,
      url: makeSvgPreview('SHOT 02 RENDER', '15.0s • 24fps • OBVPM 2K'),
      path: 'library/renders/shot02-elevator.mp4',
      tags: ['render', '2k', 'approved'],
      createdAt: new Date(Date.now() - 1800_000).toISOString(),
      durationSec: 15,
    },
    {
      id: 'asset-narration-take2',
      name: 'Narrator-Dry-Take02.wav',
      kind: 'audio',
      mimeType: 'audio/wav',
      sizeBytes: 2150400,
      path: 'library/audio/narrator-dry-take02.wav',
      tags: ['tts', 'voiceover', '-18lufs'],
      createdAt: new Date(Date.now() - 5400_000).toISOString(),
      durationSec: 14.8,
    },
  ],
  refpacks: [
    {
      id: 'rp-concierge-lobby',
      name: 'Concierge / Formal Uniform',
      character: 'Monsieur Henri',
      state: 'Lobby Duty (Crisp Coat)',
      status: 'ready',
      imageCount: 6,
      previewUrl: makeSvgPreview('REFPACK: HENRI', 'Formal Uniform • 6 Angles'),
      anchorPrompt: 'Symmetrical medium shot, burgundy bellhop coat, brass buttons, pastel mint backdrop',
      updatedAt: new Date(Date.now() - 2400_000).toISOString(),
    },
    {
      id: 'rp-concierge-rain',
      name: 'Concierge / Raincoat Shift',
      character: 'Monsieur Henri',
      state: 'Station Exterior (Wet Trench)',
      status: 'building',
      imageCount: 3,
      previewUrl: makeSvgPreview('REFPACK: RAIN SHIFT', 'Trench Coat • 3/6 Angles', '#fbbf24'),
      anchorPrompt: 'Olive trench coat, damp collar, slate blue train platform, tungsten practicals',
      updatedAt: new Date(Date.now() - 900_000).toISOString(),
    },
  ],
  loras: [
    {
      id: 'lora-pastel-35mm',
      name: 'Pastel 35mm Cinema',
      filename: 'pastel_35mm_cinema_v2.safetensors',
      baseModel: 'Wan2.2-14B',
      sizeMb: 312,
      triggerWords: ['pastel35mm', 'symmetrical_dolly'],
      status: 'indexed',
      path: 'models/loras/pastel_35mm_cinema_v2.safetensors',
    },
    {
      id: 'lora-selflift-skin',
      name: 'SelfLift Natural Skin',
      filename: 'selflift_natural_skin_r16.safetensors',
      baseModel: 'Wan2.1-I2V',
      sizeMb: 184,
      triggerWords: ['natural_daylight', 'handheld_vlog'],
      status: 'indexed',
      path: 'models/loras/selflift_natural_skin_r16.safetensors',
    },
  ],
  storage: {
    totalGb: 512,
    usedGb: 184.5,
    cacheGb: 18.2,
    itemsCount: 142,
  },
};

const demoTimeline: TimelineData = {
  projects: [
    {
      id: 'proj-grand-express',
      title: 'The Grand Express — Chapter I',
      mode: 'obvpm',
      aspectRatio: '2.39:1',
      durationSec: 45,
      status: 'in_review',
    },
    {
      id: 'proj-studio-vlog',
      title: 'Studio Morning Walk-Talk Ep.4',
      mode: 'vlog',
      aspectRatio: '9:16',
      durationSec: 32,
      status: 'rough_cut',
    },
  ],
  activeProjectId: 'proj-grand-express',
  shots: [
    {
      id: 'shot-01',
      index: 1,
      title: 'Lobby Clockwork Pan',
      mode: 'obvpm',
      status: 'approved',
      durationSec: 15,
      camera: 'Whip pan + symmetrical lock',
      prompt: 'Grand pastel lobby, concierge steps onto brass elevator mark, deadpan posture',
      dialogue: 'Punctuality is merely architecture measured in seconds.',
      previewUrl: makeSvgPreview('SHOT 01 • APPROVED', '15s • 2.39:1 • 2K Mastered', '#34d399'),
      score: 96,
    },
    {
      id: 'shot-02',
      index: 2,
      title: 'Corridor Tracking Monologue',
      mode: 'obvpm',
      status: 'upscaled',
      durationSec: 15,
      camera: 'Lateral dolly 24fps steady',
      prompt: 'Mint corridor doors opening sequentially, burgundy coat continuity',
      dialogue: 'Every guest carries two suitcases and three unspoken alibis.',
      previewUrl: makeSvgPreview('SHOT 02 • UPSCALED', '15s • 2K V2 • QC Pass', '#d2ff00'),
      score: 92,
    },
    {
      id: 'shot-03',
      index: 3,
      title: 'Platform Rain Transition',
      mode: 'film',
      status: 'needs_revision',
      durationSec: 15,
      camera: 'Static wide 35mm',
      prompt: 'Train platform mist, switch to Raincoat Shift RefPack, warm luggage cart',
      dialogue: 'The 06:14 express never waits for apologies.',
      previewUrl: makeSvgPreview('SHOT 03 • REVISION', 'Check Raincoat RefPack Wardrobe', '#fbbf24'),
      score: 78,
    },
  ],
  supervision: [
    {
      id: 'sup-1',
      shotId: 'shot-03',
      author: 'Co-Director',
      severity: 'warn',
      text: 'Shot 03 需切换至 Raincoat Shift RefPack，保持领口雨渍与徽章一致。',
      resolved: false,
      createdAt: new Date(Date.now() - 1500_000).toISOString(),
    },
    {
      id: 'sup-2',
      shotId: 'shot-02',
      author: 'Audio QC',
      severity: 'note',
      text: '对白响度已压平至 -18.0 LUFS，建议保留 0.4s 换气间隙。',
      resolved: true,
      createdAt: new Date(Date.now() - 3200_000).toISOString(),
    },
  ],
  vlog: {
    segmentsCount: 6,
    paceScore: 91,
    audioLufs: -16.4,
    status: 'cadence-balanced',
  },
};

const demoWorkflows: WorkflowsData = {
  models: [
    {
      id: 'wan22-obvpm-fast',
      name: 'Wan2.2 OBVPM Cinema 2K Fast',
      family: 'Wan 2.2 14B',
      category: 't2v',
      defaultBackend: 'colab_live',
      vramRequiredGb: 48,
      description: '单主角 24fps 宽银幕长镜头生成，支持 Shared-AV 声画延续与 2K 精修。',
      paramsSchema: [
        { key: 'prompt', label: '镜头提示词 / Prompt', type: 'text', defaultValue: 'Symmetrical pastel hotel corridor, steady lateral dolly, 35mm' },
        { key: 'durationSec', label: '时长 (s)', type: 'number', defaultValue: 15 },
        { key: 'aspectRatio', label: '画幅', type: 'select', defaultValue: '2.39:1', options: ['2.39:1', '16:9', '9:16'] },
      ],
    },
    {
      id: 'selflift-2x-vlog',
      name: 'SelfLift 2X DualRes Vlog',
      family: 'Hybrid B25-49',
      category: 'i2v',
      defaultBackend: 'colab_live',
      vramRequiredGb: 32,
      description: '自拍走播双分辨率管线，强制 8MP+ 人像锚点与自然对话韵律。',
      paramsSchema: [
        { key: 'prompt', label: '动作与场景描述', type: 'text', defaultValue: 'Walking through sunlit alley, natural hand gestures, eye contact' },
        { key: 'durationSec', label: '时长 (s)', type: 'number', defaultValue: 8 },
      ],
    },
    {
      id: 'qwen3-tts-voice',
      name: 'Qwen3-TTS 1.7B Conversational',
      family: 'Qwen3-TTS',
      category: 'tts',
      defaultBackend: 'local_gpu',
      vramRequiredGb: 6,
      description: '本地低显存高自然度口语配音，保留换气与停顿节奏。',
      paramsSchema: [
        { key: 'text', label: '台词文本', type: 'text', defaultValue: 'Every detail on this slate was measured twice before sunrise.' },
        { key: 'lufs', label: '目标响度 (LUFS)', type: 'number', defaultValue: -18 },
      ],
    },
    {
      id: 'cinema-2k-upscale',
      name: 'Joint 3.7MP V2 2K Upscaler',
      family: 'Postprocess V2',
      category: 'upscale',
      defaultBackend: 'local_gpu',
      vramRequiredGb: 12,
      description: 'sigma 0.8 + NR 1.0 无损锐化升频至 2K，保持原音轨与比例。',
      paramsSchema: [
        { key: 'sigma', label: 'Sigma', type: 'number', defaultValue: 0.8 },
        { key: 'nr', label: 'NR 强度', type: 'number', defaultValue: 1.0 },
      ],
    },
  ],
  templates: [
    {
      id: 'tpl-obvpm-extend',
      name: 'OBVPM 2K Extend & Master',
      category: 'Cinema Pipeline',
      description: '尾帧延续 + Shared-AV 音色锁定 + 362 帧 patch_max 质检 + 2K 升频',
      stepsCount: 4,
      defaultPolicy: 'colab_live',
      tags: ['2.39:1', 'obvpm', '2k'],
    },
    {
      id: 'tpl-refpack-build',
      name: 'RefPack Multi-Angle Builder',
      category: 'Character Continuity',
      description: '生成正/侧/背 6 视图并锁定服装与道具状态',
      stepsCount: 3,
      defaultPolicy: 'local_gpu',
      tags: ['refpack', 'consistency'],
    },
    {
      id: 'tpl-dry-audit',
      name: 'Storyboard Dry-Run Preflight',
      category: 'Verification',
      description: '不消耗 GPU 算力，校验镜头时长、音画对齐与资产引用',
      stepsCount: 2,
      defaultPolicy: 'dry_run',
      tags: ['preflight', 'zero-gpu'],
    },
  ],
  deployments: [
    {
      id: 'dep-obvpm-prod',
      name: 'obvpm-cinema-fast-v2',
      modelId: 'wan22-obvpm-fast',
      status: 'active',
      endpoint: '/api/studio/v1/serverless/obvpm-cinema-fast-v2',
      invocations24h: 34,
      p95Ms: 41200,
    },
    {
      id: 'dep-tts-dry',
      name: 'narrator-tts-lowlatency',
      modelId: 'qwen3-tts-voice',
      status: 'sleeping',
      endpoint: '/api/studio/v1/serverless/narrator-tts-lowlatency',
      invocations24h: 118,
      p95Ms: 1450,
    },
  ],
  capsules: [
    {
      id: 'cap-qc-patchmax',
      name: '362-Frame PatchMax Checker',
      version: '1.2.0',
      description: '自动检测 16px/32px 棋盘格与动态拖影伪影',
      entryTool: 'patch_max_audit',
    },
    {
      id: 'cap-lufs-norm',
      name: 'Cinema -18 LUFS Audio Norm',
      version: '1.0.4',
      description: '保留自然呼吸间隙并统一对白响度',
      entryTool: 'audio_loudnorm',
    },
  ],
};

let demoSettings: SettingsData = {
  webBaseUrl: 'https://studio.example.com',
  autoRefreshSec: 15,
  defaultTab: 'compute',
  connectionMode: 'demo',
};

function buildOverview(): OverviewData {
  const runningReq = demoRequests.requests.filter((r) => r.status === 'running').length;
  const queuedReq = demoRequests.requests.filter((r) => r.status === 'queued').length;
  const activeRaces = demoCompute.colab.races.filter((r) => r.status === 'racing').length;
  const activeRun = demoCompute.colab.runtimes.filter((r) => r.status === 'running' || r.status === 'idle').length;
  return {
    connection: demoCompute.connection,
    localGpuOnline: demoCompute.localGpu.online,
    localGpuName: demoCompute.localGpu.name,
    localVramUsedGb: demoCompute.localGpu.vramUsedGb,
    localVramTotalGb: demoCompute.localGpu.vramTotalGb,
    activeColabCount: activeRun,
    activeRacesCount: activeRaces,
    queuedRequests: queuedReq,
    runningRequests: runningReq,
    assetsCount: demoAssets.assets.length,
    refpacksCount: demoAssets.refpacks.length,
    modelsCount: demoWorkflows.models.length,
    deploymentsCount: demoWorkflows.deployments.length,
    updatedAt: nowIso(),
  };
}

export async function runDemoTool<T = unknown>(
  name: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  // Tiny realistic delay for UI feedback without feeling sluggish
  await new Promise((r) => setTimeout(r, 90));

  switch (name) {
    case 'app_studio_overview':
      return structuredClone(buildOverview()) as T;

    case 'app_studio_compute':
      return structuredClone(demoCompute) as T;

    case 'app_studio_compute_action': {
      const action = String(args.action ?? '');
      if (action === 'free_local_vram') {
        demoCompute.localGpu.vramUsedGb = 2.4;
        demoCompute.localGpu.vramFreeGb = 21.6;
        demoCompute.localGpu.loadedModels = [];
        return { ok: true, message: 'Freed 14.4 GB VRAM on local RX 7900 XTX', compute: structuredClone(demoCompute) } as T;
      }
      if (action === 'race_start') {
        const gpus = Array.isArray(args.gpus) && args.gpus.length > 0 ? args.gpus.map(String) : ['G4 96G', 'H100 80G'];
        const targetCount = Number(args.count ?? args.targetCount ?? 1);
        const raceId = `race-${Date.now().toString().slice(-4)}`;
        demoCompute.colab.races.unshift({
          id: raceId,
          status: 'racing',
          gpus,
          targetCount,
          account: String(args.account ?? demoCompute.colab.accounts[0]?.name ?? 'colab-ultra-01'),
          autoMountComfy: args.autoMountComfy !== false,
          attempts: 1,
          elapsedSec: 2,
          message: `Racing ${gpus.join(' / ')} x${targetCount}...`,
          startedAt: nowIso(),
        });
        return { ok: true, raceId, compute: structuredClone(demoCompute) } as T;
      }
      if (action === 'race_stop') {
        const raceId = String(args.raceId ?? '');
        const race = demoCompute.colab.races.find((r) => r.id === raceId);
        if (race) {
          race.status = 'stopped';
          race.message = 'Race stopped by operator';
        }
        return { ok: true, compute: structuredClone(demoCompute) } as T;
      }
      if (action === 'keep_alive') {
        const rt = demoCompute.colab.runtimes.find((r) => r.id === args.runtimeId);
        if (rt) {
          rt.keepAliveEnabled = !rt.keepAliveEnabled;
          rt.uptimeSec = (rt.uptimeSec ?? 0) + 15;
        }
        return { ok: true, compute: structuredClone(demoCompute) } as T;
      }
      if (action === 'refresh_token') {
        const rt = demoCompute.colab.runtimes.find((r) => r.id === args.runtimeId);
        if (rt) {
          rt.expiresAt = new Date(Date.now() + 6 * 3600_000).toISOString();
        }
        return { ok: true, message: 'Refreshed runtime proxy token', compute: structuredClone(demoCompute) } as T;
      }
      if (action === 'snooze') {
        const rt = demoCompute.colab.runtimes.find((r) => r.id === args.runtimeId);
        if (rt) {
          rt.status = rt.status === 'snoozed' ? 'running' : 'snoozed';
        }
        return { ok: true, compute: structuredClone(demoCompute) } as T;
      }
      if (action === 'stop_runtime') {
        demoCompute.colab.runtimes = demoCompute.colab.runtimes.filter((r) => r.id !== args.runtimeId);
        return { ok: true, compute: structuredClone(demoCompute) } as T;
      }
      return { ok: true, compute: structuredClone(demoCompute) } as T;
    }

    case 'app_studio_requests': {
      const action = String(args.action ?? 'list');
      if (action === 'cancel') {
        const id = String(args.id ?? '');
        const req = demoRequests.requests.find((r) => r.id === id);
        if (req) req.status = 'cancelled';
        const task = demoRequests.tasks.find((t) => t.id === id);
        if (task) task.status = 'cancelled';
      }
      return structuredClone(demoRequests) as T;
    }

    case 'app_studio_assets': {
      const action = String(args.action ?? 'list');
      if (action === 'upload') {
        const name = String(args.name ?? `Asset-${Date.now().toString().slice(-4)}.png`);
        const kind = (args.kind as AssetsData['assets'][number]['kind']) || 'image';
        demoAssets.assets.unshift({
          id: `asset-${Date.now().toString().slice(-5)}`,
          name,
          kind,
          mimeType: kind === 'image' || kind === 'ref' ? 'image/svg+xml' : 'application/octet-stream',
          sizeBytes: 1_240_000,
          url: makeSvgPreview(name.slice(0, 18), `Demo ${kind.toUpperCase()} Uploaded`),
          path: `library/uploads/${name}`,
          tags: ['demo', kind],
          createdAt: nowIso(),
        });
        demoAssets.storage.itemsCount += 1;
      } else if (action === 'delete') {
        const id = String(args.id ?? '');
        demoAssets.assets = demoAssets.assets.filter((a) => a.id !== id);
      } else if (action === 'scan_loras') {
        const id = `lora-${Date.now().toString().slice(-4)}`;
        if (!demoAssets.loras.some((l) => l.filename === 'obvpm_dolly_smooth_v3.safetensors')) {
          demoAssets.loras.push({
            id,
            name: 'OBVPM Dolly Smooth V3',
            filename: 'obvpm_dolly_smooth_v3.safetensors',
            baseModel: 'Wan2.2-14B',
            sizeMb: 256,
            triggerWords: ['obvpm_dolly', '24fps_stately'],
            status: 'indexed',
            path: 'models/loras/obvpm_dolly_smooth_v3.safetensors',
          });
        }
      } else if (action === 'cache_cleanup') {
        demoAssets.storage.cacheGb = 0.4;
      } else if (action === 'refpacks_action') {
        const rp = demoAssets.refpacks.find((r) => r.id === args.refpackId);
        if (rp && args.op === 'mark_ready') {
          rp.status = 'ready';
          rp.imageCount = Math.max(rp.imageCount, 6);
          rp.updatedAt = nowIso();
        }
      }
      return structuredClone(demoAssets) as T;
    }

    case 'app_studio_timeline': {
      const action = String(args.action ?? 'list');
      if (args.projectId && demoTimeline.projects.some((p) => p.id === args.projectId)) {
        demoTimeline.activeProjectId = String(args.projectId);
      }
      if (action === 'film_generate_clip') {
        const shot = demoTimeline.shots.find((s) => s.id === args.shotId);
        if (shot) {
          shot.status = 'generated';
          shot.score = 90;
          shot.previewUrl = makeSvgPreview(`SHOT 0${shot.index} • GENERATED`, '15s • Newly Synthesized', '#d2ff00');
        }
      } else if (action === 'film_upscale') {
        const shot = demoTimeline.shots.find((s) => s.id === args.shotId);
        if (shot) {
          shot.status = 'upscaled';
          shot.score = 95;
          shot.previewUrl = makeSvgPreview(`SHOT 0${shot.index} • 2K V2`, 'Upscaled 3.7MP • -18 LUFS', '#34d399');
        }
      } else if (action === 'film_render') {
        demoRequests.requests.unshift({
          id: `req-render-${Date.now().toString().slice(-4)}`,
          product: 'obvpm-timeline-render',
          model: 'Joint-2K-Master',
          status: 'running',
          prompt: `Final cut render for ${demoTimeline.activeProjectId}`,
          progress: 18,
          createdAt: nowIso(),
        });
      } else if (action === 'film_supervision_mutate') {
        if (args.op === 'add' && typeof args.text === 'string' && args.text.trim()) {
          demoTimeline.supervision.unshift({
            id: `sup-${Date.now().toString().slice(-5)}`,
            shotId: args.shotId ? String(args.shotId) : undefined,
            author: 'Director',
            severity: (args.severity as 'note' | 'warn' | 'blocker') || 'note',
            text: args.text.trim(),
            resolved: false,
            createdAt: nowIso(),
          });
        } else if (args.op === 'toggle_resolve') {
          const note = demoTimeline.supervision.find((n) => n.id === args.noteId);
          if (note) note.resolved = !note.resolved;
        }
      }
      return structuredClone(demoTimeline) as T;
    }

    case 'app_studio_workflows': {
      const action = String(args.action ?? 'list');
      if (action === 'run_model') {
        const modelId = String(args.modelId ?? 'wan22-obvpm-fast');
        const policy = String(args.policy ?? 'colab_live');
        demoRequests.requests.unshift({
          id: `req-model-${Date.now().toString().slice(-4)}`,
          product: modelId,
          model: modelId,
          status: policy === 'dry_run' ? 'succeeded' : 'queued',
          prompt: String((args.params as Record<string, unknown> | undefined)?.prompt ?? (args.params as Record<string, unknown> | undefined)?.text ?? `Run ${modelId}`),
          progress: policy === 'dry_run' ? 100 : 0,
          createdAt: nowIso(),
          payload: { policy, ...(args.params as Record<string, unknown> | undefined) },
        });
      } else if (action === 'submit_task') {
        const templateId = String(args.templateId ?? 'tpl-obvpm-extend');
        const policy = String(args.policy ?? 'colab_live');
        demoRequests.tasks.unshift({
          id: `task-${Date.now().toString().slice(-4)}`,
          title: `Workflow ${templateId} (${policy})`,
          kind: 'workflow-template',
          status: policy === 'dry_run' ? 'completed' : 'running',
          progress: policy === 'dry_run' ? 100 : 25,
          backend: policy,
          createdAt: nowIso(),
        });
      } else if (action === 'run_deployment') {
        const dep = demoWorkflows.deployments.find((d) => d.id === args.deploymentId);
        if (dep) {
          dep.status = 'active';
          dep.invocations24h += 1;
        }
      } else if (action === 'delete_deployment') {
        demoWorkflows.deployments = demoWorkflows.deployments.filter((d) => d.id !== args.deploymentId);
      } else if (action === 'create_deployment') {
        const name = String(args.name ?? `dep-${Date.now().toString().slice(-4)}`);
        demoWorkflows.deployments.unshift({
          id: `dep-${Date.now().toString().slice(-4)}`,
          name,
          modelId: String(args.modelId ?? 'wan22-obvpm-fast'),
          status: 'active',
          endpoint: `/api/studio/v1/serverless/${name}`,
          invocations24h: 0,
          p95Ms: 1200,
        });
      }
      return structuredClone(demoWorkflows) as T;
    }

    case 'app_studio_media_preview': {
      const target = String(args.urlOrPath ?? '');
      if (target.startsWith('data:image/')) {
        return { dataUrl: target, mimeType: 'image/svg+xml', bytes: target.length } as T;
      }
      const preview = makeSvgPreview(target.split('/').pop() || 'MEDIA PREVIEW', 'Inline Sandbox Preview');
      return { dataUrl: preview, mimeType: 'image/svg+xml', bytes: preview.length } as T;
    }

    case 'app_studio_settings': {
      const action = String(args.action ?? 'get');
      if (action === 'save') {
        demoSettings = {
          ...demoSettings,
          webBaseUrl: typeof args.webBaseUrl === 'string' ? args.webBaseUrl : demoSettings.webBaseUrl,
          autoRefreshSec: typeof args.autoRefreshSec === 'number' ? args.autoRefreshSec : demoSettings.autoRefreshSec,
          defaultTab: (args.defaultTab as TabId) || demoSettings.defaultTab,
        };
      }
      return structuredClone(demoSettings) as T;
    }

    default:
      return {} as T;
  }
}
