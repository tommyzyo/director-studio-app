import type {
  AssetsData,
  ColdStartState,
  ComputeData,
  MediaPreviewResult,
  OverviewData,
  RequestsData,
  SettingsData,
  TabId,
  TimelineData,
  WorkflowsData,
} from '../types';
import {
  H3_COLAB_PRESETS,
  H3_COLD_START_CAPSULES,
  H3_DEPLOYMENTS,
  H3_DIRECTOR_CAPSULES,
  H3_MODELS,
  H3_TEMPLATES,
  UNIFIED_CAPSULE_TEMPLATE_ID,
} from '../../shared/h3-catalog';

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

const demoColdStart: ColdStartState = {
  activeTemplateId: UNIFIED_CAPSULE_TEMPLATE_ID,
  activeProfile: 'director_all_in_one',
  strategy: 'single_unified_production_capsule',
  capsules: structuredClone(H3_COLD_START_CAPSULES),
};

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
    vramUsedGb: 16.4,
    vramFreeGb: 7.6,
    utilPercent: 58,
    tempC: 60,
    comfyStatus: 'ComfyUI v0.45.5 (运行:1 排队:0)',
    loadedModels: [
      'minimax_h3_image_pruned_int8_convrot.safetensors',
      'minimax_h3_hybrid_fl2va_ref2va_b25-49-int8.safetensors',
      'qwen3vl_32b_minimax_h3_int8_convrot.safetensors',
    ],
  },
  colab: {
    accounts: [
      {
        name: 'colab-ultra-01',
        label: '主力 Colab Ultra',
        tier: 'Colab Enterprise Ultra',
        activeCount: 1,
        maxSlots: 4,
        ccuRemaining: 1811.5,
        status: 'ready',
      },
      {
        name: 'colab-pro-02',
        label: '备用 Colab Ultra',
        tier: 'Colab Enterprise Ultra',
        activeCount: 0,
        maxSlots: 4,
        ccuRemaining: 1475.5,
        status: 'ready',
      },
    ],
    runtimes: [
      {
        id: 'rt-g4-8812',
        account: 'colab-ultra-01',
        gpu: 'G4 96G',
        vramTotalGb: 96,
        vramUsedGb: 51.0,
        ramTotalGb: 128,
        ramUsedGb: 42.6,
        diskTotalGb: 256,
        diskUsedGb: 92.4,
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
        wonRuntimeId: 'rt-g4-demo',
        message: '已抢占 G4 96G 并挂载 comfyui_cuda_capsule_v1.tar.gz + Hybrid 2X 冷启动胶囊',
        startedAt: new Date(Date.now() - 2800_000).toISOString(),
      },
    ],
    presets: structuredClone(H3_COLAB_PRESETS),
  },
  coldStart: demoColdStart,
};

const demoRequests: RequestsData = {
  requests: [
    {
      id: 'req-obvpm-904',
      product: 'obvpm',
      model: 'minimax-h3-obvpm/generate',
      status: 'running',
      prompt: 'OBVPM Timeline · .mctx/.cond 续写 Shot 03 走廊推镜（Hybrid B25-49 INT8）',
      progress: 68,
      durationMs: 42100,
      createdAt: new Date(Date.now() - 90_000).toISOString(),
      payload: { ratio: '2.39:1', templateId: 'tpl_minimax_h3_obvpm_generate', runtime: 'rt-g4-8812' },
    },
    {
      id: 'req-upscale-903',
      product: 'film/upscale',
      model: 'minimax-h3-obvpm/upscale',
      status: 'queued',
      prompt: 'OBVPM 全片 3D 潜空间联合超分（upscale_regen_2k_ic_fast · FastVAE V2 · -18 LUFS）',
      progress: 0,
      createdAt: new Date(Date.now() - 40_000).toISOString(),
      payload: { preset: 'upscale_regen_2k_ic_fast', targetMp: 3.7, masterAudioLoudnorm: true },
    },
    {
      id: 'req-v8d-902',
      product: 'workflow',
      model: 'workflow/v8d-refpacks-dualres-2k',
      status: 'succeeded',
      prompt: 'V8d DualRes 2K 多机位锁人锁景对谈精编（2688×1536 · 2X Detail VAE）',
      progress: 100,
      durationMs: 63800,
      createdAt: new Date(Date.now() - 600_000).toISOString(),
      outputUrl: makeSvgPreview('V8D DUALRES 2K', '2688x1536 • 24fps • Shared-AV'),
      payload: { templateId: 'tpl_8e935428e9', policy: 'colab_live' },
    },
    {
      id: 'req-h3img-901',
      product: 'minimax-h3-image/t2i',
      model: 'minimax-h3-image/t2i',
      status: 'succeeded',
      prompt: '4MP 角色定妆底图（Qwen3.5-9B PE 提示词增强）',
      progress: 100,
      durationMs: 7400,
      createdAt: new Date(Date.now() - 1200_000).toISOString(),
      outputUrl: makeSvgPreview('H3 IMAGE 4MP', '2048x2048 • Qwen3.5 PE'),
      payload: { megapixels: 4, steps: 6, enable_pe: true },
    },
  ],
  tasks: [
    {
      id: 'task-capsule-sync',
      title: '同步 Colab G4 全栈制片统一冷启动胶囊 · tpl_director_studio_unified (76.4 GB)',
      kind: 'cold_start_sync',
      status: 'running',
      progress: 75,
      backend: 'colab_live',
      createdAt: new Date(Date.now() - 55_000).toISOString(),
    },
    {
      id: 'task-qc-10',
      title: 'OBVPM 时间轴 .mctx/.cond 连续性闸门校验',
      kind: 'visual-qc',
      status: 'completed',
      progress: 100,
      backend: 'local_gpu',
      createdAt: new Date(Date.now() - 420_000).toISOString(),
      result: { keyframesAligned: true, audioLufs: -18.0, status: 'PASS' },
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
      id: 'lora-dmad-4step',
      name: 'DMAD 4-Step Full Critic (H3)',
      filename: 'dmad_minimax_h3_4step_full_critic_comfyui.safetensors',
      baseModel: 'MiniMax-H3 Hybrid B25-49',
      sizeMb: 1866,
      triggerWords: ['dmad_4step', 'hybrid_2x'],
      status: 'ready',
      path: 'models/loras/dmad_minimax_h3_4step_full_critic_comfyui.safetensors',
    },
    {
      id: 'lora-open-regen-2k',
      name: 'Open-H3 Regenerate 2K IC Rank-21',
      filename: 'minimax_h3_open_regenerate_2k_ic_lora_avg_rank_21_bf16.safetensors',
      baseModel: 'MiniMax-H3 Ref2VA',
      sizeMb: 428,
      triggerWords: ['open_h3_ic', 'skin_detail_2k'],
      status: 'ready',
      path: 'models/loras/minimax_h3_open_regenerate_2k_ic_lora_avg_rank_21_bf16.safetensors',
    },
    {
      id: 'lora-facial-realism',
      name: 'H3 Facial Realism Close-up CP2000',
      filename: 'minimax-h3-facial-realism-closeup-cp2000.safetensors',
      baseModel: 'MiniMax-H3 Singularity',
      sizeMb: 318,
      triggerWords: ['closeup_skin', 'natural_lighting'],
      status: 'indexed',
      path: 'models/loras/minimax-h3-facial-realism-closeup-cp2000.safetensors',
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
      id: 'proj-obvpm-zibuyu',
      title: '子不语 · OBVPM Hybrid B25-49 连续剧集',
      mode: 'obvpm',
      aspectRatio: '16:9',
      durationSec: 45,
      status: 'in_review',
    },
    {
      id: 'proj-v8d-talk',
      title: '茶室双人对谈 · V8d RefPacks DualRes 2K',
      mode: 'film',
      aspectRatio: '16:9',
      durationSec: 30,
      status: 'in_review',
    },
    {
      id: 'proj-studio-vlog',
      title: 'Hybrid Vlog 一镜到底 · 22帧重叠续接',
      mode: 'vlog',
      aspectRatio: '9:16',
      durationSec: 32,
      status: 'rough_cut',
    },
  ],
  activeProjectId: 'proj-obvpm-zibuyu',
  shots: [
    {
      id: 'shot-01',
      index: 1,
      title: 'OBVPM Pin-01 · 廊檐听雨首镜 (.mctx)',
      mode: 'obvpm',
      status: 'approved',
      durationSec: 15,
      camera: '35mm Steady Lateral · Sol-Attn',
      prompt: 'MiniMax-H3 Hybrid B25-49 生成首镜并保存潜空间 .mctx/.cond，自然雨滴环境音同步',
      dialogue: '五点钟雨停之前，先去把东厢的灯点上。',
      previewUrl: makeSvgPreview('OBVPM SHOT 01 • .MCTX', '15s • Hybrid B25-49 • 2K FastVAE V2', '#34d399'),
      score: 96,
    },
    {
      id: 'shot-02',
      index: 2,
      title: 'OBVPM Pin-02 · 向后续写推门进厅 (Extend)',
      mode: 'obvpm',
      status: 'upscaled',
      durationSec: 15,
      camera: 'OBVPM Extend · 2X Detail VAE',
      prompt: '承接 Shot 01 潜空间上下文无缝推门入厅，Shared-AV 脚步声与木门吱呀声连续',
      dialogue: '屋里的老座钟好像比昨天慢了两分钟。',
      previewUrl: makeSvgPreview('OBVPM SHOT 02 • 2K V2', '15s • 3D Latent Upscale • -18 LUFS', '#d2ff00'),
      score: 93,
    },
    {
      id: 'shot-03',
      index: 3,
      title: 'OBVPM Pin-03 · 换装双镜桥接 (Bridge)',
      mode: 'film',
      status: 'needs_revision',
      durationSec: 15,
      camera: 'FL2VA Bridge · Ref Sheet Locked',
      prompt: '调用 Raincoat Shift RefPack 与 Bridge 模式衔接室内至站台场景',
      dialogue: '站台上那班车可不会等任何人。',
      previewUrl: makeSvgPreview('OBVPM SHOT 03 • BRIDGE', 'Check Raincoat RefPack Wardrobe', '#fbbf24'),
      score: 81,
    },
  ],
  supervision: [
    {
      id: 'sup-1',
      shotId: 'shot-03',
      author: 'Co-Director',
      severity: 'warn',
      text: 'Shot 03 使用 OBVPM Bridge 前需切换 Raincoat Shift RefPack，保持领口徽章与袖口一致。',
      resolved: false,
      createdAt: new Date(Date.now() - 1500_000).toISOString(),
    },
    {
      id: 'sup-2',
      shotId: 'shot-02',
      author: 'Audio QC',
      severity: 'note',
      text: '已启用 -18.0 LUFS 响度归一化，H3 Shared-AV 换气与木门声场连续。',
      resolved: true,
      createdAt: new Date(Date.now() - 3200_000).toISOString(),
    },
  ],
  vlog: {
    segmentsCount: 6,
    paceScore: 92,
    audioLufs: -18.0,
    status: 'cadence-balanced',
  },
};

const demoWorkflows: WorkflowsData = {
  models: structuredClone(H3_MODELS),
  templates: structuredClone(H3_TEMPLATES),
  deployments: structuredClone(H3_DEPLOYMENTS),
  capsules: structuredClone(H3_DIRECTOR_CAPSULES),
  coldStart: demoColdStart,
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
          race.finishedAt = nowIso();
        }
        return { ok: true, compute: structuredClone(demoCompute) } as T;
      }
      if (action === 'race_dismiss') {
        const raceId = typeof args.raceId === 'string' ? args.raceId : '';
        demoCompute.colab.races = raceId
          ? demoCompute.colab.races.filter((r) => r.id !== raceId || r.status === 'racing')
          : demoCompute.colab.races.filter((r) => r.status === 'racing');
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
      if (action === 'activate_capsule') {
        const templateId = String(args.templateId ?? demoColdStart.activeTemplateId);
        const cap = demoColdStart.capsules.find((c) => c.templateId === templateId || c.capsuleId === templateId);
        if (cap) {
          demoColdStart.activeTemplateId = cap.templateId;
          demoColdStart.activeProfile = cap.preloadProfile ?? demoColdStart.activeProfile;
          return {
            ok: true,
            message: `已激活「${cap.templateName}」冷启动胶囊 (${cap.models.length} 项权重 · ${cap.weightGb} GB · ~${cap.bootSec}s)`,
            compute: structuredClone(demoCompute),
          } as T;
        }
        return { ok: false, message: `未找到冷启动胶囊: ${templateId}`, compute: structuredClone(demoCompute) } as T;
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
        const modelId = String(args.modelId ?? 'minimax-h3-obvpm/generate');
        const policy = String(args.policy ?? 'colab_live');
        demoRequests.requests.unshift({
          id: `req-model-${Date.now().toString().slice(-4)}`,
          product: modelId,
          model: modelId,
          status: policy === 'dry_run' ? 'succeeded' : 'queued',
          prompt: String((args.params as Record<string, unknown> | undefined)?.prompt ?? (args.params as Record<string, unknown> | undefined)?.instruction ?? (args.params as Record<string, unknown> | undefined)?.text ?? `Run ${modelId}`),
          progress: policy === 'dry_run' ? 100 : 0,
          createdAt: nowIso(),
          payload: { policy, ...(args.params as Record<string, unknown> | undefined) },
        });
      } else if (action === 'submit_task') {
        const templateId = String(args.templateId ?? 'tpl_minimax_h3_obvpm_generate');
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
          modelId: String(args.modelId ?? 'minimax-h3-obvpm/generate'),
          status: 'active',
          endpoint: `/api/studio/v1/deployments/${name}/inference`,
          invocations24h: 0,
          p95Ms: 1200,
        });
      } else if (action === 'activate_capsule') {
        const templateId = String(args.templateId ?? demoColdStart.activeTemplateId);
        const cap =
          demoColdStart.capsules.find((c) => c.templateId === templateId || c.capsuleId === templateId) ??
          demoColdStart.capsules[0];
        if (cap) {
          demoColdStart.activeTemplateId = cap.templateId;
          demoColdStart.activeProfile = cap.preloadProfile ?? demoColdStart.activeProfile;
        }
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

    case 'app_studio_backends': {
      return {
        ok: true,
        routingPolicy: 'colab_primary',
        pinnedBackendId: null,
        backends: [
          { id: 'colab-cloud', name: 'Google Colab Cloud GPU', kind: 'colab-cloud', enabled: true },
        ],
      } as T;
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
