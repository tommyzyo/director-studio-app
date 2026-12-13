/**
 * Streamlined Unified Director Studio Catalog.
 *
 * Consolidates the entire plugin around ONE single unified Cold-Start Capsule and
 * the 4 active production workflow pillars:
 *  1. Video (OBVPM v5): Hybrid B25-49 + SweetsmileV2 9-Step ManualSigmas + Sol-Attn + RefPacks (image/audio/motion) + 2X Detail-v1 True 2K
 *  2. Image (MiniMax-H3-Image): 4MP T2I + Multi-Image Master Reframe Edit (with Qwen3.5-9B PE)
 *  3. Voice / TTS (VoxCPM2): 48kHz Voice Design, Controllable & Zero-Shot Ultimate Voice Cloning
 *  4. Music / Score (ACE-Step 1.5): Original Film Underscore & Vocal Song Synthesis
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
  pillar?: 'video' | 'image' | 'tts' | 'music' | 'shared';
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

export const UNIFIED_CAPSULE_ID = 'cap_director_studio_unified';
export const UNIFIED_CAPSULE_TEMPLATE_ID = 'tpl_director_studio_unified';

export const H3_COLAB_PRESETS: H3ColabPresetSpec[] = [
  {
    id: 'director_unified_g4',
    name: '全栈制片统一主力池 (G4 96G / H100 / A100 80G)',
    gpus: ['G4 96G', 'H100 80G', 'A100 80G'],
    description: '唯一全能冷启动胶囊热机池：单实例通跑 OBVPM v5 视频与 2× 真 2K 直解、H3 4MP 生图重取景、VoxCPM2 角色配音与 ACE-Step 1.5 配乐。',
  },
  {
    id: 'audio_image_light',
    name: '生图 / 配音 / 配乐轻量池 (A100 40G / L4 24G)',
    gpus: ['A100 40G', 'L4 24G'],
    description: '低 CCU 消耗，适合单独批量跑 4MP 分镜首帧定稿、VoxCPM2 角色干声设计与 ACE-Step 1.5 原创配乐。',
  },
];

/**
 * Single Unified Cold-Start Capsule for the entire Director Studio plugin.
 * Eliminates multi-capsule switching confusion while covering all 4 production pillars.
 */
export const H3_COLD_START_CAPSULES: H3ColdStartCapsule[] = [
  {
    capsuleId: UNIFIED_CAPSULE_ID,
    templateId: UNIFIED_CAPSULE_TEMPLATE_ID,
    templateName: '全栈制片统一冷启动胶囊（OBVPM v5 视频 + H3 生图 + VoxCPM2 配音 + ACE 1.5 配乐）',
    family: 'director_unified_v5',
    targetRuntime: 'colab_cuda_g4',
    baseArchiveName: 'comfyui_cuda_capsule_v1.tar.gz',
    bootSec: 85,
    weightGb: 76.4,
    preloadProfile: 'director_all_in_one',
    customNodeClasses: [
      'H3Timeline',
      'H3MCtxApplyPins',
      'H3TrimAndSaveVideoWithMCtx',
      'H3JointLatent',
      'H3JointRender',
      'H3ResultPreview',
      'H3GWFullAdaLNTurboLoRA',
      'BlockSparseAttention',
      'ManualSigmas',
      'MiniMaxH3AddGuide',
      'BExplainsH3EncodeImages',
      'BExplainsH3EncodeAudio',
      'BExplainsH3EncodeVideo',
      'BExplainsRefPackToH3',
      'MiniMaxH3ImageConditioning',
      'VoxCPM2UltimateClone',
      'TextEncodeAceStepAudio1.5',
      'EmptyAceStep1.5LatentAudio',
      'SaveAudioMP3',
    ],
    models: [
      {
        role: 'unet',
        pillar: 'video',
        filename: 'minimax_h3_hybrid_fl2va_ref2va_b25-49-int8.safetensors',
        classType: 'UNETLoader (OBVPM v5 视频主干)',
        inManifest: true,
      },
      {
        role: 'lora',
        pillar: 'video',
        filename: 'minimax_h3_hybrid_b25_49-SweetsmileV2-bf16_backbone208.safetensors',
        classType: 'H3GWFullAdaLNTurboLoRA (9步 Few-Step 0.90)',
        inManifest: true,
      },
      {
        role: 'clip',
        pillar: 'shared',
        filename: 'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors',
        classType: 'CLIPLoader (视频 + H3 生图共用多模态编码器)',
        inManifest: true,
      },
      {
        role: 'vae',
        pillar: 'video',
        filename: 'minimax_h3_video_vae_fp16.safetensors',
        classType: 'VAELoader (Stage 1 分镜视频 VAE)',
        inManifest: true,
      },
      {
        role: 'vae',
        pillar: 'video',
        filename: 'MiniMax-H3-X2-Detail-v1.safetensors',
        classType: 'VAELoader (Stage 2 2× PixelShuffle 零色斑真 2K 直解)',
        inManifest: true,
      },
      {
        role: 'vae',
        pillar: 'video',
        filename: 'minimax_h3_audio_vae_fp32.safetensors',
        classType: 'VAELoader (48kHz 同步音画联合音频 VAE)',
        inManifest: true,
      },
      {
        role: 'unet',
        pillar: 'image',
        filename: 'minimax_h3_image_pruned_int8_convrot.safetensors',
        classType: 'UNETLoader (4MP 文生图 & Master Reframe 多图编辑)',
        inManifest: true,
      },
      {
        role: 'clip',
        pillar: 'image',
        filename: 'qwen3.5_9b_w4a8_gptq.safetensors',
        classType: 'CLIPLoader (Qwen3.5-9B 生图提示词增强 PE)',
        inManifest: true,
      },
      {
        role: 'vae',
        pillar: 'image',
        filename: 'minimax_h3_image_vae_fp16.safetensors',
        classType: 'VAELoader (H3 高清图像 VAE)',
        inManifest: true,
      },
      {
        role: 'tts',
        pillar: 'tts',
        filename: 'voxcpm2/model.safetensors',
        classType: 'VoxCPM2UltimateClone (48kHz 声音设计与零样本克隆)',
        inManifest: true,
      },
      {
        role: 'ckpt',
        pillar: 'music',
        filename: 'ace_step_1.5_turbo_aio.safetensors',
        classType: 'CheckpointLoaderSimple (ACE-Step 1.5 原创配乐与歌曲)',
        inManifest: true,
      },
    ],
  },
];

export const H3_MODELS: H3ModelSpec[] = [
  {
    id: 'minimax-h3-obvpm/generate',
    name: 'OBVPM v5 多控面分镜生成与潜空间续写',
    family: 'OBVPM v5 Video',
    category: 'video',
    technicalEngine: 'Hybrid B25-49 INT8 + SweetsmileV2 9-Step ManualSigmas + Sol-Attn (τ=1.3) + RefPacks (.mctx/.cond)',
    defaultBackend: 'colab_live',
    vramRequiredGb: 48,
    tags: ['主力视频工作流', 'SweetsmileV2 9步', 'Sol-Attn 零格纹', '角色/声纹/3D运镜包', 'Pin 潜空间续写'],
    backingTemplateId: 'tpl_minimax_h3_obvpm_generate',
    supportsLoras: true,
    description:
      '当前制片任务核心视频引擎：默认 1280×704 (24fps) 配合 SweetsmileV2 9 步 Few-Step Sigma + Sol-Attn 首尾块保护，原生支持首尾帧锚定、多人空间防穿帮 RefPacks、单一开口人声纹与 3D 灰盒运镜轨迹包（cam_*），自动归档 .mctx/.cond 潜空间母带。',
    paramsSchema: [
      {
        key: 'mode',
        label: '镜头关系模式',
        type: 'select',
        defaultValue: 'new',
        options: ['new', 'extend', 'prepend', 'bridge', 'loop'],
      },
      {
        key: 'preset',
        label: '采样预设',
        type: 'select',
        defaultValue: 'sweetsmile_v2_9step_hq',
        options: ['sweetsmile_v2_9step_hq', 'turbo_4step_fast', 'colab_direct_hq'],
      },
      {
        key: 'prompt',
        label: '三拍动态表演与视听提示词',
        type: 'text',
        defaultValue:
          '1913 Shanghai upstairs tea parlor, Rembrandt rainlight chiaroscuro. <Character 1> slides the celadon teacup forward, leans into amber lamplight and speaks calmly in <Audio 1>\'s voice.',
      },
      { key: 'durationSeconds', label: '镜头时长 (s · 5.88s=141帧)', type: 'number', defaultValue: 5.88 },
    ],
  },
  {
    id: 'minimax-h3-obvpm/upscale',
    name: 'OBVPM v5 全片 2× Detail-v1 零色斑真 2K 直解',
    family: 'OBVPM v5 Master',
    category: 'video',
    technicalEngine: 'H3JointLatent + MiniMax-H3-X2-Detail-v1 PixelShuffle 2× Direct 2K (2560×1408 10-bit BT.709)',
    defaultBackend: 'colab_live',
    vramRequiredGb: 48,
    tags: ['Stage 2 2K 母带', 'Detail-v1 2× 直解', '零色斑零幻觉', 'G4 ~3.7分钟', '10-bit BT.709'],
    backingTemplateId: 'tpl_minimax_h3_obvpm_upscale',
    supportsLoras: false,
    description:
      '当前制片任务 Stage 2 默认成片超分：通过 H3JointLatent 无缝合并整条 .mctx 时间轴并跳过二次 UNet 扩散幻觉，直接由 MiniMax-H3-X2-Detail-v1 2× 解出 2560×1408 真 2K 音画同步母带。',
    paramsSchema: [
      {
        key: 'preset',
        label: '2K 超分方案',
        type: 'select',
        defaultValue: 'upscale_detail_vae_2x_clean',
        options: ['upscale_detail_vae_2x_clean', 'upscale_refine_10step'],
      },
      { key: 'crf', label: '母带 CRF (默认 12 准无损)', type: 'number', defaultValue: 12 },
    ],
  },
  {
    id: 'minimax-h3-image/t2i',
    name: 'MiniMax-H3 4MP 旗舰高清文生图',
    family: 'MiniMax-H3-Image',
    category: 'image',
    technicalEngine: 'MiniMax-H3-Image INT8-ConvRot · Qwen3-VL-32B + Qwen3.5-9B PE (2560×1440 4MP)',
    defaultBackend: 'local_gpu',
    vramRequiredGb: 22,
    tags: ['4MP 场景空镜', '角色定妆照', 'Qwen3.5 PE 扩写', '双端兼容'],
    backingTemplateId: 'tpl_minimax_h3_image_t2i',
    supportsLoras: true,
    description:
      '生成 2560×1440 (4MP) 电影级无人空镜场景资产与角色原设定妆照，内置 Qwen3.5-9B 提示词增强，供后续打包 RefPack 与 Master Reframe 重取景。',
    paramsSchema: [
      {
        key: 'prompt',
        label: '画面描述词',
        type: 'text',
        defaultValue:
          '1913 Shanghai Hongkou subterranean brick-vaulted telegraph cipher cellar, oak cipher desk with brass Morse key and green-glass banker lamp, strictly empty room, 35mm Kodak Vision3 500T.',
      },
      {
        key: 'aspect_ratio',
        label: '画幅比例',
        type: 'select',
        defaultValue: '16:9 (Widescreen)',
        options: ['16:9 (Widescreen)', '21:9 (Ultrawide)', '1:1 (Square)', '3:2 (Photo)', '9:16 (Portrait Widescreen)'],
      },
      { key: 'megapixels', label: '目标分辨率 (MP)', type: 'number', defaultValue: 4 },
      { key: 'steps', label: '采样步数', type: 'number', defaultValue: 6 },
    ],
  },
  {
    id: 'minimax-h3-image/edit',
    name: 'MiniMax-H3 多图融合与 Master Reframe 首帧编辑',
    family: 'MiniMax-H3-Image',
    category: 'image',
    technicalEngine: 'MiniMax-H3-Image Multi-Ref Edit · <Picture 1..6> Master Reframe (2560×1440 4MP)',
    defaultBackend: 'local_gpu',
    vramRequiredGb: 22,
    tags: ['Master Reframe', '多图锁人锁景', '空间防穿帮首帧', '道具状态演进'],
    backingTemplateId: 'tpl_minimax_h3_image_edit',
    supportsLoras: true,
    description:
      '基于主宽画 <Picture 1> 与角色定妆图 <Picture 2..N> 执行跨机位切近景、过肩正反打（OTS）与桌面道具状态演进，从根源消除多机位人物消失与轴线穿帮。',
    paramsSchema: [
      {
        key: 'instruction',
        label: '多图重取景 / 编辑指令',
        type: 'text',
        defaultValue:
          'Reframe a dramatic dirty-single OTS medium close-up from master wide <Picture 1>, keeping <Picture 2> sharp at center-left under the green banker lamp and <Picture 3> softly blurred in bottom-right foreground.',
      },
      {
        key: 'target_aspect_ratio',
        label: '目标画幅',
        type: 'select',
        defaultValue: '16:9',
        options: ['16:9', '2.39:1', '1:1', '3:4', '9:16'],
      },
      { key: 'megapixels', label: '目标分辨率 (MP)', type: 'number', defaultValue: 4 },
      { key: 'steps', label: '采样步数', type: 'number', defaultValue: 6 },
    ],
  },
  {
    id: 'voxcpm2/ultimate-clone',
    name: 'VoxCPM2 角色声音设计与零样本声线克隆 (TTS)',
    family: 'VoxCPM2 Audio',
    category: 'audio',
    technicalEngine: 'OpenBMB VoxCPM2 · 48kHz Voice Design / Controllable / Zero-Shot Ultimate Clone',
    defaultBackend: 'local_gpu',
    vramRequiredGb: 8,
    tags: ['角色捏声线', '零样本克隆', '48kHz 纯净干声', '声纹 RefPack 源'],
    backingTemplateId: 'tpl_voxcpm2_tts',
    supportsLoras: false,
    description:
      '支持 voice_design（纯文字描述年龄/腔调捏出原创角色音色）、ultimate（3–5 秒参考音频零样本高保真克隆）与 controllable（情绪语气控制），直出 48kHz WAV 供打包角色 audio 声纹 RefPack。',
    paramsSchema: [
      {
        key: 'text',
        label: '角色台词文本',
        type: 'text',
        defaultValue: '我周铁生打过武昌城，不是租界里拿钱买命的混混。',
      },
      {
        key: 'clone_mode',
        label: '合成模式',
        type: 'select',
        defaultValue: 'voice_design',
        options: ['voice_design', 'ultimate', 'controllable'],
      },
      {
        key: 'control_instruction',
        label: '音色 / 情绪控制描述 (voice_design / controllable)',
        type: 'text',
        defaultValue: '29岁低沉粗砺、带着隐忍傲骨与微弱江淮腔质感的民国退伍炮兵男声，吐字克制沉稳',
      },
      { key: 'cfg_value', label: 'CFG 强度', type: 'number', defaultValue: 2.2 },
      { key: 'inference_timesteps', label: '推理步数', type: 'number', defaultValue: 20 },
    ],
  },
  {
    id: 'ace-step/1.5-turbo',
    name: 'ACE-Step 1.5 Turbo 影视原创配乐与主题曲',
    family: 'ACE-Step 1.5',
    category: 'audio',
    technicalEngine: 'ACE-Step 1.5 Turbo AIO · TextEncodeAceStepAudio1.5 + 8-Step Spectrum Synthesis',
    defaultBackend: 'local_gpu',
    vramRequiredGb: 10,
    tags: ['电影配乐 BGM', '器乐氛围', '人声主题曲', 'BPM/调式可控'],
    backingTemplateId: 'tpl_acestep_15_music',
    supportsLoras: false,
    description:
      '面向影视场次的情绪配乐（Score）与主题歌生成引擎：支持乐器编制/风格 Tags、纯器乐 [instrumental] 或多语种歌词、BPM 与调式精准锁定，8 步极速输出高音质 MP3。',
    paramsSchema: [
      {
        key: 'tags',
        label: '曲风与器乐编制 Tags',
        type: 'text',
        defaultValue: '1913 noir chamber thriller score, solo cello, muted upright piano, tense ticking strings, rainy Shanghai night',
      },
      {
        key: 'lyrics',
        label: '歌词（纯配乐填 [instrumental]）',
        type: 'text',
        defaultValue: '[instrumental]',
      },
      { key: 'duration', label: '时长 (s)', type: 'number', defaultValue: 30 },
      { key: 'bpm', label: 'BPM 速度', type: 'number', defaultValue: 84 },
      { key: 'keyscale', label: '调式 (Key / Scale)', type: 'text', defaultValue: 'D minor' },
    ],
  },
];

const UNIFIED_CAPSULE = H3_COLD_START_CAPSULES[0];

export const H3_TEMPLATES: H3TemplateSpec[] = [
  {
    id: 'tpl_minimax_h3_obvpm_generate',
    name: 'OBVPM v5 多控面分镜生成与潜空间续写',
    category: '① 视频 · OBVPM v5 分镜',
    family: 'OBVPM v5',
    description:
      'SweetsmileV2 9步 Few-Step Sigma + Sol-Attn 零格纹分镜生成：统一支持首尾帧锁定、多人角色/声纹 RefPacks、3D 灰盒运镜轨迹包与 Pin 潜空间无缝续写。',
    stepsCount: 9,
    defaultPolicy: 'colab_live',
    tags: ['OBVPM v5', 'SweetsmileV2 9步', 'Sol-Attn', '.mctx/.cond'],
    coldStartCapsuleId: UNIFIED_CAPSULE.capsuleId,
    estimatedBootSec: UNIFIED_CAPSULE.bootSec,
    weightGb: UNIFIED_CAPSULE.weightGb,
    preloadModelsCount: UNIFIED_CAPSULE.models.length,
    targetRuntime: 'colab_cuda_g4',
  },
  {
    id: 'tpl_minimax_h3_obvpm_upscale',
    name: 'OBVPM v5 2× Detail-v1 零色斑真 2K 联合直解',
    category: '① 视频 · OBVPM v5 2K 母带',
    family: 'OBVPM v5',
    description:
      'H3JointLatent 合并整条 .mctx 时间轴 + MiniMax-H3-X2-Detail-v1 2× PixelShuffle 直出 2560×1408 真 2K 10-bit BT.709 成片母带。',
    stepsCount: 5,
    defaultPolicy: 'colab_live',
    tags: ['2× Detail-v1', '真 2K 直解', '零色斑零幻觉', 'G4 ~3.7分钟'],
    coldStartCapsuleId: UNIFIED_CAPSULE.capsuleId,
    estimatedBootSec: UNIFIED_CAPSULE.bootSec,
    weightGb: UNIFIED_CAPSULE.weightGb,
    preloadModelsCount: UNIFIED_CAPSULE.models.length,
    targetRuntime: 'colab_cuda_g4',
  },
  {
    id: 'tpl_minimax_h3_image_t2i',
    name: 'MiniMax-H3 4MP 场景空镜与角色定妆文生图',
    category: '② 生图 · 4MP 资产定妆',
    family: 'MiniMax-H3-Image',
    description:
      '2560×1440 (4MP) 无人场景空镜与角色服装三视图/定妆照生成，内置 Qwen3.5-9B 提示词扩写。',
    stepsCount: 6,
    defaultPolicy: 'local_gpu',
    tags: ['4MP 文生图', 'Qwen3.5 PE', '场景空镜', '角色定妆'],
    coldStartCapsuleId: UNIFIED_CAPSULE.capsuleId,
    estimatedBootSec: UNIFIED_CAPSULE.bootSec,
    weightGb: UNIFIED_CAPSULE.weightGb,
    preloadModelsCount: UNIFIED_CAPSULE.models.length,
    targetRuntime: 'colab_cuda_g4',
  },
  {
    id: 'tpl_minimax_h3_image_edit',
    name: 'MiniMax-H3 Master Reframe 多图重取景首帧编辑',
    category: '② 生图 · 多图重取景首帧',
    family: 'MiniMax-H3-Image',
    description:
      '以主宽画 <Picture 1> + 角色定妆图 <Picture 2..6> 重取景切近景、过肩镜头（OTS）与道具状态演进，彻底消除跨机位空间穿帮。',
    stepsCount: 6,
    defaultPolicy: 'local_gpu',
    tags: ['Master Reframe', '多图融合', '空间防穿帮', '首帧定稿'],
    coldStartCapsuleId: UNIFIED_CAPSULE.capsuleId,
    estimatedBootSec: UNIFIED_CAPSULE.bootSec,
    weightGb: UNIFIED_CAPSULE.weightGb,
    preloadModelsCount: UNIFIED_CAPSULE.models.length,
    targetRuntime: 'colab_cuda_g4',
  },
  {
    id: 'tpl_voxcpm2_tts',
    name: 'VoxCPM2 48kHz 角色声音设计与声线克隆 (TTS)',
    category: '③ 配音 · VoxCPM2 角色声纹',
    family: 'VoxCPM2',
    description:
      '文本捏声线 (voice_design)、零样本干声克隆 (ultimate) 与情绪语气控制 (controllable)，生成 48kHz 纯净角色干声供编码 audio 声纹包。',
    stepsCount: 20,
    defaultPolicy: 'local_gpu',
    tags: ['VoxCPM2', '声音设计', '零样本克隆', '48kHz WAV'],
    coldStartCapsuleId: UNIFIED_CAPSULE.capsuleId,
    estimatedBootSec: UNIFIED_CAPSULE.bootSec,
    weightGb: UNIFIED_CAPSULE.weightGb,
    preloadModelsCount: UNIFIED_CAPSULE.models.length,
    targetRuntime: 'colab_cuda_g4',
  },
  {
    id: 'tpl_acestep_15_music',
    name: 'ACE-Step 1.5 Turbo 影视原创配乐与歌曲工作流',
    category: '④ 配乐 · ACE-Step 1.5 BGM',
    family: 'ACE-Step 1.5',
    description:
      '8 步极速生成贴合场次情绪的器乐配乐（[instrumental]）或带词歌曲，支持曲风编制 Tags、BPM 与调式控制。',
    stepsCount: 8,
    defaultPolicy: 'local_gpu',
    tags: ['ACE-Step 1.5', '电影配乐', '人声歌曲', 'V0 MP3'],
    coldStartCapsuleId: UNIFIED_CAPSULE.capsuleId,
    estimatedBootSec: UNIFIED_CAPSULE.bootSec,
    weightGb: UNIFIED_CAPSULE.weightGb,
    preloadModelsCount: UNIFIED_CAPSULE.models.length,
    targetRuntime: 'colab_cuda_g4',
  },
];

export const H3_DEPLOYMENTS: H3DeploymentSpec[] = [
  {
    id: 'dep_obvpm_v5_video',
    name: 'OBVPM v5 多控面分镜与 2K 母带端点',
    slug: 'obvpm-v5-video-prod',
    modelId: 'minimax-h3-obvpm/generate',
    status: 'active',
    endpoint: '/deployments/dep_obvpm_v5_video/inference',
    invocations24h: 0,
    p95Ms: 95000,
    computePolicy: 'colab_tier',
    colabGpuTier: 'G4',
    estimatedVramGb: 48,
    modality: 'video',
    note: 'SweetsmileV2 9步 + Sol-Attn + RefPacks (.mctx/.cond) & 2× Detail-v1 真 2K 直解。',
  },
  {
    id: 'dep_h3_image_reframe',
    name: 'MiniMax-H3 4MP 生图与 Master Reframe 端点',
    slug: 'minimax-h3-image-suite',
    modelId: 'minimax-h3-image/edit',
    status: 'active',
    endpoint: '/deployments/dep_h3_image_reframe/inference',
    invocations24h: 0,
    p95Ms: 8200,
    computePolicy: 'local_first_overflow_colab',
    colabGpuTier: 'G4',
    estimatedVramGb: 22,
    modality: 'image',
    note: '2560×1440 4MP 场景/定妆文生图与 <Picture 1..6> 主宽画重取景首帧定稿。',
  },
  {
    id: 'dep_voxcpm2_voice',
    name: 'VoxCPM2 48kHz 角色配音与声纹合成端点',
    slug: 'voxcpm2-tts-prod',
    modelId: 'voxcpm2/ultimate-clone',
    status: 'active',
    endpoint: '/deployments/dep_voxcpm2_voice/inference',
    invocations24h: 0,
    p95Ms: 4200,
    computePolicy: 'local_first_overflow_colab',
    colabGpuTier: 'L4',
    estimatedVramGb: 8,
    modality: 'audio',
    note: '支持 voice_design 原创捏声线与 ultimate 参考音频零样本克隆，直出 48kHz WAV。',
  },
  {
    id: 'dep_acestep_score',
    name: 'ACE-Step 1.5 Turbo 影视配乐合成端点',
    slug: 'acestep-15-bgm-prod',
    modelId: 'ace-step/1.5-turbo',
    status: 'active',
    endpoint: '/deployments/dep_acestep_score/inference',
    invocations24h: 0,
    p95Ms: 5500,
    computePolicy: 'local_first_overflow_colab',
    colabGpuTier: 'L4',
    estimatedVramGb: 10,
    modality: 'audio',
    note: '8 步生成场次情绪配乐 BGM 与主题曲，支持 BPM、调式与器乐编制锁定。',
  },
];

export const H3_DIRECTOR_CAPSULES: H3DirectorCapsuleSpec[] = [
  {
    id: 'video.obvpm_shot',
    name: 'OBVPM v5 · 多控面分镜生成与续写胶囊',
    version: '5.0.0',
    category: 'video',
    modality: 'video',
    backingTarget: 'minimax-h3-obvpm/generate',
    description: 'SweetsmileV2 9步 Few-Step Sigma + Sol-Attn + 首尾帧 + 角色/声纹/3D运镜 RefPacks + Pin 续写 (.mctx/.cond)。',
    entryTool: 'studio_film_generate_clip',
    defaults: { preset: 'sweetsmile_v2_9step_hq', width: 1280, height: 704, durationSec: 5.88, crf: 12 },
    parameters: ['project', 'branch', 'mode', 'prompt', 'firstFrame', 'lastFrame', 'refPacks', 'preset', 'durationSec'],
  },
  {
    id: 'video.obvpm_upscale_2k',
    name: 'OBVPM v5 · 2× Detail-v1 零色斑真 2K 联合直解胶囊',
    version: '5.0.0',
    category: 'video',
    modality: 'video',
    backingTarget: 'minimax-h3-obvpm/upscale',
    description: '无缝拼合整条 .mctx 时间轴并经 MiniMax-H3-X2-Detail-v1 2× PixelShuffle 直出 2560×1408 10-bit BT.709 真 2K 母带。',
    entryTool: 'studio_film_upscale',
    defaults: { preset: 'upscale_detail_vae_2x_clean', crf: 12 },
    parameters: ['project', 'branch', 'preset', 'crf'],
  },
  {
    id: 'image.generate',
    name: 'MiniMax-H3 Image · 4MP 场景与角色定妆胶囊',
    version: '1.0.0',
    category: 'image',
    modality: 'image',
    backingTarget: 'minimax-h3-image/t2i',
    description: '生成 2560×1440 (4MP) 无人场景空镜与角色服装定妆照（含 Qwen3.5-9B PE 提示词增强）。',
    entryTool: 'studio_run_model',
    defaults: { aspect_ratio: '16:9 (Widescreen)', megapixels: 4, width: 2560, height: 1440, steps: 6, enable_pe: true },
    parameters: ['prompt', 'enable_pe', 'aspect_ratio', 'megapixels', 'width', 'height', 'steps', 'seed'],
  },
  {
    id: 'image.master_reframe',
    name: 'MiniMax-H3 Image · Master Reframe 多图重取景首帧胶囊',
    version: '1.0.0',
    category: 'image',
    modality: 'image',
    backingTarget: 'minimax-h3-image/edit',
    description: '基于主宽画 <Picture 1> 与角色定妆图 <Picture 2..6> 执行切近景、过肩正反打与道具演进首帧生成。',
    entryTool: 'studio_run_model',
    defaults: { target_aspect_ratio: '16:9', megapixels: 4, width: 2560, height: 1440, steps: 6, enable_pe: true },
    parameters: ['prompt', 'instruction', 'ref_images', 'target_aspect_ratio', 'megapixels', 'width', 'height', 'steps', 'seed'],
  },
  {
    id: 'audio.voxcpm2_tts',
    name: 'VoxCPM2 · 48kHz 角色声音设计与零样本克隆胶囊',
    version: '2.0.0',
    category: 'audio',
    modality: 'audio',
    backingTarget: 'voxcpm2/ultimate-clone',
    description: '支持 voice_design 文本捏声线、ultimate 参考音频克隆与 controllable 情绪语气控制，直出 48kHz WAV 声纹源。',
    entryTool: 'studio_run_model',
    defaults: { clone_mode: 'voice_design', cfg_value: 2.2, inference_timesteps: 20, normalize: true, output_format: 'wav' },
    parameters: ['text', 'clone_mode', 'control_instruction', 'ref_audio', 'prompt_text', 'cfg_value', 'inference_timesteps', 'seed'],
  },
  {
    id: 'audio.acestep_music',
    name: 'ACE-Step 1.5 Turbo · 影视原创配乐与歌曲胶囊',
    version: '1.5.0',
    category: 'audio',
    modality: 'audio',
    backingTarget: 'ace-step/1.5-turbo',
    description: '8 步生成贴合剧情氛围的器乐配乐 ([instrumental]) 或人声主题曲，支持 BPM、调式与乐器编制控制。',
    entryTool: 'studio_run_model',
    defaults: { duration: 30, bpm: 84, steps: 8, lyrics: '[instrumental]', keyscale: 'D minor' },
    parameters: ['tags', 'lyrics', 'duration', 'bpm', 'keyscale', 'language', 'steps', 'seed'],
  },
];
