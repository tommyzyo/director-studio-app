/**
 * Authentic sanitized MiniMax-H3 Director Studio catalog shared between
 * the MCP server demo backend and the browser Demo Sandbox.
 *
 * Zero private hosts, usernames, credentials, or internal paths belong here.
 */

export type H3ExecutionPolicy = 'local_gpu' | 'colab_live' | 'dry_run';

export interface H3ModelParamField {
  key: string;
  label: string;
  type: 'text' | 'number' | 'select';
  defaultValue: string | number;
  options?: string[];
}

export interface H3ModelSpec {
  id: string;
  name: string;
  family: string;
  category: 'image' | 'video' | 'audio' | 't2v' | 'i2v' | 't2i' | 'tts' | 'upscale';
  technicalEngine: string;
  defaultBackend: H3ExecutionPolicy;
  vramRequiredGb: number;
  tags: string[];
  backingTemplateId?: string;
  supportsLoras?: boolean;
  description: string;
  paramsSchema: H3ModelParamField[];
}

export interface H3ColdStartModelDep {
  role: string;
  filename: string;
  classType: string;
  inManifest: boolean;
}

export interface H3ColdStartCapsule {
  capsuleId: string;
  templateId: string;
  templateName: string;
  family: string;
  targetRuntime: 'colab_cuda_g4' | 'local_rocm';
  baseArchiveName: string;
  bootSec: number;
  weightGb: number;
  preloadProfile: string;
  customNodeClasses: string[];
  models: H3ColdStartModelDep[];
}

export interface H3TemplateSpec {
  id: string;
  name: string;
  category: string;
  family: string;
  description: string;
  stepsCount: number;
  defaultPolicy: H3ExecutionPolicy;
  tags: string[];
  coldStartCapsuleId: string;
  estimatedBootSec: number;
  weightGb: number;
  preloadModelsCount: number;
  targetRuntime: 'colab_cuda_g4' | 'local_rocm';
}

export interface H3DeploymentSpec {
  id: string;
  name: string;
  slug: string;
  modelId: string;
  status: 'active' | 'sleeping' | 'error';
  endpoint: string;
  invocations24h: number;
  p95Ms: number;
  computePolicy: string;
  colabGpuTier: string;
  estimatedVramGb: number;
  modality: 'image' | 'video' | 'audio';
  note: string;
}

export interface H3DirectorCapsuleSpec {
  id: string;
  name: string;
  version: string;
  category: string;
  modality: 'image' | 'video' | 'audio';
  backingTarget: string;
  description: string;
  entryTool: string;
  defaults: Record<string, unknown>;
  parameters: string[];
}

export interface H3ColabPresetSpec {
  id: string;
  name: string;
  gpus: string[];
  description: string;
}

export const H3_COLAB_PRESETS: H3ColabPresetSpec[] = [
  {
    id: 'hybrid_v8d_g4',
    name: 'Hybrid B25-49 / V8d (G4 96G)',
    gpus: ['G4 96G', 'H100 80G'],
    description: '96G 显存主力池，匹配 Hybrid 2X、OBVPM 联合超分与 V8d DualRes 2K 热机胶囊。',
  },
  {
    id: 'teneros_drama_pool',
    name: 'TenEros / Drama V9 (G4/H100/A100)',
    gpus: ['G4 96G', 'H100 80G', 'A100 80G'],
    description: '高显存并发竞速，适合 TenEros-b7 双阶精修、Ref2VA 与连续短剧工程。',
  },
  {
    id: 'voice_cloner_light',
    name: '对白克隆 / 轻量重绘 (A100-40/L4)',
    gpus: ['A100 40G', 'L4 24G', 'T4 16G'],
    description: '低 CCU 消耗，适合 H3 Voice Cloner 与轻量工作流冷启动预热。',
  },
];

export const H3_MODELS: H3ModelSpec[] = [
  {
    id: 'minimax-h3-image/t2i',
    name: '旗舰高清文生图',
    family: 'MiniMax-H3',
    category: 'image',
    technicalEngine: 'MiniMax-H3-Image INT8-ConvRot · Qwen3-VL-32B + Qwen3.5-9B PE',
    defaultBackend: 'local_gpu',
    vramRequiredGb: 22,
    tags: ['文生图', '电影分镜', '2K–4K 超清', '默认主力', '本地直跑'],
    backingTemplateId: 'tpl_minimax_h3_image_t2i',
    supportsLoras: false,
    description: '输入文字描述生成 2K–4K 电影级分镜与场景底图（MiniMax H3），本地 24GB 显卡零费用极速直出。',
    paramsSchema: [
      { key: 'prompt', label: '画面描述词', type: 'text', defaultValue: 'An editorial film frame in a sunlit limestone courtyard, 35mm pastel cinema palette, crisp symmetry.' },
      { key: 'aspect_ratio', label: '画幅比例', type: 'select', defaultValue: '16:9 (Widescreen)', options: ['1:1 (Square)', '2:3 (Portrait Photo)', '3:2 (Photo)', '4:3 (Standard)', '9:16 (Portrait Widescreen)', '16:9 (Widescreen)', '21:9 (Ultrawide)'] },
      { key: 'megapixels', label: '目标分辨率 (MP)', type: 'number', defaultValue: 4 },
      { key: 'steps', label: '采样步数', type: 'number', defaultValue: 6 },
    ],
  },
  {
    id: 'minimax-h3-image/edit',
    name: '多图融合与精修编辑',
    family: 'MiniMax-H3',
    category: 'image',
    technicalEngine: 'MiniMax-H3-Image Edit · Qwen3.5 多模态视觉编辑',
    defaultBackend: 'local_gpu',
    vramRequiredGb: 22,
    tags: ['图像编辑', '多图融合', '换装改景', '首尾帧锁定'],
    backingTemplateId: 'tpl_minimax_h3_image_edit',
    supportsLoras: true,
    description: '基于参考图改光影、换构图、锁定人物一致性，支持多图融合（<Picture 1>..<Picture N>）与视频首尾关键帧定稿。',
    paramsSchema: [
      { key: 'instruction', label: '编辑指令', type: 'text', defaultValue: 'Keep character identity and burgundy jacket from <Picture 1>, shift lighting to rainy neon dusk.' },
      { key: 'target_aspect_ratio', label: '目标画幅', type: 'select', defaultValue: '16:9', options: ['1:1', '3:4', '16:9', '9:16', '2.39:1'] },
      { key: 'megapixels', label: '目标分辨率 (MP)', type: 'number', defaultValue: 4 },
      { key: 'steps', label: '采样步数', type: 'number', defaultValue: 6 },
    ],
  },
  {
    id: 'p-h3-image/8k',
    name: '8K 超清角色定妆照',
    family: 'P-H3-Image',
    category: 'image',
    technicalEngine: 'P-H3-Image W4A8 + RealESRGAN x2plus',
    defaultBackend: 'local_gpu',
    vramRequiredGb: 18,
    tags: ['8K 定妆照', '角色资产', '多角度定妆', '本地直跑'],
    backingTemplateId: 'tpl_ph3_image_8k',
    supportsLoras: false,
    description: '超高解析度人物特写与正交四视图资产生产，本地显卡零算力费输出 7680×4320 8K 影视级成图。',
    paramsSchema: [
      { key: 'prompt', label: '定妆照描述', type: 'text', defaultValue: 'Studio portrait sheet, front and 3/4 turnaround, soft tungsten key light, sharp skin pores.' },
      { key: 'aspect_ratio', label: '画幅比例', type: 'select', defaultValue: '16:9', options: ['1:1', '3:4', '16:9'] },
    ],
  },
  {
    id: 'flux-1/dev-fp8',
    name: 'FLUX 艺术与写实生图',
    family: 'FLUX.1',
    category: 'image',
    technicalEngine: 'FLUX.1-Dev FP8 · 双文本编码器',
    defaultBackend: 'local_gpu',
    vramRequiredGb: 16,
    tags: ['FLUX', '文字排版', '高构图遵循'],
    supportsLoras: true,
    description: '通用高写实/艺术风格文生图底座，精准遵循长提示词与画面文字排版。',
    paramsSchema: [
      { key: 'prompt', label: 'Prompt', type: 'text', defaultValue: 'Minimalist cinema poster typography reading DIRECTOR STUDIO in crisp serif gold foil.' },
      { key: 'steps', label: 'Steps', type: 'number', defaultValue: 20 },
    ],
  },
  {
    id: 'minimax-h3/ultra-selflift',
    name: '极速文生视频（H3 Ultra 6+1 · 本地可跑）',
    family: 'MiniMax-H3 Ultra',
    category: 'video',
    technicalEngine: 'MiniMax-H3 Ultra Unsloth INT8-ConvRot + Sol-Attn 6低+1高 Self-Lift',
    defaultBackend: 'local_gpu',
    vramRequiredGb: 21,
    tags: ['文/图生视频', '24fps 音画', '电影质感', '本地直跑'],
    backingTemplateId: 'tpl_h3_ultra_std',
    supportsLoras: true,
    description: '纯文字极速生成 1080P 24fps 同步音画镜头，轻量 1X VAE 可在本地 24GB 显卡直跑（2X 超清请选 Hybrid 2X）。',
    paramsSchema: [
      { key: 'prompt', label: '视听综合提示词', type: 'text', defaultValue: 'Steadicam medium shot through misty train station hall, footsteps and muffled brass announcements, 24fps.' },
      { key: 'durationSeconds', label: '时长 (s)', type: 'number', defaultValue: 5 },
      { key: 'aspect', label: '画幅', type: 'select', defaultValue: '16:9', options: ['16:9', '9:16', '2.39:1'] },
    ],
  },
  {
    id: 'minimax-h3/fl2va',
    name: '首尾帧起止桥接视频（H3 FL2VA · 运镜过渡）',
    family: 'MiniMax-H3 FL2VA',
    category: 'video',
    technicalEngine: 'MiniMax-H3 FL2VA INT8 + LightX2V Turbo 4-Step',
    defaultBackend: 'local_gpu',
    vramRequiredGb: 21,
    tags: ['首尾帧视频', '运镜过渡', '24fps 音画', '支持 LoRA'],
    backingTemplateId: 'tpl_h3_ultra_std',
    supportsLoras: true,
    description: '传入首帧图与可选尾帧图，生成从起始画面平滑运镜过渡至目标结束画面的 24fps 同步音画视频。',
    paramsSchema: [
      { key: 'prompt', label: '转场运镜提示词', type: 'text', defaultValue: 'Smooth dolly transition from brass elevator doors to warm sunlit hotel atrium.' },
      { key: 'durationSeconds', label: '时长 (s)', type: 'number', defaultValue: 5 },
    ],
  },
  {
    id: 'minimax-h3/ref2va',
    name: '多图原图直传生视频（H3 Ref2VA · 免打RefPack）',
    family: 'MiniMax-H3 Ref2VA',
    category: 'video',
    technicalEngine: 'Minimax-H3 Singularity Ref2VA v1.3 INT8 + Qwen3-VL-32B Heretic',
    defaultBackend: 'colab_live',
    vramRequiredGb: 72,
    tags: ['多角色参考', '原图直传', '同框对白', '连续短剧'],
    backingTemplateId: 'tpl_h3_drama_v9_long',
    supportsLoras: true,
    description: '无需预先打包 RefPack，直接上传 1–3 张原始角色/场景图与可选参考声线即可生成同框音画镜头。',
    paramsSchema: [
      { key: 'prompt', label: '多角色同框剧情', type: 'text', defaultValue: '<Character 1> hands an encrypted brass key across the wooden counter to <Character 2>.' },
      { key: 'durationSeconds', label: '时长 (s)', type: 'number', defaultValue: 6 },
    ],
  },
  {
    id: 'minimax-h3-refpacks/image',
    name: '角色/场景锁定生图',
    family: 'MiniMax-H3 RefPacks',
    category: 'image',
    technicalEngine: 'MiniMax-H3 RefPacks Image · BExplainsRefPackToH3',
    defaultBackend: 'local_gpu',
    vramRequiredGb: 22,
    tags: ['角色锁定', '场景包生图', '一致性定妆', '本地直跑'],
    supportsLoras: true,
    description: '挂载人物与场景参考包，稳定输出一致定妆帧（支持 <Character N>、<Outfit N>、<Location N> 标签）。',
    paramsSchema: [
      { key: 'prompt', label: '锁定生图描述', type: 'text', defaultValue: '<Character 1> in <Outfit 1> standing at <Location 1> under tungsten desk practicals.' },
      { key: 'aspect_ratio', label: '画幅', type: 'select', defaultValue: '16:9', options: ['16:9', '9:16', '1:1'] },
    ],
  },
  {
    id: 'minimax-h3-refpacks/video',
    name: '多机位锁人锁景对谈引擎',
    family: 'MiniMax-H3 RefPacks',
    category: 'video',
    technicalEngine: 'MiniMax-H3 RefPacks Video · Dual-Angle Lock',
    defaultBackend: 'local_gpu',
    vramRequiredGb: 22,
    tags: ['多人对谈', '多机位锁景', '角色+声线锁定', '原生音画'],
    supportsLoras: true,
    description: '基于人物+机位参考包的多人对谈原生音画生成，自动锁定人物五官、服装、场景机位与伴随声线。',
    paramsSchema: [
      { key: 'prompt', label: '对谈与机位切换描述', type: 'text', defaultValue: 'Two-shot coffee bar dialogue, warm amber key, subtle head nods and natural pauses.' },
      { key: 'durationSeconds', label: '时长 (s)', type: 'number', defaultValue: 8 },
    ],
  },
  {
    id: 'minimax-h3/henge-d-swap',
    name: '真人动作复刻与换角',
    family: 'Henge-D 1.5x',
    category: 'video',
    technicalEngine: 'Henge-D 1.5x · SAM3.1 全帧追踪 + RefMod',
    defaultBackend: 'local_gpu',
    vramRequiredGb: 22,
    tags: ['动作复刻', '角色替换', '原声保留', '本地直跑'],
    backingTemplateId: 'tpl_h3_openjutsu_long',
    supportsLoras: true,
    description: '复刻参考视频表演与运镜，替换为目标角色同时完整保留原片动作与原声音轨。',
    paramsSchema: [
      { key: 'prompt', label: '换角目标设定', type: 'text', defaultValue: 'Preserve reference blocking and hand choreography while swapping actor wardrobe cleanly.' },
      { key: 'durationSeconds', label: '时长 (s)', type: 'number', defaultValue: 6 },
    ],
  },
  {
    id: 'minimax-h3/avatar-speech',
    name: '数字人长口播视频',
    family: 'MiniMax-H3 Avatar',
    category: 'video',
    technicalEngine: 'Unsloth Ref2VA + Self-Lift 2x + H3NativeStreamDecode',
    defaultBackend: 'local_gpu',
    vramRequiredGb: 22,
    tags: ['数字人长口播', '长音频驱动', '自然微表情', '本地直跑'],
    backingTemplateId: 'tpl_h3_avatar_speech_long',
    supportsLoras: true,
    description: '长时间稳定口播视频，持续对口型与微表情，支持直接对接干声长音频一镜直出。',
    paramsSchema: [
      { key: 'prompt', label: '口播表演指令', type: 'text', defaultValue: 'Calm studio presenter maintaining direct eye contact with subtle shoulder breath cadence.' },
      { key: 'durationSeconds', label: '时长 (s)', type: 'number', defaultValue: 12 },
    ],
  },
  {
    id: 'postprocess/2k-dlss-nr',
    name: '成片 2K 精修降噪',
    family: 'Postprocess V2',
    category: 'video',
    technicalEngine: 'Rank-384 2K Refiner (σ=0.8) + nvngx_dlssnr 降噪',
    defaultBackend: 'local_gpu',
    vramRequiredGb: 22,
    tags: ['2K 精修', '画质降噪', '成片母带', '本地直跑'],
    backingTemplateId: 'tpl_post_2k_nr',
    supportsLoras: false,
    description: '成片后处理去噪、锐化与影院质感修复，对低清样片执行皮肤织物纹理重建并保留原声。',
    paramsSchema: [
      { key: 'sigma', label: 'Refine Sigma', type: 'number', defaultValue: 0.8 },
      { key: 'nr', label: 'NR 降噪强度', type: 'number', defaultValue: 1.0 },
    ],
  },
  {
    id: 'minimax-h3/open-regenerate-2k-ic',
    name: '云端 2K 音画二次重绘',
    family: 'Open-H3-IC',
    category: 'video',
    technicalEngine: 'Open-H3-Regenerate-2K-IC · Kijai Rank-21 + FastVAE V2',
    defaultBackend: 'colab_live',
    vramRequiredGb: 48,
    tags: ['云端 2K 重绘', '肤质精修', '高显存专属'],
    backingTemplateId: 'tpl_open_h3_regen_2k_ic',
    supportsLoras: true,
    description: '高显存云端 3 步极速重绘，提升人物肤质、织物与动态清晰度，自动保持原音画同步。',
    paramsSchema: [
      { key: 'denoise', label: '重绘幅度 (denoise)', type: 'number', defaultValue: 0.22 },
      { key: 'targetMp', label: '目标像素 (MP)', type: 'number', defaultValue: 3.7 },
    ],
  },
  {
    id: 'minimax-h3-obvpm/generate',
    name: '非线性镜头续写与桥接（OBVPM）',
    family: 'OBVPM Timeline',
    category: 'video',
    technicalEngine: 'OBVPM Timeline · Hybrid B25-49 (.mctx / .cond) 非线性潜空间',
    defaultBackend: 'local_gpu',
    vramRequiredGb: 22,
    tags: ['OBVPM', '镜头续写', '双镜桥接', '时间轴分镜'],
    backingTemplateId: 'tpl_minimax_h3_obvpm_generate',
    supportsLoras: true,
    description: 'MiniMax-H3 OBVPM 时间轴分镜非线性局部重绘、向后续写、向前补全与双端桥接，自动归档 .mctx / .cond 潜空间母带。',
    paramsSchema: [
      { key: 'mode', label: '续写模式', type: 'select', defaultValue: 'extend', options: ['generate', 'extend', 'prepend', 'bridge', 'loop'] },
      { key: 'prompt', label: '镜头视听提示词', type: 'text', defaultValue: 'Continue lateral dolly down rain-slicked arcade while retaining previous jacket lighting.' },
      { key: 'durationSeconds', label: '时长 (s)', type: 'number', defaultValue: 5 },
    ],
  },
  {
    id: 'minimax-h3-obvpm/upscale',
    name: '全片联合高清重绘（OBVPM）',
    family: 'OBVPM Timeline',
    category: 'video',
    technicalEngine: 'OBVPM Timeline · Hybrid B25-49 3D 潜空间联合超分',
    defaultBackend: 'colab_live',
    vramRequiredGb: 48,
    tags: ['OBVPM', '全片高清重绘', '影调统一', '完片自动停机', '云端 G4 专属'],
    backingTemplateId: 'tpl_minimax_h3_obvpm_upscale',
    supportsLoras: false,
    description: '面向 OBVPM 时间轴多镜头序列的云端 3D 潜空间联合超分与影调统一，默认 2K 高清交付并在完片后自动停机。',
    paramsSchema: [
      { key: 'preset', label: '超分预设', type: 'select', defaultValue: 'upscale_regen_2k_ic_fast', options: ['upscale_regen_2k_ic_fast', 'upscale_cinema_2k_fast', 'upscale_refine_10step'] },
      { key: 'targetMp', label: '目标像素 (MP)', type: 'number', defaultValue: 3.7 },
    ],
  },
  {
    id: 'ace-step/1.5-turbo',
    name: 'AI 原创配乐与歌曲',
    family: 'ACE-Step 1.5',
    category: 'audio',
    technicalEngine: 'ACE-Step 1.5 Turbo · 本地直出立体声母带',
    defaultBackend: 'local_gpu',
    vramRequiredGb: 10,
    tags: ['原创配乐', '背景音乐', '人声歌曲', '本地直跑'],
    supportsLoras: false,
    description: '生成贴合影片氛围的原创配乐与人声歌曲，本地零费用输出高音质 MP3 / WAV。',
    paramsSchema: [
      { key: 'prompt', label: '曲风与编曲描述', type: 'text', defaultValue: 'Pizzicato strings, muted bassoon, playful mystery underscore at 108 BPM.' },
      { key: 'durationSeconds', label: '时长 (s)', type: 'number', defaultValue: 30 },
    ],
  },
  {
    id: 'voxcpm2/ultimate-clone',
    name: '高保真角色声线克隆',
    family: 'VoxCPM2',
    category: 'audio',
    technicalEngine: 'VoxCPM2 48kHz Zero-Shot Voice Cloning',
    defaultBackend: 'local_gpu',
    vramRequiredGb: 8,
    tags: ['声音克隆', '48kHz 干声', '自然对白', '本地直跑'],
    supportsLoras: false,
    description: '3–5 秒干声样本克隆自然活人感 48kHz 语音，支持自动识别参考文字稿与情感语调复刻。',
    paramsSchema: [
      { key: 'text', label: '合成台词', type: 'text', defaultValue: '今天外头风大，记得把领子扣好再出门。' },
      { key: 'lufsTarget', label: '响度目标 (LUFS)', type: 'number', defaultValue: -18 },
    ],
  },
  {
    id: 'workflow/v8d-refpacks-dualres-2k',
    name: '多机位锁人锁景对谈精编（V8d DualRes 2K）',
    family: 'Hybrid B25-49 V8d',
    category: 'video',
    technicalEngine: 'Hybrid B25-49 RefPacks DualRes 2K · 2X Detail VAE (2688×1536)',
    defaultBackend: 'colab_live',
    vramRequiredGb: 48,
    tags: ['经典场景工作流', 'V8d RefPacks', 'DualRes 2K', 'G4 热机就绪', '多参考锁角', '+LoRA'],
    backingTemplateId: 'tpl_8e935428e9',
    supportsLoras: true,
    description: '面向多角色短剧/对谈场次的标准化成片工作流：锁定角色音容与固定机位，2X Detail VAE 直出 2688×1536 超清音画视频。',
    paramsSchema: [
      { key: 'prompt', label: '分场剧情与对白', type: 'text', defaultValue: '<Character 1> and <Character 2> exchange files across the tea table, locked two-shot framing.' },
      { key: 'durationSeconds', label: '时长 (s)', type: 'number', defaultValue: 10 },
    ],
  },
  {
    id: 'workflow/hybrid-selflift-2x',
    name: '旗舰音画全能生成（Hybrid 2X 超清）',
    family: 'Hybrid B25-49 SelfLift',
    category: 'video',
    technicalEngine: 'Hybrid B25-49 INT8 + DMAD 4-Step + SelfLift V2 + 2X Detail VAE',
    defaultBackend: 'colab_live',
    vramRequiredGb: 48,
    tags: ['核心主力', 'Hybrid B25-49', '2X Detail VAE', 'G4 热机就绪', '文/图/多参考', '+LoRA'],
    backingTemplateId: 'tpl_h3_hybrid_selflift_2x',
    supportsLoras: true,
    description: '统一支撑文生音画、首尾帧锁定与多主体参考声线的旗舰 2X 锐化引擎，与云端 G4 热机冷启动胶囊权重 100% 匹配。',
    paramsSchema: [
      { key: 'prompt', label: '集成视听提示词 (Integrated Multimodal)', type: 'text', defaultValue: 'Raindrops tap on an antique brass window frame as footsteps approach along the corridor.' },
      { key: 'durationSeconds', label: '时长 (s)', type: 'number', defaultValue: 6 },
      { key: 'aspect', label: '画幅', type: 'select', defaultValue: '16:9', options: ['16:9', '9:16', '2.39:1'] },
    ],
  },
  {
    id: 'workflow/vlog-onetake-dualres-2x',
    name: '一镜到底口播与走路 Vlog（DualRes 续接）',
    family: 'Hybrid B25-49 Vlog',
    category: 'video',
    technicalEngine: 'Hybrid B25-49 SelfLift V2 + 2X Detail VAE · 22帧重叠续接',
    defaultBackend: 'colab_live',
    vramRequiredGb: 48,
    tags: ['Vlog 一镜到底', 'DualRes', 'G4 热机就绪', '竖屏口播', '+LoRA'],
    backingTemplateId: 'tpl_h3_hybrid_vlog_continue_2x',
    supportsLoras: true,
    description: '围绕 8MP+ 高分辨人像锚点生成连续手持跟拍/定点口播长视频片段，原生支持 22 帧尾帧重叠与自然呼吸韵律。',
    paramsSchema: [
      { key: 'prompt', label: '行播分段描述', type: 'text', defaultValue: 'Handheld daylight street walk-and-talk, conversational eye contact, calm ambient city wash.' },
      { key: 'durationSeconds', label: '时长 (s)', type: 'number', defaultValue: 8 },
      { key: 'aspect', label: '画幅', type: 'select', defaultValue: '9:16', options: ['9:16', '16:9'] },
    ],
  },
  {
    id: 'postprocess/relayvsr',
    name: 'RelayVSR 1步视频 2x/4x 超分',
    family: 'RelayVSR',
    category: 'video',
    technicalEngine: 'RelayVSR Single-Step Video Super-Resolution (2x / 4x)',
    defaultBackend: 'local_gpu',
    vramRequiredGb: 16,
    tags: ['RelayVSR', '视频超分', '2x/4x 放大', '本地 0 CCU'],
    supportsLoras: false,
    description: '极速单步视频超分辨率放大并直通原声，支持 2x 与 4x 倍率与细节锐度调节；本地显卡零算力费直跑。',
    paramsSchema: [
      { key: 'scale', label: '放大倍率', type: 'select', defaultValue: '2x', options: ['2x', '4x'] },
      { key: 'sharpness', label: '锐度', type: 'number', defaultValue: 0.7 },
    ],
  },
  {
    id: 'postprocess/true2k-refiner-4step',
    name: '4步极速真 2K 细节精修',
    family: 'True2K Refiner',
    category: 'video',
    technicalEngine: '4-Step True 2K Joint Refiner + Source Audio Lock',
    defaultBackend: 'colab_live',
    vramRequiredGb: 48,
    tags: ['2K 重绘', '4步极速', '保留原声', '+LoRA'],
    supportsLoras: true,
    description: '以仅 4 步采样联合参考人物照重绘细节并锁定源音轨，把 720p/768p 成片升维为 2K 质感画面。',
    paramsSchema: [
      { key: 'steps', label: '采样步数', type: 'number', defaultValue: 4 },
      { key: 'denoise', label: '降噪系数', type: 'number', defaultValue: 0.2 },
    ],
  },
  {
    id: 'workflow/teneros-b7-2pass',
    name: 'TenEros-b7 极速双阶音画视频',
    family: 'TenEros-b7 BF16',
    category: 'video',
    technicalEngine: '10Eros_Max_h3_8stepTURBO_beta7 · Sol-Attn + SageAttention 2-Pass',
    defaultBackend: 'colab_live',
    vramRequiredGb: 48,
    tags: ['TenEros β7', '双阶采样', '实验引擎', '+LoRA'],
    backingTemplateId: 'tpl_h3_erosmax_2pass',
    supportsLoras: true,
    description: '支持首尾帧 (FL2V) 与双人参考 (Ref2VA) 的双阶段升维极速管线：先低分锁定运动，再二阶段精绘高频纹理与声画同步。',
    paramsSchema: [
      { key: 'prompt', label: '双阶视频描述', type: 'text', defaultValue: 'Wide establishing tracking shot moving cleanly into medium close-up with crystal dialogue.' },
      { key: 'durationSeconds', label: '时长 (s)', type: 'number', defaultValue: 10 },
    ],
  },
  {
    id: 'audio/h3-native-voice-cloner',
    name: 'H3 原生对白与声音合成',
    family: 'MiniMax-H3 Audio',
    category: 'audio',
    technicalEngine: 'Hybrid B25-49 共用底模 · Native 32kHz Audio Latent Cloner',
    defaultBackend: 'colab_live',
    vramRequiredGb: 24,
    tags: ['原生配音', '对白克隆', 'G4 热机就绪', '音频引擎'],
    backingTemplateId: 'tpl_h3_voice_cloner_dialogue',
    supportsLoras: false,
    description: '使用 Hybrid H3 原生音频潜空间合成纯净对白或环境声效，与 G4 热机权重完全兼容，零重载复用主底模。',
    paramsSchema: [
      { key: 'text', label: '场景对白词', type: 'text', defaultValue: '先把行李放在走廊尽头，五点钟我们准时对表。' },
      { key: 'ambiance', label: '空间声学氛围', type: 'text', defaultValue: 'Quiet parquet lobby with subtle distant wall clock tick' },
    ],
  },
];

export const H3_COLD_START_CAPSULES: H3ColdStartCapsule[] = [
  {
    capsuleId: 'cap_tpl_h3_hybrid_selflift_2x',
    templateId: 'tpl_h3_hybrid_selflift_2x',
    templateName: '云端全能音画生成引擎（多模式）',
    family: 'minimax_h3',
    targetRuntime: 'colab_cuda_g4',
    baseArchiveName: 'comfyui_cuda_capsule_v1.tar.gz',
    bootSec: 96,
    weightGb: 51.0,
    preloadProfile: 'ten_eros',
    customNodeClasses: [
      'ModelAttentionBackend',
      'BlockSparseAttention',
      'SelfLiftAvatarH3Sampler',
      'MiniMaxH3VAEDecodeFast',
      'LTXVSeparateAVLatent',
    ],
    models: [
      { role: 'unet', filename: 'minimax_h3_hybrid_fl2va_ref2va_b25-49-int8.safetensors', classType: 'UNETLoader', inManifest: true },
      { role: 'lora', filename: 'dmad_minimax_h3_4step_full_critic_comfyui.safetensors', classType: 'LoraLoaderModelOnly', inManifest: true },
      { role: 'lora', filename: 'realism_people_fal.safetensors', classType: 'LoraLoaderModelOnly', inManifest: false },
      { role: 'clip', filename: 'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors', classType: 'CLIPLoader', inManifest: true },
      { role: 'vae', filename: 'minimax_h3_video_vae_fp16.safetensors', classType: 'VAELoader', inManifest: true },
      { role: 'vae', filename: 'minimax_h3_audio_vae_fp32.safetensors', classType: 'VAELoader', inManifest: true },
      { role: 'vae', filename: 'MiniMax-H3-X2-Detail-v1.safetensors', classType: 'VAELoader', inManifest: true },
      { role: 'upscaler', filename: 'minimax_h3_latent_upscaler_3d_fp16_V2.safetensors', classType: 'SelfLiftAvatarH3Sampler', inManifest: true },
    ],
  },
  {
    capsuleId: 'cap_tpl_8e935428e9',
    templateId: 'tpl_8e935428e9',
    templateName: '标准长视频主力引擎（双分 2K）',
    family: 'minimax_h3',
    targetRuntime: 'colab_cuda_g4',
    baseArchiveName: 'comfyui_cuda_capsule_v1.tar.gz',
    bootSec: 133,
    weightGb: 71.5,
    preloadProfile: 'ten_eros',
    customNodeClasses: [
      'BExplainsLoadRefPacksReferences',
      'BExplainsRefPackToH3',
      'H3LongSpeechCheckpointSaveDualRes',
      'SelfLiftAvatarH3Sampler',
      'MiniMaxH3VAEDecodeFast',
    ],
    models: [
      { role: 'unet', filename: 'minimax_h3_hybrid_fl2va_ref2va_b25-49-int8.safetensors', classType: 'UNETLoader', inManifest: true },
      { role: 'clip', filename: 'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors', classType: 'CLIPLoader', inManifest: true },
      { role: 'vae', filename: 'minimax_h3_video_vae_fp16.safetensors', classType: 'VAELoader', inManifest: true },
      { role: 'vae', filename: 'minimax_h3_audio_vae_fp32.safetensors', classType: 'VAELoader', inManifest: true },
      { role: 'vae', filename: 'MiniMax-H3-X2-Detail-v1.safetensors', classType: 'VAELoader', inManifest: true },
      { role: 'lora', filename: 'dmad_minimax_h3_4step_full_critic_comfyui.safetensors', classType: 'LoraLoaderModelOnly', inManifest: true },
      { role: 'lora', filename: 'realism_people_fal.safetensors', classType: 'LoraLoaderModelOnly', inManifest: false },
      { role: 'upscaler', filename: 'minimax_h3_latent_upscaler_3d_fp16_V2.safetensors', classType: 'SelfLiftAvatarH3Sampler', inManifest: true },
      { role: 'refpack', filename: 'scene.references.safetensors', classType: 'BExplainsLoadRefPacksReferences', inManifest: false },
    ],
  },
  {
    capsuleId: 'cap_tpl_h3_hybrid_vlog_continue_2x',
    templateId: 'tpl_h3_hybrid_vlog_continue_2x',
    templateName: '单人一镜到底行播引擎',
    family: 'minimax_h3',
    targetRuntime: 'colab_cuda_g4',
    baseArchiveName: 'comfyui_cuda_capsule_v1.tar.gz',
    bootSec: 96,
    weightGb: 51.0,
    preloadProfile: 'ten_eros',
    customNodeClasses: [
      'H3LongSpeechSelfLiftBoundary',
      'SelfLiftAvatarH3Sampler',
      'MiniMaxH3ContexMasterAudioMaskedAV',
      'MiniMaxH3VAEDecodeFast',
    ],
    models: [
      { role: 'unet', filename: 'minimax_h3_hybrid_fl2va_ref2va_b25-49-int8.safetensors', classType: 'UNETLoader', inManifest: true },
      { role: 'lora', filename: 'dmad_minimax_h3_4step_full_critic_comfyui.safetensors', classType: 'LoraLoaderModelOnly', inManifest: true },
      { role: 'lora', filename: 'realism_people_fal.safetensors', classType: 'LoraLoaderModelOnly', inManifest: false },
      { role: 'clip', filename: 'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors', classType: 'CLIPLoader', inManifest: true },
      { role: 'vae', filename: 'minimax_h3_video_vae_fp16.safetensors', classType: 'VAELoader', inManifest: true },
      { role: 'vae', filename: 'minimax_h3_audio_vae_fp32.safetensors', classType: 'VAELoader', inManifest: true },
      { role: 'vae', filename: 'MiniMax-H3-X2-Detail-v1.safetensors', classType: 'VAELoader', inManifest: true },
      { role: 'upscaler', filename: 'minimax_h3_latent_upscaler_3d_fp16_V2.safetensors', classType: 'SelfLiftAvatarH3Sampler', inManifest: true },
    ],
  },
  {
    capsuleId: 'cap_tpl_minimax_h3_obvpm_generate',
    templateId: 'tpl_minimax_h3_obvpm_generate',
    templateName: '非线性镜头续写与桥接',
    family: 'minimax_h3',
    targetRuntime: 'local_rocm',
    baseArchiveName: 'software-fixtures.tar.gz',
    bootSec: 117,
    weightGb: 51.8,
    preloadProfile: 'obvpm_local',
    customNodeClasses: [
      'MiniMaxH3AddGuide',
      'H3LivePreview',
      'OBVPMContextArchive',
    ],
    models: [
      { role: 'unet', filename: 'minimax_h3_hybrid_fl2va_ref2va_b25-49-int8.safetensors', classType: 'UNETLoader', inManifest: true },
      { role: 'clip', filename: 'qwen3vl_32b_minimax_h3_int8_convrot.safetensors', classType: 'CLIPLoader', inManifest: true },
      { role: 'vae', filename: 'minimax_h3_video_vae_int8_convrot.safetensors', classType: 'VAELoader', inManifest: false },
      { role: 'vae', filename: 'minimax_h3_audio_vae_fp32.safetensors', classType: 'VAELoader', inManifest: true },
      { role: 'lora', filename: 'minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors', classType: 'LoraLoaderModelOnly', inManifest: false },
      { role: 'vae', filename: 'taeh3.safetensors', classType: 'H3LivePreview', inManifest: false },
    ],
  },
  {
    capsuleId: 'cap_tpl_minimax_h3_obvpm_upscale',
    templateId: 'tpl_minimax_h3_obvpm_upscale',
    templateName: '全片联合高清重绘',
    family: 'minimax_h3',
    targetRuntime: 'colab_cuda_g4',
    baseArchiveName: 'comfyui_cuda_capsule_v1.tar.gz',
    bootSec: 87,
    weightGb: 29.3,
    preloadProfile: 'obvpm_upscale',
    customNodeClasses: [
      'MinimaxH3LatentUpscaler3D',
      'H3LivePreview',
      'OBVPMJointSequenceRefine',
    ],
    models: [
      { role: 'unet', filename: 'minimax_h3_hybrid_fl2va_ref2va_b25-49-int8.safetensors', classType: 'UNETLoader', inManifest: true },
      { role: 'vae', filename: 'minimax_h3_video_vae_fp16.safetensors', classType: 'VAELoader', inManifest: true },
      { role: 'vae', filename: 'minimax_h3_audio_vae_fp32.safetensors', classType: 'VAELoader', inManifest: true },
      { role: 'lora', filename: 'minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors', classType: 'LoraLoaderModelOnly', inManifest: false },
      { role: 'vae', filename: 'taeh3.safetensors', classType: 'H3LivePreview', inManifest: false },
      { role: 'upscaler', filename: 'minimax_h3_latent_upscaler_3d_conv_v1_fp16.safetensors', classType: 'MinimaxH3LatentUpscaler3D', inManifest: false },
    ],
  },
  {
    capsuleId: 'cap_tpl_h3_obvpm_timeline_ui',
    templateId: 'tpl_h3_obvpm_timeline_ui',
    templateName: '时间轴高级节点画布（专家模式）',
    family: 'minimax_h3',
    targetRuntime: 'local_rocm',
    baseArchiveName: 'software-fixtures.tar.gz',
    bootSec: 108,
    weightGb: 45.0,
    preloadProfile: 'obvpm_timeline',
    customNodeClasses: [
      'H3LivePreview',
      'MiniMaxH3TurboLoRA',
      'MiniMaxH3SigmaShift',
    ],
    models: [
      { role: 'vae', filename: 'taeh3.safetensors', classType: 'H3LivePreview', inManifest: false },
      { role: 'unet', filename: 'minimax_h3_hybrid_fl2va_ref2va_b25-49-int8.safetensors', classType: 'UNETLoader', inManifest: true },
      { role: 'clip', filename: 'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors', classType: 'CLIPLoader', inManifest: true },
      { role: 'vae', filename: 'minimax_h3_video_vae_fp16.safetensors', classType: 'VAELoader', inManifest: true },
      { role: 'vae', filename: 'minimax_h3_audio_vae_fp32.safetensors', classType: 'VAELoader', inManifest: true },
      { role: 'lora', filename: 'minimax_h3_fl2v_turbo_4step_v1.0_768p_comfyui_bf16.safetensors', classType: 'LoraLoaderModelOnly', inManifest: false },
      { role: 'lora', filename: 'minimax_h3_turbo_v4_step600_ema_pruned_comfyui.safetensors', classType: 'MiniMaxH3TurboLoRA', inManifest: false },
    ],
  },
  {
    capsuleId: 'cap_tpl_open_h3_regen_2k_ic',
    templateId: 'tpl_open_h3_regen_2k_ic',
    templateName: '云端 2K 音画二次重绘',
    family: 'minimax_h3',
    targetRuntime: 'colab_cuda_g4',
    baseArchiveName: 'comfyui_cuda_capsule_v1.tar.gz',
    bootSec: 138,
    weightGb: 45.2,
    preloadProfile: 'open_h3_ic',
    customNodeClasses: [
      'LatentUpscaleModelLoader',
      'MiniMaxH3VAEDecodeFast',
      'H3SigmaRefiner',
    ],
    models: [
      { role: 'vae', filename: 'minimax_h3_video_vae_fp16.safetensors', classType: 'VAELoader', inManifest: true },
      { role: 'vae', filename: 'fast_h3_vae_v2_24l.safetensors', classType: 'VAELoader', inManifest: false },
      { role: 'clip', filename: 'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors', classType: 'CLIPLoader', inManifest: true },
      { role: 'unet', filename: 'minimax_h3_ref2va_pruned_int8_convrot.safetensors', classType: 'UNETLoader', inManifest: false },
      { role: 'lora', filename: 'minimax_h3_hyperflow_8step_v1.0_comfyui_bf16.safetensors', classType: 'LoraLoaderModelOnly', inManifest: false },
      { role: 'lora', filename: 'minimax_h3_lms_v1.0_r64.safetensors', classType: 'LoraLoaderModelOnly', inManifest: false },
      { role: 'lora', filename: 'minimax_h3_open_regenerate_2k_ic_lora_avg_rank_21_bf16.safetensors', classType: 'LoraLoaderModelOnly', inManifest: false },
      { role: 'upscaler', filename: 'minimax_h3_latent_upscaler_3d_conv_v1_bf16.safetensors', classType: 'LatentUpscaleModelLoader', inManifest: false },
    ],
  },
  {
    capsuleId: 'cap_tpl_minimax_h3_image_t2i',
    templateId: 'tpl_minimax_h3_image_t2i',
    templateName: '旗舰高清文生图',
    family: 'minimax_h3',
    targetRuntime: 'local_rocm',
    baseArchiveName: 'software-fixtures.tar.gz',
    bootSec: 93,
    weightGb: 56.6,
    preloadProfile: 'h3_image',
    customNodeClasses: ['MiniMaxH3ImageSampler', 'Qwen35PromptEnhancer'],
    models: [
      { role: 'unet', filename: 'minimax_h3_image_pruned_int8_convrot.safetensors', classType: 'UNETLoader', inManifest: true },
      { role: 'clip', filename: 'qwen3vl_32b_minimax_h3_int8_convrot.safetensors', classType: 'CLIPLoader', inManifest: true },
      { role: 'vae', filename: 'minimax_h3_image_vae_fp16.safetensors', classType: 'VAELoader', inManifest: true },
      { role: 'clip', filename: 'qwen3.5_9b_w4a8_gptq.safetensors', classType: 'CLIPLoader', inManifest: true },
    ],
  },
  {
    capsuleId: 'cap_tpl_minimax_h3_image_edit',
    templateId: 'tpl_minimax_h3_image_edit',
    templateName: '多图融合与精修编辑',
    family: 'minimax_h3',
    targetRuntime: 'local_rocm',
    baseArchiveName: 'software-fixtures.tar.gz',
    bootSec: 93,
    weightGb: 56.6,
    preloadProfile: 'h3_image',
    customNodeClasses: ['MiniMaxH3ImageEditSampler', 'Qwen35PromptEnhancer'],
    models: [
      { role: 'unet', filename: 'minimax_h3_image_pruned_int8_convrot.safetensors', classType: 'UNETLoader', inManifest: true },
      { role: 'clip', filename: 'qwen3vl_32b_minimax_h3_int8_convrot.safetensors', classType: 'CLIPLoader', inManifest: true },
      { role: 'vae', filename: 'minimax_h3_image_vae_fp16.safetensors', classType: 'VAELoader', inManifest: true },
      { role: 'clip', filename: 'qwen3.5_9b_w4a8_gptq.safetensors', classType: 'CLIPLoader', inManifest: true },
    ],
  },
  {
    capsuleId: 'cap_tpl_ph3_image_8k',
    templateId: 'tpl_ph3_image_8k',
    templateName: '8K 超清角色定妆照',
    family: 'minimax_h3',
    targetRuntime: 'local_rocm',
    baseArchiveName: 'software-fixtures.tar.gz',
    bootSec: 89,
    weightGb: 31.2,
    preloadProfile: 'ph3_8k',
    customNodeClasses: ['ImageUpscaleWithModel', 'PH3ImageSampler'],
    models: [
      { role: 'unet', filename: 'p-h3-image_w4a8.safetensors', classType: 'UNETLoader', inManifest: false },
      { role: 'clip', filename: 'p-h3-image_text_encoder_w4a8.safetensors', classType: 'CLIPLoader', inManifest: false },
      { role: 'vae', filename: 'p-h3-image_vae_int8_convrot.safetensors', classType: 'VAELoader', inManifest: false },
    ],
  },
  {
    capsuleId: 'cap_tpl_h3_ultra_std',
    templateId: 'tpl_h3_ultra_std',
    templateName: '电影级文/图生视频（标准流）',
    family: 'minimax_h3',
    targetRuntime: 'colab_cuda_g4',
    baseArchiveName: 'comfyui_cuda_capsule_v1.tar.gz',
    bootSec: 134,
    weightGb: 34.4,
    preloadProfile: 'ten_eros',
    customNodeClasses: ['SelfLiftAvatarH3Sampler', 'BlockSparseAttention'],
    models: [
      { role: 'unet', filename: 'MiniMax-H3-Unsloth-FL2VA-INT8-ConvRot-Comfy.safetensors', classType: 'UNETLoader', inManifest: false },
      { role: 'clip', filename: 'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors', classType: 'CLIPLoader', inManifest: true },
      { role: 'vae', filename: 'minimax_h3_video_vae_fp16.safetensors', classType: 'VAELoader', inManifest: true },
      { role: 'vae', filename: 'minimax_h3_audio_vae_fp32.safetensors', classType: 'VAELoader', inManifest: true },
      { role: 'lora', filename: 'realism_people_fal.safetensors', classType: 'LoraLoaderModelOnly', inManifest: false },
      { role: 'lora', filename: 'minimax_h3_fl2v_lightx2v_turbo_4step_v0.1_comfy.safetensors', classType: 'LoraLoaderModelOnly', inManifest: false },
      { role: 'upscaler', filename: 'minimax_h3_latent_upscaler_3d_fp16_V2.safetensors', classType: 'SelfLiftAvatarH3Sampler', inManifest: true },
    ],
  },
  {
    capsuleId: 'cap_tpl_h3_drama_v9_long',
    templateId: 'tpl_h3_drama_v9_long',
    templateName: '多角色连续短剧引擎',
    family: 'minimax_h3',
    targetRuntime: 'colab_cuda_g4',
    baseArchiveName: 'comfyui_cuda_capsule_v1.tar.gz',
    bootSec: 144,
    weightGb: 35.0,
    preloadProfile: 'drama_v9',
    customNodeClasses: ['BunnyH3ConditioningBridge', 'Ref2VAContinuityLock'],
    models: [
      { role: 'unet', filename: 'Minimax-h3_Singularity_ref2va_Pruned_v1.3_int8.safetensors', classType: 'UNETLoader', inManifest: false },
      { role: 'lora', filename: 'h3-realism-people-t2v-i2v-r2v.safetensors', classType: 'LoraLoaderModelOnly', inManifest: false },
      { role: 'lora', filename: 'minimax-h3-facial-realism-closeup-cp2000.safetensors', classType: 'LoraLoaderModelOnly', inManifest: false },
      { role: 'lora', filename: 'minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors', classType: 'LoraLoaderModelOnly', inManifest: false },
      { role: 'clip', filename: 'qwen3vl_32b_heretic_minimax_h3_nvfp4.safetensors', classType: 'CLIPLoader', inManifest: false },
      { role: 'vae', filename: 'minimax_h3_video_vae_fp16.safetensors', classType: 'VAELoader', inManifest: true },
      { role: 'vae', filename: 'minimax_h3_audio_vae_fp32.safetensors', classType: 'VAELoader', inManifest: true },
      { role: 'lora', filename: 'BUNNY_H3_ActionLogic_Bridge_V2.safetensors', classType: 'BunnyH3ConditioningBridge', inManifest: false },
    ],
  },
  {
    capsuleId: 'cap_tpl_h3_openjutsu_long',
    templateId: 'tpl_h3_openjutsu_long',
    templateName: '真人动作复刻与换角',
    family: 'minimax_h3',
    targetRuntime: 'colab_cuda_g4',
    baseArchiveName: 'comfyui_cuda_capsule_v1.tar.gz',
    bootSec: 171,
    weightGb: 54.9,
    preloadProfile: 'henge_d',
    customNodeClasses: ['H3TrackedGuidePrepare', 'H3HengeSelfLiftSampler'],
    models: [
      { role: 'unet', filename: 'minimax_h3_ref2va_pruned_int8_convrot.safetensors', classType: 'UNETLoader', inManifest: false },
      { role: 'lora', filename: 'minimax_h3_dmd_ref2va_8step_turbo_pruned.safetensors', classType: 'LoraLoaderModelOnly', inManifest: false },
      { role: 'clip', filename: 'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors', classType: 'CLIPLoader', inManifest: true },
      { role: 'vae', filename: 'minimax_h3_video_vae_fp16.safetensors', classType: 'VAELoader', inManifest: true },
      { role: 'vae', filename: 'minimax_h3_audio_vae_fp32.safetensors', classType: 'VAELoader', inManifest: true },
      { role: 'lora', filename: 'minimax_h3_character_swap_v1.1_ref2va_fro.safetensors', classType: 'LoraLoaderModelOnly', inManifest: false },
      { role: 'tracker', filename: 'sam3.1_multiplex_fp16.safetensors', classType: 'H3TrackedGuidePrepare', inManifest: false },
      { role: 'upscaler', filename: 'minimax_h3_latent_upscaler_3d_fp16_V2.safetensors', classType: 'H3HengeSelfLiftSampler', inManifest: true },
    ],
  },
  {
    capsuleId: 'cap_tpl_h3_avatar_speech_long',
    templateId: 'tpl_h3_avatar_speech_long',
    templateName: '数字人长口播视频',
    family: 'minimax_h3',
    targetRuntime: 'colab_cuda_g4',
    baseArchiveName: 'comfyui_cuda_capsule_v1.tar.gz',
    bootSec: 134,
    weightGb: 34.4,
    preloadProfile: 'avatar_speech',
    customNodeClasses: ['SelfLiftAvatarH3Sampler', 'H3NativeStreamDecode'],
    models: [
      { role: 'unet', filename: 'MiniMax-H3-Unsloth-Ref2VA-INT8-ConvRot-Comfy.safetensors', classType: 'UNETLoader', inManifest: false },
      { role: 'clip', filename: 'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors', classType: 'CLIPLoader', inManifest: true },
      { role: 'vae', filename: 'minimax_h3_video_vae_fp16.safetensors', classType: 'VAELoader', inManifest: true },
      { role: 'vae', filename: 'minimax_h3_audio_vae_fp32.safetensors', classType: 'VAELoader', inManifest: true },
      { role: 'upscaler', filename: 'minimax_h3_latent_upscaler_3d_fp16_V2.safetensors', classType: 'SelfLiftAvatarH3Sampler', inManifest: true },
      { role: 'lora', filename: 'minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors', classType: 'LoraLoaderModelOnly', inManifest: false },
      { role: 'lora', filename: 'realism_people_fal.safetensors', classType: 'LoraLoaderModelOnly', inManifest: false },
    ],
  },
  {
    capsuleId: 'cap_tpl_post_2k_nr',
    templateId: 'tpl_post_2k_nr',
    templateName: '成片 2K 精修降噪',
    family: 'minimax_h3',
    targetRuntime: 'colab_cuda_g4',
    baseArchiveName: 'comfyui_cuda_capsule_v1.tar.gz',
    bootSec: 166,
    weightGb: 36.3,
    preloadProfile: 'post_2k_nr',
    customNodeClasses: ['OpenH3RegenUpscale', 'H3AtomicRefinerLoras'],
    models: [
      { role: 'unet', filename: 'minimax_h3_fl2va_pruned_int8_convrot.safetensors', classType: 'UNETLoader', inManifest: false },
      { role: 'vae', filename: 'minimax_h3_video_vae_fp16.safetensors', classType: 'VAELoader', inManifest: true },
      { role: 'vae', filename: 'minimax_h3_audio_vae_fp32.safetensors', classType: 'VAELoader', inManifest: true },
      { role: 'upscaler', filename: 'minimax_h3_latent_upscaler_3d_fp16_V2.safetensors', classType: 'OpenH3RegenUpscale', inManifest: true },
      { role: 'lora', filename: 'minimax_h3_open_regenerate_2k_refiner_rank_384_bf16.safetensors', classType: 'H3AtomicRefinerLoras', inManifest: false },
      { role: 'lora', filename: 'minimax_h3_lms_v1.0_r64.safetensors', classType: 'H3AtomicRefinerLoras', inManifest: false },
      { role: 'clip', filename: 'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors', classType: 'CLIPLoader', inManifest: true },
    ],
  },
  {
    capsuleId: 'cap_tpl_h3_voice_cloner_dialogue',
    templateId: 'tpl_h3_voice_cloner_dialogue',
    templateName: '场景化对白语音克隆生成器',
    family: 'minimax_h3',
    targetRuntime: 'colab_cuda_g4',
    baseArchiveName: 'comfyui_cuda_capsule_v1.tar.gz',
    bootSec: 74,
    weightGb: 42.5,
    preloadProfile: 'voice_cloner',
    customNodeClasses: ['LTXVSeparateAVLatent', 'MiniMaxH3ContexMasterAudioMaskedAV'],
    models: [
      { role: 'unet', filename: 'minimax_h3_hybrid_fl2va_ref2va_b25-49-int8.safetensors', classType: 'UNETLoader', inManifest: true },
      { role: 'clip', filename: 'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors', classType: 'CLIPLoader', inManifest: true },
      { role: 'vae', filename: 'minimax_h3_video_vae_fp16.safetensors', classType: 'VAELoader', inManifest: true },
      { role: 'vae', filename: 'minimax_h3_audio_vae_fp32.safetensors', classType: 'VAELoader', inManifest: true },
    ],
  },
  {
    capsuleId: 'cap_tpl_h3_erosmax_ref2va',
    templateId: 'tpl_h3_erosmax_ref2va',
    templateName: '双角色高精音画对谈（二遍精修）',
    family: 'minimax_h3',
    targetRuntime: 'colab_cuda_g4',
    baseArchiveName: 'comfyui_cuda_capsule_v1.tar.gz',
    bootSec: 112,
    weightGb: 33.1,
    preloadProfile: 'ten_eros',
    customNodeClasses: ['H3TenErosSpatialLift', 'ModelAttentionBackend'],
    models: [
      { role: 'unet', filename: '10Eros_Max_h3_8stepTURBO_beta7.safetensors', classType: 'UNETLoader', inManifest: false },
      { role: 'clip', filename: 'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors', classType: 'CLIPLoader', inManifest: true },
      { role: 'vae', filename: 'minimax_h3_video_vae_fp16.safetensors', classType: 'VAELoader', inManifest: true },
      { role: 'vae', filename: 'minimax_h3_audio_vae_fp32.safetensors', classType: 'VAELoader', inManifest: true },
      { role: 'upscaler', filename: 'minimax_h3_latent_upscaler_3d_fp16_V2.safetensors', classType: 'H3TenErosSpatialLift', inManifest: true },
    ],
  },
  {
    capsuleId: 'cap_tpl_h3_erosmax_2pass',
    templateId: 'tpl_h3_erosmax_2pass',
    templateName: '电影级首尾帧过渡生成（高精双遍）',
    family: 'minimax_h3',
    targetRuntime: 'colab_cuda_g4',
    baseArchiveName: 'comfyui_cuda_capsule_v1.tar.gz',
    bootSec: 112,
    weightGb: 33.1,
    preloadProfile: 'ten_eros',
    customNodeClasses: ['H3TenErosSpatialLift', 'BlockSparseAttention'],
    models: [
      { role: 'unet', filename: '10Eros_Max_h3_8stepTURBO_beta7.safetensors', classType: 'UNETLoader', inManifest: false },
      { role: 'clip', filename: 'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors', classType: 'CLIPLoader', inManifest: true },
      { role: 'vae', filename: 'minimax_h3_video_vae_fp16.safetensors', classType: 'VAELoader', inManifest: true },
      { role: 'vae', filename: 'minimax_h3_audio_vae_fp32.safetensors', classType: 'VAELoader', inManifest: true },
      { role: 'upscaler', filename: 'minimax_h3_latent_upscaler_3d_fp16_V2.safetensors', classType: 'H3TenErosSpatialLift', inManifest: true },
    ],
  },
  {
    capsuleId: 'cap_tpl_e4be12be81',
    templateId: 'tpl_e4be12be81',
    templateName: '高清晰度单镜锐化放大画布',
    family: 'minimax_h3',
    targetRuntime: 'colab_cuda_g4',
    baseArchiveName: 'comfyui_cuda_capsule_v1.tar.gz',
    bootSec: 96,
    weightGb: 51.6,
    preloadProfile: 'hybrid_2x_single',
    customNodeClasses: ['SelfLiftAvatarH3Sampler', 'ModelPreviewOverrideKJ'],
    models: [
      { role: 'unet', filename: 'minimax_h3_hybrid_fl2va_ref2va_b25-49-int8.safetensors', classType: 'UNETLoader', inManifest: true },
      { role: 'clip', filename: 'qwen3vl_32b_minimax_h3_bf16.safetensors', classType: 'CLIPLoader', inManifest: true },
      { role: 'vae', filename: 'minimax_h3_video_vae_fp16.safetensors', classType: 'VAELoader', inManifest: true },
      { role: 'vae', filename: 'minimax_h3_audio_vae_fp32.safetensors', classType: 'VAELoader', inManifest: true },
      { role: 'vae', filename: 'MiniMax-H3-X2-Detail-v1.safetensors', classType: 'VAELoader', inManifest: true },
      { role: 'lora', filename: 'minimax_h3_dmad_4step_full_critic_rank128_bf16.safetensors', classType: 'LoraLoaderModelOnly', inManifest: true },
      { role: 'upscaler', filename: 'minimax_h3_latent_upscaler_3d_fp16_V2.safetensors', classType: 'SelfLiftAvatarH3Sampler', inManifest: true },
      { role: 'vae', filename: 'taeh3.safetensors', classType: 'ModelPreviewOverrideKJ', inManifest: false },
    ],
  },
];

export const H3_TEMPLATES: H3TemplateSpec[] = H3_COLD_START_CAPSULES.map((cap): H3TemplateSpec => {
  const summaries: Record<string, { category: string; description: string; stepsCount: number; tags: string[] }> = {
    tpl_h3_hybrid_selflift_2x: {
      category: 'Hybrid B25-49 · 全能生成',
      description: '单引擎统一支持文生音画、首尾帧过渡、多角色参考锁定，以及首尾帧+多音色混合导演模式，原生输出 2K 锐化音画成片。',
      stepsCount: 16,
      tags: ['云端 GPU 专属', '全能生成引擎', '首尾帧+多参考', '2K 锐化直出', 'Hybrid B25-49'],
    },
    tpl_8e935428e9: {
      category: 'V8d · 长视频主力',
      description: '面向多场景、多人对谈与一镜到底主力生产引擎：支持 RefPacks 多人物/机位锁定、DualRes 2K 直出与 4K 超分交付母带。',
      stepsCount: 18,
      tags: ['标准长视频主力', '多人对谈/Vlog', '2K->4K 超分链路', '参考包兼容', 'V8d 固化'],
    },
    tpl_h3_hybrid_vlog_continue_2x: {
      category: 'Hybrid B25-49 · 行播 Vlog',
      description: '专为长时间手持自拍走动口播 Vlog 打造的零硬切自动续播流：支持 22 帧尾帧重叠锚定与 9:16/16:9 双倍精修直出。',
      stepsCount: 14,
      tags: ['云端 GPU 专属', '一镜到底 Vlog', '自动续播', '长工作流', 'Hybrid B25-49'],
    },
    tpl_minimax_h3_obvpm_generate: {
      category: 'OBVPM Timeline · 分镜生成',
      description: 'MiniMax-H3 OBVPM 时间轴非线性单镜生成、向后/向前无缝续写、两镜过渡桥接与首尾循环引擎（.mctx / .cond 潜空间母带）。',
      stepsCount: 14,
      tags: ['非线性续写', '镜头桥接', '潜空间母带', '双端兼容', 'OBVPM Timeline'],
    },
    tpl_minimax_h3_obvpm_upscale: {
      category: 'OBVPM Timeline · 联合超分',
      description: '面向 OBVPM 时间轴多镜头序列的云端 3D 潜空间联合超分与影调统一重绘，完片自动停机释放显卡。',
      stepsCount: 12,
      tags: ['云端 GPU 专属', '全序列联合超分', '影调统一', '完片自动停机', 'OBVPM Timeline'],
    },
    tpl_h3_obvpm_timeline_ui: {
      category: 'OBVPM Timeline · 专家画布',
      description: '保留完整可视化节点连接与预设面板的高级专业画布，适合技术导演打开节点图进行参数微调并连接本地推理节点。',
      stepsCount: 22,
      tags: ['高级节点画布', '专家模式', '本地直跑', '长工作流', 'OBVPM Timeline'],
    },
    tpl_open_h3_regen_2k_ic: {
      category: 'Open-H3-IC · 2K 二次重绘',
      description: '面向 >=40GB 高显存云端 GPU 的三步极速质感二次重绘：提升肤质、织物与动态清晰度，保持原音画同步。',
      stepsCount: 11,
      tags: ['云端 >=40GB 专属', '2K 二次重绘', '肤质细节提升', 'Open-H3-IC'],
    },
    tpl_minimax_h3_image_t2i: {
      category: 'MiniMax-H3-Image · 文生图',
      description: '输入文字描述生成 2K–4K（4MP–16MP）电影级分镜与场景底图，内置 Qwen3.5-9B 智能提示词增强。',
      stepsCount: 6,
      tags: ['旗舰文生图', '2K-4K 高清', '提示词增强', '双端兼容', 'MiniMax-H3-Image'],
    },
    tpl_minimax_h3_image_edit: {
      category: 'MiniMax-H3-Image · 多图编辑',
      description: '基于参考图修改光影氛围、更换服装道具、调整构图或局部重绘，稳定锁定人物外貌一致性。',
      stepsCount: 6,
      tags: ['多图编辑', '锁脸精修', '换装改景', '双端兼容', 'MiniMax-H3-Image'],
    },
    tpl_ph3_image_8k: {
      category: 'P-H3-Image · 8K 定妆',
      description: '超高解析度人物定妆与四视图资产生产：直出 8.4MP 原生质感特写并放大交付 7680×4320 8K PNG。',
      stepsCount: 8,
      tags: ['8K 定妆照', '角色四视图', '超高解析度', '本地直跑', 'P-H3-Image'],
    },
    tpl_h3_ultra_std: {
      category: 'MiniMax-H3 Ultra · 标准流',
      description: '本地工作站主力短视频创作流：输入文字或参考图，直出 24fps 电影质感 1080P/2K 音画同步镜头。',
      stepsCount: 10,
      tags: ['文/图生视频', '24fps 音画同步', '标准短视频', '本地直跑', 'MiniMax-H3 Ultra'],
    },
    tpl_h3_drama_v9_long: {
      category: 'Drama V9 · 连续短剧',
      description: '面向双角色连续剧情与对白演出的长工作流，支持角色形象锚点与声线锁定、多段连镜无缝延续动作。',
      stepsCount: 16,
      tags: ['多角色短剧', '连续叙事', '音色锚点', '云端 GPU 专属', 'Drama V9'],
    },
    tpl_h3_openjutsu_long: {
      category: 'Henge-D 1.5x · 动作复刻',
      description: 'SAM3.1 全帧追踪参考视频中的人物位移与表演，保持运镜与原声同时无缝替换目标人物。',
      stepsCount: 15,
      tags: ['动作复刻', '角色替换', '原声保留', '本地直跑', 'Henge-D'],
    },
    tpl_h3_avatar_speech_long: {
      category: 'Avatar · 长口播视频',
      description: '挂载人物参考照与长段对白干声，流式无接缝超长解码输出精准对口型微表情长口播成片。',
      stepsCount: 12,
      tags: ['数字人长口播', '精准对口型', '流式解码', '本地直跑', '长工作流'],
    },
    tpl_post_2k_nr: {
      category: 'Postprocess · 2K 精修降噪',
      description: 'Rank-384 2K Refiner (σ=0.8) + nvngx_dlssnr 时域降噪母带处理，保留原音轨并交付 2K 影院质感成片。',
      stepsCount: 8,
      tags: ['2K 精修', '成片降噪', '画质修复', '本地直跑', '长工作流'],
    },
    tpl_h3_voice_cloner_dialogue: {
      category: 'H3 Voice Cloner · 场景对白',
      description: '与主视频引擎共享底座的场景化对白生成器，输出带真实空间声学感的 32kHz 立体声对白干声。',
      stepsCount: 7,
      tags: ['云端 GPU 专属', '对白声音克隆', '环境情绪语音', '零重载复用', 'H3 Voice Cloner'],
    },
    tpl_h3_erosmax_ref2va: {
      category: 'TenEros-b7 · 双角色对谈',
      description: 'TenEros-b7 BF16 双角色多参考高精对谈生成：绑定两位演员形象与独立声线，两分钟直出 10 秒 1344×768 成片。',
      stepsCount: 12,
      tags: ['云端 GPU 专属', '双角色对白', '音色锁定', '10s 标准流', 'TenEros-b7'],
    },
    tpl_h3_erosmax_2pass: {
      category: 'TenEros-b7 · 首尾帧双遍',
      description: 'TenEros-b7 BF16 + Sol-Attn + SageAttention 两阶段精修直出 10 秒 24fps 同步音画首尾帧过渡镜头。',
      stepsCount: 12,
      tags: ['云端 GPU 专属', '首尾帧生视频', '高精双遍', '10s 音画同步', 'TenEros-b7'],
    },
    tpl_e4be12be81: {
      category: 'Hybrid B25-49 · 单镜锐化',
      description: '单镜高清晰度创作与 2X Detail VAE 双倍锐化放大画布，适配云端高显存精细调参验证。',
      stepsCount: 14,
      tags: ['高清晰度单镜', '双倍锐化放大', '个人工作流', '云端适配'],
    },
  };
  const meta = summaries[cap.templateId] ?? {
    category: 'MiniMax-H3 Workflow',
    description: cap.templateName,
    stepsCount: 10,
    tags: [cap.family],
  };
  return {
    id: cap.templateId,
    name: cap.templateName,
    category: meta.category,
    family: cap.family,
    description: meta.description,
    stepsCount: meta.stepsCount,
    defaultPolicy: cap.targetRuntime === 'colab_cuda_g4' ? 'colab_live' : 'local_gpu',
    tags: meta.tags,
    coldStartCapsuleId: cap.capsuleId,
    estimatedBootSec: cap.bootSec,
    weightGb: cap.weightGb,
    preloadModelsCount: cap.models.length,
    targetRuntime: cap.targetRuntime,
  };
});

export const H3_DEPLOYMENTS: H3DeploymentSpec[] = [
  {
    id: 'dep_d75459206b13',
    name: 'Hybrid B25-49 SelfLift 2X 全能生产端点',
    slug: 'hybrid-b25-49-selflift-2x-prod',
    modelId: 'tpl_h3_hybrid_selflift_2x',
    status: 'active',
    endpoint: '/api/studio/v1/deployments/dep_d75459206b13/inference',
    invocations24h: 48,
    p95Ms: 38400,
    computePolicy: 'colab_tier',
    colabGpuTier: 'G4',
    estimatedVramGb: 62,
    modality: 'video',
    note: 'Colab G4 单一全能 Hybrid B25-49 生产端点（单 API 通吃 T2VA / I2V / FL2V / Ref2VA / 首尾帧+参考音色混合）。',
  },
  {
    id: 'dep_2e71c686598f',
    name: 'MiniMax-H3-Image Edit Prod (Local + Colab G4)',
    slug: 'minimax-h3-image-edit-prod',
    modelId: 'tpl_minimax_h3_image_edit',
    status: 'active',
    endpoint: '/api/studio/v1/deployments/dep_2e71c686598f/inference',
    invocations24h: 126,
    p95Ms: 8400,
    computePolicy: 'local_first_overflow_colab',
    colabGpuTier: 'G4',
    estimatedVramGb: 22,
    modality: 'image',
    note: 'MiniMax-H3-Image 多模态编辑固化端点（含 Qwen3.5-9B PE 增强与 4MP 等比约束），优先本地 RX 7900 XTX 零费执行。',
  },
  {
    id: 'dep_302ad2164d23',
    name: 'MiniMax-H3-Image T2I Prod (Local + Colab G4)',
    slug: 'minimax-h3-image-t2i-prod',
    modelId: 'tpl_minimax_h3_image_t2i',
    status: 'active',
    endpoint: '/api/studio/v1/deployments/dep_302ad2164d23/inference',
    invocations24h: 214,
    p95Ms: 7200,
    computePolicy: 'local_first_overflow_colab',
    colabGpuTier: 'G4',
    estimatedVramGb: 22,
    modality: 'image',
    note: 'MiniMax-H3-Image 4MP-16MP 文生图固化端点，忙时或超显存自动切换 Colab G4。',
  },
  {
    id: 'dep_7fc7b96f9953',
    name: 'TenEros-b7 Ref2VA 10s Production API',
    slug: 'teneros-b7-ref2va-prod',
    modelId: 'tpl_h3_erosmax_ref2va',
    status: 'active',
    endpoint: '/api/studio/v1/deployments/dep_7fc7b96f9953/inference',
    invocations24h: 29,
    p95Ms: 92000,
    computePolicy: 'colab_tier',
    colabGpuTier: 'G4',
    estimatedVramGb: 62,
    modality: 'video',
    note: 'Colab G4 96GB CUDA 多参考音画同步固化端点（双人双音色 2-Pass 1344×768）。',
  },
  {
    id: 'dep_93ff64436800',
    name: 'TenEros-b7 I2V/FL2V 10s Production API',
    slug: 'teneros-b7-i2v-fl2v-prod',
    modelId: 'tpl_h3_erosmax_2pass',
    status: 'active',
    endpoint: '/api/studio/v1/deployments/dep_93ff64436800/inference',
    invocations24h: 19,
    p95Ms: 88000,
    computePolicy: 'colab_tier',
    colabGpuTier: 'G4',
    estimatedVramGb: 62,
    modality: 'video',
    note: 'Colab G4 96GB CUDA 固化端点（HF+GDrive 双通道内存盘直灌 + SageAttention + Sol-Attn）。',
  },
  {
    id: 'dep_e8d6245d994a',
    name: 'Krea2 Turbo Production Workflow',
    slug: 'krea2-turbo-prod',
    modelId: 'tpl_krea2_turbo_std',
    status: 'sleeping',
    endpoint: '/api/studio/v1/deployments/dep_e8d6245d994a/inference',
    invocations24h: 4,
    p95Ms: 3100,
    computePolicy: 'local_first_overflow_colab',
    colabGpuTier: 'G4',
    estimatedVramGb: 14,
    modality: 'image',
    note: '归档兼容 ComfyUI 无服务器端点（优先本地 RX 7900 XTX 0 CCU）。',
  },
  {
    id: 'dep_lora_cdba76dcdf',
    name: 'Krea2 Realism LoRA Serverless',
    slug: 'krea2-realism-lora',
    modelId: 'krea2-realism-lora',
    status: 'sleeping',
    endpoint: '/api/studio/v1/deployments/dep_lora_cdba76dcdf/inference',
    invocations24h: 2,
    p95Ms: 3400,
    computePolicy: 'local_first_overflow_colab',
    colabGpuTier: 'G4',
    estimatedVramGb: 14,
    modality: 'image',
    note: '免写工作流专属 LoRA 无服务器端点。',
  },
];

export const H3_DIRECTOR_CAPSULES: H3DirectorCapsuleSpec[] = [
  {
    id: 'image.generate',
    name: 'MiniMax H3 Image · 文生图胶囊',
    version: '1.0.0',
    category: 'image',
    modality: 'image',
    backingTarget: 'minimax-h3-image/t2i',
    description: '基于 MiniMax-H3-Image (Qwen3-VL-32B + PE Qwen3.5-9B + FP16 VAE) 生成 4MP 写实定妆/空镜/关键帧图像。',
    entryTool: 'minimax-h3-image/t2i',
    defaults: { aspect_ratio: '1:1 (Square)', megapixels: 4, steps: 6, enable_pe: true, snapMultiple: 32 },
    parameters: ['prompt', 'enable_pe', 'aspect_ratio', 'megapixels', 'width', 'height', 'steps', 'seed', 'loras'],
  },
  {
    id: 'image.edit',
    name: 'MiniMax H3 Image · 多图锚定编辑胶囊',
    version: '1.0.0',
    category: 'image',
    modality: 'image',
    backingTarget: 'minimax-h3-image/edit',
    description: '支持 `ref_images: string[]` (`<Picture 1>`..`<Picture N>`) 多角色/道具/服装锚定与 32px 对齐尺寸编辑。',
    entryTool: 'minimax-h3-image/edit',
    defaults: { megapixels: 4, steps: 6, enable_pe: true, snapMultiple: 32 },
    parameters: ['prompt', 'instruction', 'ref_images', 'target_aspect_ratio', 'megapixels', 'steps', 'loras'],
  },
  {
    id: 'image.ref_sheet',
    name: 'OBVPM Ref Sheet · 多角度设定拼板胶囊',
    version: '1.0.0',
    category: 'image',
    modality: 'image',
    backingTarget: 'film/ref-sheet',
    description: '将多张人物/服装/场景参考图自动拼合为 32px 对齐白底设定板（Ref Sheet）供单/多参考槽位直连。',
    entryTool: 'film/ref-sheet',
    defaults: { layout: 'row', background: 'white', maxMegapixels: 4 },
    parameters: ['project', 'assets', 'layers', 'layout', 'background', 'maxMegapixels', 'name'],
  },
  {
    id: 'video.clip',
    name: 'Hybrid B25-49 · 分镜/首尾帧/锚定生成胶囊',
    version: '1.0.0',
    category: 'video',
    modality: 'video',
    backingTarget: 'film/generate-clip',
    description: '支持 T2VA、REF2VA、Pin 续拍/桥接与 FL2VA 首尾帧像素锁定（firstFrame / lastFrame + MiniMaxH3AddGuide），内置质检闸门。',
    entryTool: 'film/generate-clip',
    defaults: { mode: 'extend', aspect: '16:9', quality: 'standard', qualityGate: true },
    parameters: ['project', 'branch', 'mode', 'prompt', 'firstFrame', 'lastFrame', 'refImages', 'refAudio', 'preset', 'compute'],
  },
  {
    id: 'video.upscale_sequence',
    name: 'Hybrid B25-49 · 时间轴 3D Latent 超分胶囊',
    version: '1.0.0',
    category: 'video',
    modality: 'video',
    backingTarget: 'film/upscale',
    description: '支持 `upscale_regen_2k_ic_fast`（3步 HyperFlow + FastVAE V2 + -18 LUFS）、`upscale_cinema_2k_fast` 与 `upscale_refine_10step`。',
    entryTool: 'film/upscale',
    defaults: { preset: 'upscale_refine_10step', targetMp: 3.7, denoise: 0.22, compute: 'colab_tier' },
    parameters: ['project', 'branch', 'preset', 'targetMp', 'denoise', 'windowSeconds', 'overlapSeconds', 'masterAudioLoudnorm', 'compute'],
  },
];
