/**
 * Synthesizes and parameterizes ComfyUI API prompt graphs for Director Studio's
 * 4 Unified Cold-Start Production Pillars:
 *  1. OBVPM v5 Multi-Shot Video (`sweetsmile_v2_9step_hq`) & 2× Detail-v1 True 2K (`upscale_detail_vae_2x_clean`)
 *  2. MiniMax-H3-Image 4MP T2I & Multi-Ref Master Reframe Edit (`<Picture 1..6>`)
 *  3. VoxCPM2 48kHz Voice Design, Controllable & Zero-Shot Ultimate Voice Cloning
 *  4. ACE-Step 1.5 Turbo Film Score & Song Synthesis
 */

import crypto from 'node:crypto';
import { H3_COLD_START_CAPSULES, H3_MODELS } from '../../shared/h3-catalog.js';

export interface LoraMountInput {
  loraIdOrPath: string;
  strengthModel?: number;
  strengthClip?: number;
}

export interface RefPackSlotInput {
  filename: string;
  role?: string;
  enabled?: boolean;
}

export interface SynthesizeWorkflowOptions {
  modelId?: string;
  templateId?: string;
  params?: Record<string, unknown>;
  loras?: LoraMountInput[];
  refPacks?: Array<RefPackSlotInput | string>;
  sceneFilename?: string;
  rawWorkflow?: Record<string, unknown>;
  seed?: number;
  outputPrefix?: string;
}

export interface SynthesizedWorkflowResult {
  workflow: Record<string, Record<string, unknown>>;
  digest: string;
  modality: 'image' | 'video' | 'audio';
  seedUsed: number;
  targetName: string;
  vramRequiredGb: number;
}

export interface ObvpmGeneratePresetSpec {
  id: string;
  unetName: string;
  videoVaeName: string;
  attentionBackend: string;
  turboLoader: 'fulladaln' | 'standard' | 'none';
  turboLoraName: string;
  turboStrength: number;
  steps: number;
  samplerName: string;
  scheduler: string;
  manualSigmas?: string;
  shiftVideo: number;
  shiftAudio: number;
  solAttnEnabled: boolean;
  solAttnStartPercent: number;
  solAttnEndPercent: number;
  solAttnDenseBlocks: string;
  solAttnTau: number;
  solAttnMinTokens: number;
  defaultCrf: number;
  vramHeadroomGb: number;
}

export const OBVPM_GENERATE_PRESETS: Record<string, ObvpmGeneratePresetSpec> = {
  sweetsmile_v2_9step_hq: {
    id: 'sweetsmile_v2_9step_hq',
    unetName: 'minimax_h3_hybrid_fl2va_ref2va_b25-49-int8.safetensors',
    videoVaeName: 'minimax_h3_video_vae_fp16.safetensors',
    attentionBackend: 'comfy kitchen attention',
    turboLoader: 'fulladaln',
    turboLoraName: 'minimax_h3_hybrid_b25_49-SweetsmileV2-bf16_backbone208.safetensors',
    turboStrength: 0.9,
    steps: 9,
    samplerName: 'euler',
    scheduler: 'simple',
    manualSigmas: '1.0, 0.988235, 0.972973, 0.952381, 0.923077, 0.878049, 0.8, 0.631579, 0.196721, 0.0',
    shiftVideo: 12.0,
    shiftAudio: 3.0,
    solAttnEnabled: true,
    solAttnStartPercent: 0.25,
    solAttnEndPercent: 0.94,
    solAttnDenseBlocks: '0,1,2,3,46,47,48,49',
    solAttnTau: 1.3,
    solAttnMinTokens: 12288,
    defaultCrf: 12,
    vramHeadroomGb: 2.0,
  },
  turbo_4step_fast: {
    id: 'turbo_4step_fast',
    unetName: 'minimax_h3_hybrid_fl2va_ref2va_b25-49-int8.safetensors',
    videoVaeName: 'minimax_h3_video_vae_fp16.safetensors',
    attentionBackend: 'pytorch attention',
    turboLoader: 'standard',
    turboLoraName: 'dmad_minimax_h3_4step_full_critic_comfyui.safetensors',
    turboStrength: 1.0,
    steps: 4,
    samplerName: 'euler',
    scheduler: 'simple',
    shiftVideo: 12.0,
    shiftAudio: 3.0,
    solAttnEnabled: false,
    solAttnStartPercent: 0.3,
    solAttnEndPercent: 0.95,
    solAttnDenseBlocks: '0,1,2,3',
    solAttnTau: 1.5,
    solAttnMinTokens: 12288,
    defaultCrf: 12,
    vramHeadroomGb: 2.0,
  },
  colab_direct_hq: {
    id: 'colab_direct_hq',
    unetName: 'minimax_h3_hybrid_fl2va_ref2va_b25-49-int8.safetensors',
    videoVaeName: 'minimax_h3_video_vae_fp16.safetensors',
    attentionBackend: 'comfy kitchen attention',
    turboLoader: 'none',
    turboLoraName: '',
    turboStrength: 0.0,
    steps: 14,
    samplerName: 'res_multistep',
    scheduler: 'simple',
    shiftVideo: 12.0,
    shiftAudio: 3.0,
    solAttnEnabled: true,
    solAttnStartPercent: 0.25,
    solAttnEndPercent: 0.94,
    solAttnDenseBlocks: '0,1,2,3,46,47,48,49',
    solAttnTau: 1.3,
    solAttnMinTokens: 12288,
    defaultCrf: 12,
    vramHeadroomGb: 2.0,
  },
};

function parseAspectDimensions(
  aspect: unknown,
  megapixels = 4,
  isVideo = false,
): { width: number; height: number } {
  const s = String(aspect || '16:9');
  let rw = 16;
  let rh = 9;
  if (s.includes('1:1')) {
    rw = 1;
    rh = 1;
  } else if (s.includes('9:16')) {
    rw = 9;
    rh = 16;
  } else if (s.includes('2:3')) {
    rw = 2;
    rh = 3;
  } else if (s.includes('3:2')) {
    rw = 3;
    rh = 2;
  } else if (s.includes('3:4')) {
    rw = 3;
    rh = 4;
  } else if (s.includes('4:3')) {
    rw = 4;
    rh = 3;
  } else if (s.includes('21:9') || s.includes('2.39')) {
    rw = 21;
    rh = 9;
  }

  if (isVideo) {
    // Default OBVPM Stage 1 production grid: 1280×704 (0.90 MP, 32px aligned) for 16:9
    if (rw === 16 && rh === 9 && Math.abs(Number(megapixels || 0.9) - 0.9) < 0.08) {
      return { width: 1280, height: 704 };
    }
    const targetPixels = Math.max(0.4, Math.min(4.0, Number(megapixels || 0.9))) * 1_000_000;
    const scale = Math.sqrt(targetPixels / (rw * rh));
    const width = Math.max(320, Math.round((rw * scale) / 32) * 32);
    const height = Math.max(320, Math.round((rh * scale) / 32) * 32);
    return { width, height };
  }

  // Default 4MP 16:9 master image canvas: 2560×1440 (32px aligned)
  if (rw === 16 && rh === 9 && Math.abs(Number(megapixels || 4) - 4) < 0.15) {
    return { width: 2560, height: 1440 };
  }
  const targetPixels = Math.max(1.0, Math.min(34.0, Number(megapixels || 4.0))) * 1_000_000;
  const scale = Math.sqrt(targetPixels / (rw * rh));
  const width = Math.max(512, Math.round((rw * scale) / 32) * 32);
  const height = Math.max(512, Math.round((rh * scale) / 32) * 32);
  return { width, height };
}

/** Snap video frame count to MiniMax-H3 safe temporal latent grid (17k + 5 at 24fps, e.g. 90/107/141/175). */
export function snapFramesToH3Grid(durationSec: number, fps = 24): number {
  const rawFrames = Math.max(22, Math.round(durationSec * fps));
  const k = Math.max(1, Math.round((rawFrames - 5) / 17));
  return 17 * k + 5;
}

export function normalizeRefPackSlots(raw?: Array<RefPackSlotInput | string>): RefPackSlotInput[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry): RefPackSlotInput | null => {
      if (typeof entry === 'string') {
        const trimmed = entry.trim();
        if (!trimmed) return null;
        const colonIdx = trimmed.indexOf(':');
        if (colonIdx > 0) {
          return {
            role: trimmed.slice(0, colonIdx).trim(),
            filename: trimmed.slice(colonIdx + 1).trim(),
            enabled: true,
          };
        }
        return { filename: trimmed, role: 'character', enabled: true };
      }
      if (entry && typeof entry === 'object' && typeof entry.filename === 'string' && entry.filename.trim()) {
        return {
          filename: entry.filename.trim(),
          role: entry.role || 'character',
          enabled: entry.enabled !== false,
        };
      }
      return null;
    })
    .filter((item): item is RefPackSlotInput => item !== null && item.enabled !== false);
}

function collectUniqueRefImages(params: Record<string, unknown>, maxCount = 6): string[] {
  const seen = new Set<string>();
  const push = (val: unknown) => {
    if (seen.size >= maxCount) return;
    const s = String(val ?? '').trim();
    if (!s || s === '(none)') return;
    seen.add(s);
  };

  if (Array.isArray(params.ref_images)) {
    for (const item of params.ref_images) push(item);
  } else if (Array.isArray(params.refImages)) {
    for (const item of params.refImages) push(item);
  } else if (typeof params.ref_images === 'string' && params.ref_images.trim()) {
    for (const part of params.ref_images.split(/[\n,]+/)) push(part);
  }

  for (let i = 1; i <= maxCount; i += 1) {
    push(params[`ref_image_${i}`]);
    push(params[`image_${i}`]);
    push(params[`image${i}`]);
  }
  push(params.referenceImage);
  push(params.ref_image);
  push(params.refImage);
  push(params.image);
  return Array.from(seen);
}

export function computeWorkflowDigest(workflow: Record<string, unknown>): string {
  const canonical = JSON.stringify(workflow, Object.keys(workflow).sort());
  return crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 16);
}

export function synthesizeWorkflowGraph(opts: SynthesizeWorkflowOptions): SynthesizedWorkflowResult {
  const params = opts.params ?? {};
  const seed =
    typeof opts.seed === 'number' && Number.isFinite(opts.seed)
      ? Math.trunc(opts.seed)
      : typeof params.seed === 'number' && Number.isFinite(params.seed)
        ? Math.trunc(params.seed)
        : crypto.randomInt(1, 2_147_483_647);

  const prefix = (opts.outputPrefix || 'director_studio').replace(/[^A-Za-z0-9._/-]+/g, '_');

  // Custom raw ComfyUI API graph supplied directly
  if (opts.rawWorkflow && Object.keys(opts.rawWorkflow).length > 0) {
    const cloned = JSON.parse(JSON.stringify(opts.rawWorkflow)) as Record<string, Record<string, unknown>>;
    for (const node of Object.values(cloned)) {
      const inputs = (node.inputs as Record<string, unknown> | undefined) || {};
      if ('seed' in inputs && typeof params.seed === 'number') inputs.seed = seed;
      if ('text' in inputs && typeof params.prompt === 'string') inputs.text = params.prompt;
      if ('prompt' in inputs && typeof params.prompt === 'string') inputs.prompt = params.prompt;
      if ('filename_prefix' in inputs && opts.outputPrefix) inputs.filename_prefix = prefix;
    }
    return {
      workflow: cloned,
      digest: computeWorkflowDigest(cloned),
      modality: 'video',
      seedUsed: seed,
      targetName: opts.templateId || opts.modelId || 'Custom ComfyUI Graph',
      vramRequiredGb: 24,
    };
  }

  const catalogModel = H3_MODELS.find(
    (m) => m.id === opts.modelId || (opts.templateId && m.backingTemplateId === opts.templateId),
  );
  const unifiedCapsule = H3_COLD_START_CAPSULES[0];

  const effectiveId = opts.modelId || catalogModel?.id || opts.templateId || 'minimax-h3-obvpm/generate';

  const modality: 'image' | 'video' | 'audio' =
    catalogModel?.category === 'image' ||
    catalogModel?.category === 't2i' ||
    effectiveId.includes('image') ||
    effectiveId.includes('krea') ||
    effectiveId.includes('flux')
      ? 'image'
      : catalogModel?.category === 'audio' ||
          catalogModel?.category === 'tts' ||
          effectiveId.includes('voxcpm2') ||
          effectiveId.includes('ace-step') ||
          effectiveId.includes('acestep')
        ? 'audio'
        : 'video';

  const promptText = String(
    params.prompt ?? params.instruction ?? params.text ?? 'Cinematic 35mm frame, crisp natural lighting.',
  );
  const negativePrompt = String(params.negativePrompt ?? params.negative_prompt ?? '');
  const slots = normalizeRefPackSlots(opts.refPacks);

  // ==========================================================================
  // Pillar 5: NVIDIA RTX Video Super Resolution (`nvidia-rtx/vsr-upscale`)
  // Default Engine: `standalone` (direct streaming `nvvfx.VideoSuperRes` + NVENC,
  // zero ComfyUI full-video tensor bottleneck, <1.5GB VRAM, lossless audio mux).
  // ComfyUI Graph: `LoadVideo -> GetVideoComponents -> RTXVideoSuperResolution -> CreateVideo -> SaveVideo`
  // ==========================================================================
  if (
    effectiveId === 'nvidia-rtx/vsr-upscale' ||
    opts.templateId === 'tpl_nvidia_rtx_vsr_upscale' ||
    effectiveId.includes('rtx/vsr')
  ) {
    const sourceVideo = String(
      params.source_video ?? params.sourceVideo ?? params.video ?? params.file ?? '',
    ).trim();
    const rawResizeType = String(params.resize_type ?? params.resizeType ?? 'scale by multiplier').trim();
    const resizeType =
      rawResizeType === 'target dimensions' ? 'target dimensions' : 'scale by multiplier';
    const scale = Math.max(1.0, Math.min(4.0, Number(params.scale ?? 2.0)));
    const targetWidth = Math.max(64, Math.min(8192, Math.round(Number(params.width ?? 3840) / 8) * 8));
    const targetHeight = Math.max(64, Math.min(8192, Math.round(Number(params.height ?? 2160) / 8) * 8));
    const quality = String(params.quality ?? 'ULTRA').trim().toUpperCase() || 'ULTRA';
    const strength = Math.max(0.0, Math.min(1.0, Number(params.strength ?? 1.0)));
    const imageEncoding =
      String(params.image_encoding ?? params.imageEncoding ?? '8-bit RGB').includes('10-bit')
        ? '10-bit RGB (RGB10A2)'
        : '8-bit RGB';
    const engine =
      String(params.engine ?? 'standalone').trim().toLowerCase() === 'comfyui'
        ? 'comfyui'
        : 'standalone';
    const codec =
      String(params.codec ?? 'hevc_10bit').trim().toLowerCase() === 'h264' ? 'h264' : 'hevc_10bit';
    const crf = Math.max(0, Math.min(40, Math.round(Number(params.crf ?? 14))));

    const resizePayload =
      resizeType === 'target dimensions'
        ? { resize_type: 'target dimensions', width: targetWidth, height: targetHeight }
        : { resize_type: 'scale by multiplier', scale };

    const rtxVsrGraph: Record<string, Record<string, unknown>> = {
      '1': {
        class_type: 'LoadVideo',
        inputs: { file: sourceVideo || 'input.mp4' },
        _meta: { title: 'Load Video' },
      },
      '2': {
        class_type: 'GetVideoComponents',
        inputs: { video: ['1', 0] },
        _meta: { title: 'Get Video Components (Frames + Audio + FPS)' },
      },
      '3': {
        class_type: 'RTXVideoSuperResolution',
        inputs: {
          images: ['2', 0],
          resize_type: resizePayload,
          quality,
          strength,
          image_encoding: imageEncoding,
        },
        _meta: {
          title: `RTX Video Super Resolution (${resizeType === 'scale by multiplier' ? `${scale}×` : `${targetWidth}×${targetHeight}`} · ${quality})`,
          rtx_vsr_options: {
            engine,
            source_video: sourceVideo,
            resize_type: resizeType,
            scale,
            width: targetWidth,
            height: targetHeight,
            quality,
            strength,
            image_encoding: imageEncoding,
            codec,
            crf,
            filename_prefix: prefix,
          },
        },
      },
      '4': {
        class_type: 'CreateVideo',
        inputs: { images: ['3', 0], audio: ['2', 1], fps: ['2', 2] },
        _meta: { title: 'Create Video' },
      },
      '5': {
        class_type: 'SaveVideo',
        inputs: {
          video: ['4', 0],
          filename_prefix: prefix,
          format: 'auto',
          codec: 'auto',
        },
        _meta: { title: 'Save Video' },
      },
    };

    return {
      workflow: rtxVsrGraph,
      digest: computeWorkflowDigest(rtxVsrGraph),
      modality: 'video',
      seedUsed: seed,
      targetName: catalogModel?.name || 'NVIDIA RTX VSR 末端极速视频超分',
      vramRequiredGb: catalogModel?.vramRequiredGb ?? 4,
    };
  }

  // ==========================================================================
  // Pillar 1B: OBVPM Stage 2 2K Joint Master Upscale (`minimax-h3-obvpm/upscale`)
  // Default: `upscale_detail_vae_2x_clean` (2× Detail-v1 PixelShuffle Direct 2K, 0 steps)
  // Optional: `upscale_refine_10step` (3D Latent Upscaler V2 + 10-step res_multistep)
  // ==========================================================================
  if (effectiveId === 'minimax-h3-obvpm/upscale' || opts.templateId === 'tpl_minimax_h3_obvpm_upscale') {
    const project = String(params.project ?? params.projectId ?? params.base_folder ?? 'obvpm_main');
    const sequence = String(params.sequence ?? '');
    const upscalePreset = String(params.preset ?? 'upscale_detail_vae_2x_clean');
    const crf = Math.max(0, Math.min(51, Math.round(Number(params.crf ?? 12))));
    const filenamePrefix =
      String(params.filename_prefix ?? params.filenamePrefix ?? 'upscale').replace(/[^A-Za-z0-9._-]/g, '_') ||
      'upscale';

    if (upscalePreset === 'upscale_detail_vae_2x_clean') {
      const decodeWindowSec = Math.max(
        1.0,
        Math.min(15.0, Number(params.decode_window_seconds ?? params.windowSeconds ?? 4.0)),
      );
      const cleanUpscaleGraph: Record<string, Record<string, unknown>> = {
        '3': {
          class_type: 'VAELoader',
          inputs: { vae_name: String(params.video_vae_name || 'MiniMax-H3-X2-Detail-v1.safetensors') },
          _meta: { title: 'MiniMax H3 X2 Detail-v1 2× Video VAE' },
        },
        '4': {
          class_type: 'VAELoader',
          inputs: { vae_name: 'minimax_h3_audio_vae_fp32.safetensors' },
          _meta: { title: 'H3 Audio VAE (FP32)' },
        },
        '20': {
          class_type: 'H3JointLatent',
          inputs: { sequence },
          _meta: { title: 'Join Timeline .mctx Latents' },
        },
        '33': {
          class_type: 'H3JointRender',
          inputs: {
            samples: ['20', 0],
            vae: ['3', 0],
            audio_vae: ['4', 0],
            layout: ['20', 1],
            source_audio: ['20', 0],
            base_folder: project,
            filename_prefix: filenamePrefix,
            crf,
            window_seconds: decodeWindowSec,
          },
          _meta: { title: 'H3 Joint 2× Detail VAE Direct 2K Render' },
        },
        '34': {
          class_type: 'H3ResultPreview',
          inputs: { path: ['33', 0] },
          _meta: { title: 'OBVPM 2K Master Preview' },
        },
      };
      return {
        workflow: cleanUpscaleGraph,
        digest: computeWorkflowDigest(cleanUpscaleGraph),
        modality: 'video',
        seedUsed: seed,
        targetName: catalogModel?.name || 'OBVPM v5 2× Detail-v1 True 2K',
        vramRequiredGb: 48,
      };
    }

    const targetMp = Math.max(1.0, Math.min(8.0, Number(params.targetMp ?? params.upscale_to_megapixels ?? 3.7)));
    const refineGraph: Record<string, Record<string, unknown>> = {
      '1': {
        class_type: 'UNETLoader',
        inputs: {
          unet_name: 'minimax_h3_hybrid_fl2va_ref2va_b25-49-int8.safetensors',
          weight_dtype: 'default',
        },
      },
      '3': {
        class_type: 'VAELoader',
        inputs: { vae_name: 'minimax_h3_video_vae_fp16.safetensors' },
      },
      '4': {
        class_type: 'VAELoader',
        inputs: { vae_name: 'minimax_h3_audio_vae_fp32.safetensors' },
      },
      '5': {
        class_type: 'ModelAttentionBackend',
        inputs: { model: ['1', 0], attention: 'pytorch attention' },
      },
      '7': {
        class_type: 'MiniMaxH3SigmaShift',
        inputs: { model: ['5', 0], shift_video: 12.0, shift_audio: 3.0 },
      },
      '8': {
        class_type: 'H3VramHeadroom',
        inputs: { model: ['7', 0], enabled: true, headroom_gb: 3.0, count_guides: true },
      },
      '10': {
        class_type: 'H3ContextWindows',
        inputs: {
          model: ['8', 0],
          window_seconds: Number(params.windowSeconds ?? 4.5),
          overlap_seconds: Number(params.overlapSeconds ?? 0.75),
        },
      },
      '20': {
        class_type: 'H3JointLatent',
        inputs: { sequence },
      },
      '21': {
        class_type: 'LTXVSeparateAVLatent',
        inputs: { av_latent: ['20', 0] },
      },
      '22': {
        class_type: 'MinimaxH3LatentUpscaler3D',
        inputs: {
          latent: ['21', 0],
          model_name: 'minimax_h3_latent_upscaler_3d_fp16_V2.safetensors',
          mode: 'megapixels',
          'mode.megapixels': targetMp,
          align: 32,
          enable_temporal_chunking: true,
          force_unload: true,
          device: 'cuda',
          precision: 'fp16',
        },
      },
      '23': {
        class_type: 'LTXVConcatAVLatent',
        inputs: { video_latent: ['22', 0], audio_latent: ['21', 1] },
      },
      '24': {
        class_type: 'CleanVRAM (obvpm)',
        inputs: { anything: ['23', 0] },
      },
      '25': {
        class_type: 'H3JointAudioMask',
        inputs: { latent: ['24', 0], audio_denoise: 0.0 },
      },
      '26': {
        class_type: 'H3JointConditioning',
        inputs: { layout: ['20', 1] },
      },
      '27': {
        class_type: 'RandomNoise',
        inputs: { noise_seed: seed },
      },
      '28': {
        class_type: 'BasicGuider',
        inputs: { model: ['10', 0], conditioning: ['26', 0] },
      },
      '29': {
        class_type: 'KSamplerSelect',
        inputs: { sampler_name: String(params.sampler_name ?? 'res_multistep') },
      },
      '30': {
        class_type: 'BasicScheduler',
        inputs: {
          model: ['10', 0],
          scheduler: String(params.scheduler ?? 'simple'),
          steps: Number(params.steps ?? 10),
          denoise: Number(params.denoise ?? params.refine_amount ?? 0.22),
        },
      },
      '31': {
        class_type: 'SamplerCustomAdvanced',
        inputs: {
          noise: ['27', 0],
          guider: ['28', 0],
          sampler: ['29', 0],
          sigmas: ['30', 0],
          latent_image: ['25', 0],
        },
      },
      '32': {
        class_type: 'CleanVRAM (obvpm)',
        inputs: { anything: ['31', 0] },
      },
      '33': {
        class_type: 'H3JointRender',
        inputs: {
          samples: ['32', 0],
          vae: ['3', 0],
          audio_vae: ['4', 0],
          conditioning: ['26', 0],
          source_audio: ['21', 1],
          layout: ['20', 1],
          base_folder: project,
          filename_prefix: filenamePrefix,
          crf,
          window_seconds: Number(params.decode_window_seconds ?? 4.0),
        },
      },
      '34': {
        class_type: 'H3ResultPreview',
        inputs: { path: ['33', 0] },
      },
    };
    return {
      workflow: refineGraph,
      digest: computeWorkflowDigest(refineGraph),
      modality: 'video',
      seedUsed: seed,
      targetName: catalogModel?.name || 'OBVPM 2K Joint Refine Upscale',
      vramRequiredGb: 48,
    };
  }

  // ==========================================================================
  // Pillar 2: Image Generation & Multi-Ref Master Reframe Edit
  // (`minimax-h3-image/t2i` & `minimax-h3-image/edit`)
  // ==========================================================================
  if (modality === 'image') {
    const isFlux = effectiveId.startsWith('flux-');
    const isKrea2 = effectiveId.startsWith('krea') || String(params.engine || '').toLowerCase() === 'krea2';
    const isEdit =
      effectiveId === 'minimax-h3-image/edit' ||
      opts.templateId === 'tpl_minimax_h3_image_edit';
    const refImages = collectUniqueRefImages(params, 6);
    const steps = Math.max(1, Math.min(50, Math.round(Number(params.steps ?? 6))));
    const mp = Math.max(1, Math.min(20, Number(params.megapixels ?? (isKrea2 ? 2.1 : 4.0))));

    const { width, height } =
      typeof params.width === 'number' && typeof params.height === 'number'
        ? {
            width: Math.max(512, Math.round(Number(params.width) / 32) * 32),
            height: Math.max(512, Math.round(Number(params.height) / 32) * 32),
          }
        : parseAspectDimensions(params.aspect_ratio ?? params.target_aspect_ratio ?? '16:9', mp, false);

    const graph: Record<string, Record<string, unknown>> = {
      '1': {
        class_type: 'UNETLoader',
        inputs: {
          unet_name: isKrea2
            ? 'krea2_turbo_fp8_scaled.safetensors'
            : isFlux
              ? 'flux1-dev-fp8.safetensors'
              : 'minimax_h3_image_pruned_int8_convrot.safetensors',
          weight_dtype: 'default',
        },
      },
      '2': {
        class_type: 'CLIPLoader',
        inputs: {
          clip_name: isKrea2
            ? 'qwen3vl_4b_fp8_scaled.safetensors'
            : 'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors',
          type: isKrea2 ? 'krea2' : isFlux ? 'flux2' : 'minimax',
          device: 'default',
        },
      },
      '3': {
        class_type: 'VAELoader',
        inputs: {
          vae_name: isKrea2 ? 'qwen_image_vae.safetensors' : 'minimax_h3_image_vae_fp16.safetensors',
        },
      },
    };

    let modelRef: [string, number] = ['1', 0];
    let clipRef: [string, number] = ['2', 0];
    let nextNodeId = 10;

    for (const lora of opts.loras ?? []) {
      if (!lora.loraIdOrPath?.trim()) continue;
      const nid = String(nextNodeId++);
      graph[nid] = {
        class_type: 'LoraLoader',
        inputs: {
          model: modelRef,
          clip: clipRef,
          lora_name: lora.loraIdOrPath.trim(),
          strength_model: typeof lora.strengthModel === 'number' ? lora.strengthModel : 1.0,
          strength_clip: typeof lora.strengthClip === 'number' ? lora.strengthClip : 1.0,
        },
      };
      modelRef = [nid, 0];
      clipRef = [nid, 1];
    }

    if (!isFlux && !isKrea2) {
      const enablePe =
        typeof params.enable_pe === 'boolean'
          ? params.enable_pe
          : typeof params.enablePe === 'boolean'
            ? params.enablePe
            : true;

      const condInputs: Record<string, unknown> = {
        clip: clipRef,
        vae: ['3', 0],
        prompt: promptText,
        width,
        height,
      };

      const peTextGenImages: Record<string, unknown> = {};

      // Wire <Picture 1..6> multi-reference images (scale to target MP + 32px multiple alignment for Edit / Master Reframe)
      refImages.forEach((imgName, idx) => {
        const slotNum = idx + 1;
        const loadId = `ref_load_${slotNum}`;
        graph[loadId] = {
          class_type: 'LoadImage',
          inputs: { image: imgName },
          _meta: { title: `Load Image (<Picture ${slotNum}>)` },
        };
        if (isEdit) {
          const scaleId = `ref_scale_${slotNum}`;
          const alignId = `ref_align_${slotNum}`;
          graph[scaleId] = {
            class_type: 'ResizeImageMaskNode',
            inputs: {
              input: [loadId, 0],
              resize_type: 'scale total pixels',
              'resize_type.megapixels': mp,
              scale_method: 'area',
            },
          };
          graph[alignId] = {
            class_type: 'ResizeImageMaskNode',
            inputs: {
              input: [scaleId, 0],
              resize_type: 'scale to multiple',
              'resize_type.multiple': 32,
              scale_method: 'area',
            },
          };
          condInputs[`images.image_${slotNum}`] = [alignId, 0];
          peTextGenImages[`images.image${slotNum}`] = [alignId, 0];
        } else {
          condInputs[`images.image_${slotNum}`] = [loadId, 0];
          peTextGenImages[`images.image${slotNum}`] = [loadId, 0];
        }
      });

      if (enablePe) {
        const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
        const g = gcd(width, height);
        const ratioStr = `${width / g}:${height / g}`;
        const peSysPrompt =
          'Reason in the thinking section first. The visible final content must be exactly one JSON object with exactly two keys: expanded_caption and aspect_ratio. Every ASCII double quotation mark used as caption content inside expanded_caption must be serialized as the JSON escape sequence \\". Do not output text outside that object.';
        const peUserPrompt = isEdit && refImages.length > 0
          ? [
              'You are an expert visual director enhancing an image-editing / Master-Reframe instruction into a rich, reference-grounded description of the target image.',
              'Input images are labeled sequentially starting from <Picture 1>. Assign <Subject N> naturally to each retained or transferred entity, prop, environment, or artistic medium/style from <Picture 1..N> ("The ... in <Picture 1> is <Subject 1>."), then state "The target image..." with explicit preservation/change relationships for each <Subject N>, followed by rich, concrete visual details of the reframed camera angle, lighting, brushstrokes/textures, scale, and changed actions.',
              'Strictly preserve every explicitly requested artistic medium, brushstroke/electronic-art aesthetic, and anatomical/text exclusion rule. Write expanded_caption as one continuous English paragraph with no line breaks.',
              `Return ONLY valid JSON: {"expanded_caption":"...","aspect_ratio":"${ratioStr}"}`,
              `User Aspect Ratio Selection: ${ratioStr}`,
              `User Editing Instruction: ${JSON.stringify(promptText)}`,
              'output_text:',
            ].join('\n')
          : [
              'You are an expert visual art director and cinematographer expanding a text-to-image brief into an inspectable, richly detailed English visual specification.',
              'Preserve every hard requirement from the input—especially any hybrid fine-art / impasto / sumi-ink / electronic CRT phosphor repaint style, scale cues, camera angle, lighting direction, prop anatomy, and zero-text rules—and enrich materials, surface marks, spatial depth, and atmospheric physics without diluting the artistic medium into generic smooth CGI.',
              'Write expanded_caption as one continuous English paragraph with no line breaks.',
              `Return ONLY valid JSON: {"expanded_caption":"...","aspect_ratio":"${ratioStr}"}`,
              `Requested Aspect Ratio: ${ratioStr}`,
              `input_text: ${promptText}`,
              'output_text:',
            ].join('\n');

        graph['pe_clip'] = {
          class_type: 'CLIPLoader',
          inputs: {
            clip_name: 'qwen3.5_9b_w4a8_gptq.safetensors',
            type: 'minimax',
            device: 'default',
          },
          _meta: { title: 'Load PE CLIP (Qwen3.5-9B)' },
        };
        graph['pe_gen'] = {
          class_type: 'TextGenerateV2',
          inputs: {
            clip: ['pe_clip', 0],
            ...peTextGenImages,
            system_prompt: peSysPrompt,
            prompt: peUserPrompt,
            max_length: 8192,
            sampling_mode: 'on',
            'sampling_mode.temperature': 1.0,
            'sampling_mode.top_k': 20,
            'sampling_mode.top_p': 0.95,
            'sampling_mode.min_p': 0.0,
            'sampling_mode.repetition_penalty': 1.0,
            'sampling_mode.presence_penalty': 0.0,
            'sampling_mode.seed': seed,
            thinking: true,
            use_default_template: true,
            mtp: 'auto',
          },
          _meta: { title: 'Multimodal Prompt Enhancer (Qwen3.5-9B)' },
        };
        graph['pe_extract'] = {
          class_type: 'JsonExtractString',
          inputs: {
            json_string: ['pe_gen', 0],
            key: 'expanded_caption',
          },
          _meta: { title: 'Extract expanded_caption' },
        };
        condInputs.prompt = ['pe_extract', 0];
      }

      graph['5'] = {
        class_type: 'MiniMaxH3ImageConditioning',
        inputs: condInputs,
        _meta: { raw_prompt_fallback: promptText },
      };
      graph['6'] = {
        class_type: 'ConditioningZeroOut',
        inputs: { conditioning: ['5', 0] },
      };
      graph['7'] = {
        class_type: 'KSampler',
        inputs: {
          model: modelRef,
          positive: ['5', 0],
          negative: ['6', 0],
          latent_image: ['5', 1],
          seed,
          steps,
          cfg: Number(params.cfg ?? 1.0),
          sampler_name: String(params.sampler ?? 'euler'),
          scheduler: String(params.scheduler ?? 'simple'),
          denoise: Number(params.denoise ?? 1.0),
        },
      };
    } else {
      graph['4'] = { class_type: 'CLIPTextEncode', inputs: { text: promptText, clip: clipRef } };
      graph['5'] = negativePrompt
        ? { class_type: 'CLIPTextEncode', inputs: { text: negativePrompt, clip: clipRef } }
        : { class_type: 'ConditioningZeroOut', inputs: { conditioning: ['4', 0] } };
      graph['6'] = { class_type: 'EmptySD3LatentImage', inputs: { width, height, batch_size: 1 } };
      graph['7'] = {
        class_type: 'KSampler',
        inputs: {
          model: modelRef,
          positive: ['4', 0],
          negative: ['5', 0],
          latent_image: ['6', 0],
          seed,
          steps,
          cfg: Number(params.cfg ?? 1.0),
          sampler_name: String(params.sampler ?? 'euler'),
          scheduler: String(params.scheduler ?? 'simple'),
          denoise: Number(params.denoise ?? 1.0),
        },
      };
    }
    graph['8'] = { class_type: 'VAEDecode', inputs: { samples: ['7', 0], vae: ['3', 0] } };
    graph['9'] = { class_type: 'SaveImage', inputs: { images: ['8', 0], filename_prefix: prefix } };

    return {
      workflow: graph,
      digest: computeWorkflowDigest(graph),
      modality: 'image',
      seedUsed: seed,
      targetName: catalogModel?.name || unifiedCapsule?.templateName || opts.modelId || 'Image Workflow',
      vramRequiredGb: catalogModel?.vramRequiredGb ?? 22,
    };
  }

  // ==========================================================================
  // Pillar 3: VoxCPM2 48kHz Voice Design & Zero-Shot Cloning (`voxcpm2/ultimate-clone`)
  // ==========================================================================
  if (
    effectiveId === 'voxcpm2/ultimate-clone' ||
    opts.templateId === 'tpl_voxcpm2_tts' ||
    effectiveId.includes('voxcpm2')
  ) {
    const text = String(params.text ?? params.prompt ?? '我周铁生打过武昌城，不是租界里拿钱买命的混混。').trim();
    const rawMode = String(params.clone_mode ?? params.cloneMode ?? 'voice_design').trim().toLowerCase();
    const cloneMode =
      rawMode === 'ultimate' || rawMode === 'controllable' || rawMode === 'voice_design'
        ? rawMode
        : 'voice_design';
    const refAudio = String(params.ref_audio ?? params.ref_audio_path ?? params.audio ?? '').trim();
    const promptTextArg = String(params.prompt_text ?? params.promptText ?? '').trim();
    const controlInstruction = String(
      params.control_instruction ?? params.controlInstruction ?? '',
    ).trim();
    const cfgValue = Math.max(0.5, Math.min(6.0, Number(params.cfg_value ?? 2.2)));
    const inferenceTimesteps = Math.max(4, Math.min(50, Math.round(Number(params.inference_timesteps ?? 20))));
    const denoise = params.denoise === true;
    const normalize = params.normalize !== false;
    const outputFormat =
      String(params.output_format ?? 'wav').trim().toLowerCase() === 'mp3' ? 'mp3' : 'wav';

    const voxGraph: Record<string, Record<string, unknown>> = {
      '1': {
        class_type: 'VoxCPM2UltimateClone',
        inputs: {
          text,
          ref_audio: refAudio,
          prompt_text: promptTextArg,
          clone_mode: cloneMode,
          control_instruction: controlInstruction,
          cfg_value: cfgValue,
          inference_timesteps: inferenceTimesteps,
          denoise,
          normalize,
          output_format: outputFormat,
          filename_prefix: prefix,
          seed,
        },
        _meta: { title: 'VoxCPM2 48kHz Voice Design & Ultimate Clone' },
      },
    };
    return {
      workflow: voxGraph,
      digest: computeWorkflowDigest(voxGraph),
      modality: 'audio',
      seedUsed: seed,
      targetName: catalogModel?.name || 'VoxCPM2 角色配音与声线克隆',
      vramRequiredGb: catalogModel?.vramRequiredGb ?? 8,
    };
  }

  // ==========================================================================
  // Pillar 4: ACE-Step 1.5 Turbo Film Score & Song (`ace-step/1.5-turbo`)
  // ==========================================================================
  if (modality === 'audio') {
    const duration = Math.max(5, Math.min(180, Number(params.duration ?? params.durationSeconds ?? 30)));
    const bpm = Math.max(40, Math.min(220, Math.round(Number(params.bpm ?? 84))));
    const aceSteps = Math.max(4, Math.min(24, Math.round(Number(params.steps ?? 8))));
    const tags = String(
      params.tags ??
        params.prompt ??
        '1913 noir chamber thriller score, solo cello, muted upright piano, tense ticking strings, rainy Shanghai night',
    );
    const lyrics = String(params.lyrics ?? '[instrumental]');
    const language = String(params.language ?? 'zh');
    const keyscale = String(params.keyscale ?? 'D minor');

    const aceGraph: Record<string, Record<string, unknown>> = {
      '1': {
        class_type: 'CheckpointLoaderSimple',
        inputs: { ckpt_name: 'ace_step_1.5_turbo_aio.safetensors' },
        _meta: { title: 'Load ACE-Step 1.5 Turbo AIO' },
      },
      '2': {
        class_type: 'TextEncodeAceStepAudio1.5',
        inputs: {
          clip: ['1', 1],
          tags,
          lyrics,
          seed,
          bpm,
          duration,
          timesignature: '4',
          language,
          keyscale,
          generate_audio_codes: false,
          cfg_scale: Number(params.cfg_scale ?? 2.0),
          temperature: Number(params.temperature ?? 0.85),
          top_p: 0.9,
          top_k: 0,
          min_p: 0.0,
        },
        _meta: { title: 'Encode ACE-Step 1.5 Music Prompt' },
      },
      '3': {
        class_type: 'ConditioningZeroOut',
        inputs: { conditioning: ['2', 0] },
      },
      '4': {
        class_type: 'EmptyAceStep1.5LatentAudio',
        inputs: { seconds: duration, batch_size: 1 },
      },
      '5': {
        class_type: 'KSampler',
        inputs: {
          seed,
          steps: aceSteps,
          cfg: 1.0,
          sampler_name: 'euler',
          scheduler: 'simple',
          denoise: 1.0,
          model: ['1', 0],
          positive: ['2', 0],
          negative: ['3', 0],
          latent_image: ['4', 0],
        },
      },
      '6': {
        class_type: 'VAEDecodeAudio',
        inputs: { samples: ['5', 0], vae: ['1', 2] },
      },
      '7': {
        class_type: 'SaveAudioMP3',
        inputs: { filename_prefix: prefix, quality: 'V0', audio: ['6', 0] },
      },
    };
    return {
      workflow: aceGraph,
      digest: computeWorkflowDigest(aceGraph),
      modality: 'audio',
      seedUsed: seed,
      targetName: catalogModel?.name || 'ACE-Step 1.5 Turbo 影视原创配乐',
      vramRequiredGb: catalogModel?.vramRequiredGb ?? 10,
    };
  }

  // ==========================================================================
  // Pillar 1A: OBVPM v5 Multi-Shot Video Generation (`minimax-h3-obvpm/generate`)
  // Default Preset: `sweetsmile_v2_9step_hq` (SweetsmileV2 FullAdaLN 0.90 +
  // 9-step ManualSigmas + Sol-Attn 0.25..0.94 τ=1.3 + RefPacks + .mctx/.cond)
  // ==========================================================================
  const isObvpm =
    effectiveId === 'minimax-h3-obvpm/generate' ||
    opts.templateId === 'tpl_minimax_h3_obvpm_generate' ||
    typeof params.mode === 'string' ||
    typeof params.project === 'string';

  const presetKey = String(params.preset ?? 'sweetsmile_v2_9step_hq');
  const obvpmPreset = OBVPM_GENERATE_PRESETS[presetKey] ?? OBVPM_GENERATE_PRESETS.sweetsmile_v2_9step_hq;

  const durationSec = Number(params.durationSeconds ?? params.duration_seconds ?? params.durationSec ?? 5.88);
  const frames = snapFramesToH3Grid(durationSec, 24);
  const { width, height } =
    typeof params.width === 'number' && typeof params.height === 'number'
      ? {
          width: Math.max(320, Math.round(Number(params.width) / 32) * 32),
          height: Math.max(320, Math.round(Number(params.height) / 32) * 32),
        }
      : parseAspectDimensions(params.aspect ?? '16:9', 0.9, true);

  const solAttnEnabled = Boolean(params.sol_attn_enabled ?? obvpmPreset.solAttnEnabled);
  const attentionBackend = String(
    params.attention ??
      (solAttnEnabled ? obvpmPreset.attentionBackend : 'pytorch attention'),
  );
  const crf = Math.max(0, Math.min(51, Math.round(Number(params.crf ?? obvpmPreset.defaultCrf))));

  const vGraph: Record<string, Record<string, unknown>> = {
    '1': {
      class_type: 'UNETLoader',
      inputs: {
        unet_name: String(params.unet_name || obvpmPreset.unetName),
        weight_dtype: 'default',
      },
    },
    '2': {
      class_type: 'CLIPLoader',
      inputs: {
        clip_name: 'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors',
        type: 'minimax',
        device: 'default',
      },
    },
    '3': {
      class_type: 'VAELoader',
      inputs: {
        vae_name: String(params.video_vae_name || obvpmPreset.videoVaeName),
      },
    },
    '4': {
      class_type: 'VAELoader',
      inputs: { vae_name: 'minimax_h3_audio_vae_fp32.safetensors' },
    },
    '5': {
      class_type: 'ModelAttentionBackend',
      inputs: { model: ['1', 0], attention: attentionBackend },
    },
  };

  let vModelRef: [string, number] = ['5', 0];
  const vClipRef: [string, number] = ['2', 0];
  let nextId = 40;

  const turboStrength =
    params.disableTurboLora === true
      ? 0
      : Number(params.turbo_strength ?? obvpmPreset.turboStrength);
  const turboLoraName = String(params.turbo_lora ?? obvpmPreset.turboLoraName).trim();

  if (turboStrength > 0 && turboLoraName) {
    if (obvpmPreset.turboLoader === 'fulladaln' && !params.turbo_lora) {
      vGraph['6'] = {
        class_type: 'H3GWFullAdaLNTurboLoRA',
        inputs: {
          model: vModelRef,
          lora_name: turboLoraName,
          strength: turboStrength,
          low_vram: false,
        },
        _meta: { title: 'SweetsmileV2 Full-AdaLN Turbo LoRA (0.90)' },
      };
    } else {
      vGraph['6'] = {
        class_type: 'LoraLoaderModelOnly',
        inputs: {
          model: vModelRef,
          lora_name: turboLoraName,
          strength_model: turboStrength,
        },
      };
    }
    vModelRef = ['6', 0];
  }

  for (const lora of opts.loras ?? []) {
    if (!lora.loraIdOrPath?.trim()) continue;
    const nid = String(nextId++);
    vGraph[nid] = {
      class_type: 'LoraLoaderModelOnly',
      inputs: {
        model: vModelRef,
        lora_name: lora.loraIdOrPath.trim(),
        strength_model: typeof lora.strengthModel === 'number' ? lora.strengthModel : 1.0,
      },
    };
    vModelRef = [nid, 0];
  }

  vGraph['7'] = {
    class_type: 'MiniMaxH3SigmaShift',
    inputs: {
      model: vModelRef,
      shift_video: Number(params.shift_video ?? obvpmPreset.shiftVideo),
      shift_audio: Number(params.shift_audio ?? obvpmPreset.shiftAudio),
    },
  };
  vModelRef = ['7', 0];

  if (solAttnEnabled) {
    vGraph['7_sol_attn'] = {
      class_type: 'BlockSparseAttention',
      inputs: {
        model: vModelRef,
        selection: 'sol-attn',
        'selection.tau': Number(params.sol_attn_tau ?? obvpmPreset.solAttnTau),
        start_percent: Number(params.sol_attn_start_percent ?? obvpmPreset.solAttnStartPercent),
        end_percent: Number(params.sol_attn_end_percent ?? obvpmPreset.solAttnEndPercent),
        dense_blocks: String(params.sol_attn_dense_blocks ?? obvpmPreset.solAttnDenseBlocks),
        min_tokens: Number(params.sol_attn_min_tokens ?? obvpmPreset.solAttnMinTokens),
        extra_tokens: 256,
        sink_conditioning: 'exact_kv_and_rows',
        verbose: true,
      },
      _meta: { title: 'Sol-Attn Sparse Attention (Head/Tail Block Protection)' },
    };
    vModelRef = ['7_sol_attn', 0];
  }

  const headroomGb = Number(params.vram_headroom_gb ?? obvpmPreset.vramHeadroomGb);
  vGraph['8'] = {
    class_type: 'H3VramHeadroom',
    inputs: { model: vModelRef, enabled: headroomGb > 0, headroom_gb: headroomGb, count_guides: true },
  };
  vModelRef = ['8', 0];

  const effectiveSteps = Math.max(1, Math.min(50, Math.round(Number(params.steps ?? obvpmPreset.steps))));
  let lengthInput: number | [string, number] = frames;
  const project = String(params.project ?? params.projectId ?? params.base_folder ?? 'obvpm_main');

  if (isObvpm) {
    const rawPin = params.pinState ?? params.pin_state;
    const pinState =
      rawPin && typeof rawPin === 'object' ? JSON.stringify(rawPin) : String(rawPin ?? '');
    const sequence = typeof params.sequence === 'string' ? params.sequence : '';
    vGraph['10'] = {
      class_type: 'H3Timeline',
      inputs: {
        sequence,
        base_folder: project,
        preview_filename: 'obvpm_h3_preview',
        export_filename_prefix: 'full',
        crf,
        auto_add: false,
        pin_state: pinState,
        restore_groups: '[restore]',
        skip_restore_nodes: '[skip]',
        snap_cuts_to_grid: true,
        level_lock: true,
        level_lock_frames: 12,
        level_lock_flicker: true,
        crossfade: true,
        crossfade_frames: 0,
        audio_declick: true,
        level_lock_local: false,
        duration_seconds: durationSec,
        upscaling: false,
      },
    };
    lengthInput = ['10', 1];
  }

  let condRef: [string, number];
  let latentRef: [string, number];

  // Wire RefPacks (`BExplainsLoadRefPack` -> `BExplainsAddRefPack` -> `BExplainsRefPackToH3`) if provided
  if (opts.sceneFilename || slots.length > 0) {
    let refsOut: [string, number] | undefined;
    if (opts.sceneFilename) {
      const sceneNodeId = String(nextId++);
      vGraph[sceneNodeId] = {
        class_type: 'BExplainsLoadRefPacksReferences',
        inputs: { filename: opts.sceneFilename },
      };
      refsOut = [sceneNodeId, 0];
    }
    for (const slot of slots) {
      const loadRpId = String(nextId++);
      vGraph[loadRpId] = {
        class_type: 'BExplainsLoadRefPack',
        inputs: { filename: slot.filename, enabled: slot.enabled !== false },
      };
      const addRpId = String(nextId++);
      vGraph[addRpId] = {
        class_type: 'BExplainsAddRefPack',
        inputs: {
          refpack: [loadRpId, 0],
          role: slot.role || 'character',
          ...(refsOut ? { references: refsOut } : {}),
        },
      };
      refsOut = [addRpId, 0];
    }

    vGraph['refpack_to_h3'] = {
      class_type: 'BExplainsRefPackToH3',
      inputs: {
        model: vModelRef,
        clip: vClipRef,
        vae: ['3', 0],
        references: refsOut!,
        prompt: promptText,
        negative_prompt: negativePrompt,
        width,
        height,
        length: lengthInput,
        auto_outfit: Boolean(params.auto_outfit ?? false),
        allow_raw_prompt: Boolean(params.allow_raw_prompt ?? false),
        log_performance: true,
        compress_motion: Boolean(params.compress_motion),
        generation_mode: 'Video',
      },
    };
    vModelRef = ['refpack_to_h3', 0];
    condRef = ['refpack_to_h3', 1];
    latentRef = ['refpack_to_h3', 3];
  } else {
    const ref2vInputs: Record<string, unknown> = {
      clip: vClipRef,
      vae: ['3', 0],
      audio_vae: ['4', 0],
      prompt: promptText,
      width,
      height,
      length: lengthInput,
      ref_image_size: params.ref_image_size === 'max' ? 'max' : 'match',
    };
    const rawRefImgs = collectUniqueRefImages(params, 6);
    rawRefImgs.forEach((imgPath, idx) => {
      const loadRefId = `load_ref_${idx}`;
      vGraph[loadRefId] = {
        class_type: 'LoadImage',
        inputs: { image: imgPath },
      };
      ref2vInputs[`ref_images.ref_image_${idx}`] = [loadRefId, 0];
    });
    const refAudio = String(params.ref_audio_1 ?? params.audio ?? '').trim();
    if (refAudio && refAudio !== '(none)') {
      vGraph['load_audio_0'] = {
        class_type: 'LoadAudio',
        inputs: { audio: refAudio },
      };
      ref2vInputs['ref_audios.ref_audio_0'] = ['load_audio_0', 0];
    }
    vGraph['11'] = {
      class_type: 'MiniMaxH3ReferenceToVideo',
      inputs: ref2vInputs,
    };
    condRef = ['11', 0];
    latentRef = ['11', 1];
  }

  const firstFrame = String(params.firstFrame ?? params.first_frame ?? '').trim();
  const lastFrame = String(params.lastFrame ?? params.last_frame ?? '').trim();
  if (firstFrame && firstFrame !== '(none)') {
    const ffLoadId = String(nextId++);
    const ffGuideId = String(nextId++);
    vGraph[ffLoadId] = { class_type: 'LoadImage', inputs: { image: firstFrame } };
    vGraph[ffGuideId] = {
      class_type: 'MiniMaxH3AddGuide',
      inputs: {
        positive: condRef,
        vae: ['3', 0],
        latent: latentRef,
        image: [ffLoadId, 0],
        frame_idx: 0,
      },
    };
    condRef = [ffGuideId, 0];
  }
  if (lastFrame && lastFrame !== '(none)') {
    const lfLoadId = String(nextId++);
    const lfGuideId = String(nextId++);
    vGraph[lfLoadId] = { class_type: 'LoadImage', inputs: { image: lastFrame } };
    vGraph[lfGuideId] = {
      class_type: 'MiniMaxH3AddGuide',
      inputs: {
        positive: condRef,
        vae: ['3', 0],
        latent: latentRef,
        image: [lfLoadId, 0],
        frame_idx: -1,
      },
    };
    condRef = [lfGuideId, 0];
  }

  let sampleCondRef = condRef;
  let sampleLatentRef = latentRef;
  if (isObvpm) {
    vGraph['12'] = {
      class_type: 'H3MCtxApplyPins',
      inputs: {
        conditioning: condRef,
        latent: latentRef,
        video_vae: ['3', 0],
        audio_vae: ['4', 0],
        pin_specs: ['10', 0],
        snap_window_down_to_available: true,
        freeze_audio: false,
        masked_audio_feather: 8,
        audio_denoise: 0.0,
      },
    };
    sampleCondRef = ['12', 0];
    sampleLatentRef = ['12', 1];
  }

  vGraph['13'] = { class_type: 'RandomNoise', inputs: { noise_seed: seed } };
  vGraph['14'] = { class_type: 'BasicGuider', inputs: { model: vModelRef, conditioning: sampleCondRef } };
  vGraph['15'] = {
    class_type: 'KSamplerSelect',
    inputs: { sampler_name: String(params.sampler_name ?? params.sampler ?? obvpmPreset.samplerName) },
  };

  const manualSigmas = String(
    params.manual_sigmas ?? (params.steps === undefined ? (obvpmPreset.manualSigmas ?? '') : ''),
  ).trim();
  if (manualSigmas) {
    vGraph['16'] = {
      class_type: 'ManualSigmas',
      inputs: { sigmas: manualSigmas },
      _meta: { title: 'SweetsmileV2 9-Step Few-Step ManualSigmas' },
    };
  } else {
    vGraph['16'] = {
      class_type: 'BasicScheduler',
      inputs: {
        model: vModelRef,
        scheduler: String(params.scheduler ?? obvpmPreset.scheduler),
        steps: effectiveSteps,
        denoise: Number(params.denoise ?? 1.0),
      },
    };
  }

  vGraph['17'] = {
    class_type: 'SamplerCustomAdvanced',
    inputs: {
      noise: ['13', 0],
      guider: ['14', 0],
      sampler: ['15', 0],
      sigmas: ['16', 0],
      latent_image: sampleLatentRef,
    },
  };
  vGraph['18'] = {
    class_type: 'LTXVSeparateAVLatent',
    inputs: { av_latent: ['17', 0] },
  };
  vGraph['19'] = {
    class_type: 'VAEDecode',
    inputs: { samples: ['18', 0], vae: ['3', 0] },
  };
  vGraph['20'] = {
    class_type: 'VAEDecodeAudio',
    inputs: { samples: ['18', 1], vae: ['4', 0] },
  };

  if (isObvpm) {
    const clipPrefix =
      String(params.filename_prefix ?? 'clip').replace(/[^A-Za-z0-9._-]/g, '_') || 'clip';
    vGraph['21'] = {
      class_type: 'H3TrimAndSaveVideoWithMCtx',
      inputs: {
        samples: ['17', 0],
        images: ['19', 0],
        audio: ['20', 0],
        pins: ['12', 2],
        conditioning: ['12', 0],
        base_folder: project,
        filename_prefix: clipPrefix,
        crf,
        save_conditioning: params.save_conditioning !== false,
        metadata: JSON.stringify({
          studioSettings: {
            prompt: promptText,
            baseFolder: project,
            width,
            height,
            durationSeconds: durationSec,
            preset: obvpmPreset.id,
            firstFrame: firstFrame && firstFrame !== '(none)' ? firstFrame : '',
            lastFrame: lastFrame && lastFrame !== '(none)' ? lastFrame : '',
            ...(slots.length > 0 ? { refPacks: slots } : {}),
            ...(opts.sceneFilename ? { sceneFilename: opts.sceneFilename } : {}),
            seed,
          },
        }),
      },
    };
    vGraph['22'] = {
      class_type: 'H3ResultPreview',
      inputs: { path: ['21', 0] },
    };
  } else {
    vGraph['21'] = {
      class_type: 'CreateVideo',
      inputs: { images: ['19', 0], audio: ['20', 0], fps: 24.0 },
    };
    vGraph['22'] = {
      class_type: 'SaveVideo',
      inputs: {
        video: ['21', 0],
        filename_prefix: prefix,
        format: 'mp4',
        codec: 'h264',
      },
    };
  }

  return {
    workflow: vGraph,
    digest: computeWorkflowDigest(vGraph),
    modality: 'video',
    seedUsed: seed,
    targetName: catalogModel?.name || unifiedCapsule?.templateName || opts.modelId || 'OBVPM v5 Video Workflow',
    vramRequiredGb: catalogModel?.vramRequiredGb ?? 48,
  };
}
