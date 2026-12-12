/**
 * Synthesizes and parameterizes ComfyUI API prompt graphs for Director Studio's
 * MiniMax-H3, OBVPM, RefPacks, FLUX, and post-processing models & templates.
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

function parseAspectDimensions(aspect: unknown, megapixels = 4, isVideo = false): { width: number; height: number } {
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
    // Align to 32px latent grid for MiniMax-H3 video generation
    const targetPixels = Math.max(0.4, Math.min(4.0, Number(megapixels || 0.92))) * 1_000_000;
    const scale = Math.sqrt(targetPixels / (rw * rh));
    const width = Math.max(320, Math.round((rw * scale) / 32) * 32);
    const height = Math.max(320, Math.round((rh * scale) / 32) * 32);
    return { width, height };
  }

  const targetPixels = Math.max(1.0, Math.min(34.0, Number(megapixels || 4.0))) * 1_000_000;
  const scale = Math.sqrt(targetPixels / (rw * rh));
  // MiniMaxH3ImageConditioning enforces step=32 alignment for width and height.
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
  const capsule = H3_COLD_START_CAPSULES.find(
    (c) => c.templateId === (opts.templateId || catalogModel?.backingTemplateId),
  );

  const modality: 'image' | 'video' | 'audio' =
    catalogModel?.category === 'image' || catalogModel?.category === 't2i'
      ? 'image'
      : catalogModel?.category === 'audio' || catalogModel?.category === 'tts'
        ? 'audio'
        : 'video';

  const unetModel =
    capsule?.models.find((m) => m.role === 'unet')?.filename ||
    (modality === 'image'
      ? 'minimax_h3_image_pruned_int8_convrot.safetensors'
      : 'minimax_h3_hybrid_fl2va_ref2va_b25-49-int8.safetensors');
  const clipModel =
    capsule?.models.find((m) => m.role === 'clip')?.filename ||
    'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors';
  const vaeModel =
    capsule?.models.find((m) => m.role === 'vae')?.filename ||
    (modality === 'image' ? 'minimax_h3_image_vae_fp16.safetensors' : 'minimax_h3_video_vae_fp16.safetensors');

  const promptText = String(
    params.prompt ?? params.instruction ?? params.text ?? 'Cinematic 35mm frame, crisp natural lighting.',
  );
  const negativePrompt = String(params.negativePrompt ?? '');
  const steps = Number(params.steps ?? (modality === 'image' ? 6 : 9));

  const isFlux = opts.modelId?.startsWith('flux-') ?? false;
  const isKrea2 =
    (opts.modelId?.startsWith('krea') ?? false) ||
    String(params.engine || '').toLowerCase() === 'krea2';
  const slots = normalizeRefPackSlots(opts.refPacks);

  // ==========================================================================
  // Branch A: OBVPM 3D Latent Joint Upscale (`minimax-h3-obvpm/upscale`)
  // ==========================================================================
  if (opts.modelId === 'minimax-h3-obvpm/upscale' || opts.templateId === 'tpl_minimax_h3_obvpm_upscale') {
    const project = String(params.project ?? params.projectId ?? 'obvpm_main');
    const sequence = String(params.sequence ?? '');
    const targetMp = Math.max(1.0, Math.min(4.2, Number(params.targetMp ?? params.megapixels ?? 2.1)));
    const upscaleGraph: Record<string, Record<string, unknown>> = {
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
        inputs: { model: ['7', 0], enabled: true, headroom_gb: 2.0, count_guides: true },
      },
      '10': {
        class_type: 'H3ContextWindows',
        inputs: { model: ['8', 0], window_seconds: 5.0, overlap_seconds: 1.25 },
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
        inputs: { sampler_name: 'euler' },
      },
      '30': {
        class_type: 'BasicScheduler',
        inputs: {
          model: ['10', 0],
          scheduler: 'beta',
          steps: Number(params.steps ?? 3),
          denoise: Number(params.denoise ?? 0.2),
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
          filename_prefix: 'upscale',
          crf: 14,
          window_seconds: 5.0,
        },
      },
      '34': {
        class_type: 'H3ResultPreview',
        inputs: { path: ['33', 0] },
      },
    };
    return {
      workflow: upscaleGraph,
      digest: computeWorkflowDigest(upscaleGraph),
      modality: 'video',
      seedUsed: seed,
      targetName: catalogModel?.name || 'OBVPM 2K Joint Upscale',
      vramRequiredGb: 48,
    };
  }

  // ==========================================================================
  // Branch B: Image Generation (MiniMax-H3-Image, Krea 2 Turbo, FLUX)
  // ==========================================================================
  if (modality === 'image') {
    const graph: Record<string, Record<string, unknown>> = {
      '1': {
        class_type: 'UNETLoader',
        inputs: {
          unet_name: isKrea2
            ? 'krea2_turbo_fp8_scaled.safetensors'
            : isFlux
              ? 'flux1-dev-fp8.safetensors'
              : unetModel,
          weight_dtype: 'default',
        },
      },
      '2': {
        class_type: 'CLIPLoader',
        inputs: {
          clip_name: isKrea2 ? 'qwen3vl_4b_fp8_scaled.safetensors' : clipModel,
          type: isKrea2 ? 'krea2' : isFlux ? 'flux2' : 'minimax',
          device: 'default',
        },
      },
      '3': {
        class_type: 'VAELoader',
        inputs: {
          vae_name: isKrea2 ? 'qwen_image_vae.safetensors' : vaeModel,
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

    const mp = Number(
      params.megapixels ?? (opts.modelId === 'p-h3-image/8k' ? 33.2 : isKrea2 ? 2.1 : 4.0),
    );
    const { width, height } =
      typeof params.width === 'number' && typeof params.height === 'number'
        ? {
            width: Math.max(512, Math.round(Number(params.width) / 32) * 32),
            height: Math.max(512, Math.round(Number(params.height) / 32) * 32),
          }
        : parseAspectDimensions(params.aspect_ratio ?? params.target_aspect_ratio ?? '16:9', mp, false);

    if (!isFlux && !isKrea2) {
      const condInputs: Record<string, unknown> = {
        clip: clipRef,
        vae: ['3', 0],
        prompt: promptText,
        width,
        height,
      };
      if (typeof params.referenceImage === 'string' && params.referenceImage.trim()) {
        const loadId = String(nextNodeId++);
        graph[loadId] = {
          class_type: 'LoadImage',
          inputs: { image: params.referenceImage.trim() },
        };
        condInputs.image_1 = [loadId, 0];
      }
      graph['5'] = {
        class_type: 'MiniMaxH3ImageConditioning',
        inputs: condInputs,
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
          steps: Number(params.steps ?? (isKrea2 ? 6 : steps)),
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
      targetName: catalogModel?.name || capsule?.templateName || opts.modelId || 'Image Workflow',
      vramRequiredGb: catalogModel?.vramRequiredGb ?? 22,
    };
  }

  // ==========================================================================
  // Branch C: Audio Generation
  // ==========================================================================
  if (modality === 'audio') {
    const audioGraph: Record<string, Record<string, unknown>> = {
      '1': { class_type: 'UNETLoader', inputs: { unet_name: unetModel, weight_dtype: 'default' } },
      '2': { class_type: 'CLIPLoader', inputs: { clip_name: clipModel, type: 'minimax', device: 'default' } },
      '4': { class_type: 'CLIPTextEncode', inputs: { text: promptText, clip: ['2', 0] } },
      '6': {
        class_type: 'MiniMaxH3AudioSynthesize',
        inputs: {
          model: ['1', 0],
          positive: ['4', 0],
          text: String(params.text ?? promptText),
          duration_seconds: Number(params.durationSeconds ?? 10),
          seed,
        },
      },
      '7': { class_type: 'SaveAudio', inputs: { audio: ['6', 0], filename_prefix: prefix } },
    };
    return {
      workflow: audioGraph,
      digest: computeWorkflowDigest(audioGraph),
      modality: 'audio',
      seedUsed: seed,
      targetName: catalogModel?.name || opts.modelId || 'Audio Workflow',
      vramRequiredGb: catalogModel?.vramRequiredGb ?? 12,
    };
  }

  // ==========================================================================
  // Branch D: Joint Audio+Video & OBVPM Multi-Shot (.mctx / .cond) Generation
  // ==========================================================================
  const isObvpm =
    opts.modelId === 'minimax-h3-obvpm/generate' ||
    opts.templateId === 'tpl_minimax_h3_obvpm_generate' ||
    typeof params.mode === 'string';
  const durationSec = Number(params.durationSeconds ?? params.durationSec ?? 5.0);
  const frames = snapFramesToH3Grid(durationSec, 24);
  const is2k =
    !isObvpm &&
    (opts.modelId?.includes('2k') ||
      opts.modelId?.includes('2x') ||
      params.preset === 'upscale_detail_vae_2x_clean');
  const { width, height } =
    typeof params.width === 'number' && typeof params.height === 'number'
      ? {
          width: Math.max(320, Math.round(Number(params.width) / 32) * 32),
          height: Math.max(320, Math.round(Number(params.height) / 32) * 32),
        }
      : parseAspectDimensions(params.aspect ?? '16:9', 0.52, true);

  const videoUnet = opts.modelId?.includes('10eros')
    ? '10Eros_Max_h3_8stepTURBO_beta7.safetensors'
    : 'minimax_h3_hybrid_fl2va_ref2va_b25-49-int8.safetensors';

  const vGraph: Record<string, Record<string, unknown>> = {
    '1': {
      class_type: 'UNETLoader',
      inputs: { unet_name: videoUnet, weight_dtype: 'default' },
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
        vae_name: is2k ? 'MiniMax-H3-X2-Detail-v1.safetensors' : 'minimax_h3_video_vae_fp16.safetensors',
      },
    },
    '4': {
      class_type: 'VAELoader',
      inputs: { vae_name: 'minimax_h3_audio_vae_fp32.safetensors' },
    },
    '5': {
      class_type: 'ModelAttentionBackend',
      inputs: { model: ['1', 0], attention: 'pytorch attention' },
    },
  };

  let vModelRef: [string, number] = ['5', 0];
  let vClipRef: [string, number] = ['2', 0];
  let nextId = 40;

  // Apply 4-step DMAD Distill Turbo LoRA by default (sealed in Director_Colab_CUDA capsule)
  const useDefaultTurbo = params.disableTurboLora !== true && !videoUnet.includes('8stepTURBO');
  if (useDefaultTurbo) {
    vGraph['6'] = {
      class_type: 'LoraLoaderModelOnly',
      inputs: {
        model: vModelRef,
        lora_name: 'dmad_minimax_h3_4step_full_critic_comfyui.safetensors',
        strength_model: 1.0,
      },
    };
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
    inputs: { model: vModelRef, shift_video: 12.0, shift_audio: 3.0 },
  };
  vGraph['8'] = {
    class_type: 'H3VramHeadroom',
    inputs: { model: ['7', 0], enabled: true, headroom_gb: 2.0, count_guides: true },
  };
  vModelRef = ['8', 0];

  const effectiveSteps = Number(params.steps ?? (useDefaultTurbo ? 4 : 8));
  let lengthInput: number | [string, number] = frames;

  if (isObvpm) {
    const project = String(params.project ?? params.projectId ?? 'obvpm_main');
    const pinState = typeof params.pinState === 'string' ? params.pinState : '';
    const sequence = typeof params.sequence === 'string' ? params.sequence : '';
    vGraph['10'] = {
      class_type: 'H3Timeline',
      inputs: {
        sequence,
        base_folder: project,
        preview_filename: 'obvpm_h3_preview',
        export_filename_prefix: 'full',
        crf: 14,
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

    vGraph['11'] = {
      class_type: 'BExplainsRefPackToH3',
      inputs: {
        model: vModelRef,
        clip: vClipRef,
        references: refsOut!,
        prompt: promptText,
        negative_prompt: negativePrompt,
        width,
        height,
        length: lengthInput,
        auto_outfit: false,
        allow_raw_prompt: promptText.includes('integrated_multimodal_description:'),
        vae: ['3', 0],
      },
    };
    vModelRef = ['11', 0];
    condRef = ['11', 1];
    latentRef = ['11', 3];
  } else {
    vGraph['11'] = {
      class_type: 'MiniMaxH3ReferenceToVideo',
      inputs: {
        clip: vClipRef,
        vae: ['3', 0],
        audio_vae: ['4', 0],
        prompt: promptText,
        width,
        height,
        length: lengthInput,
        ref_image_size: 'match',
      },
    };
    condRef = ['11', 0];
    latentRef = ['11', 1];
  }

  if (typeof params.firstFrame === 'string' && params.firstFrame.trim() && params.firstFrame !== '(none)') {
    const ffLoadId = String(nextId++);
    const ffGuideId = String(nextId++);
    vGraph[ffLoadId] = { class_type: 'LoadImage', inputs: { image: params.firstFrame.trim() } };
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
  if (typeof params.lastFrame === 'string' && params.lastFrame.trim() && params.lastFrame !== '(none)') {
    const lfLoadId = String(nextId++);
    const lfGuideId = String(nextId++);
    vGraph[lfLoadId] = { class_type: 'LoadImage', inputs: { image: params.lastFrame.trim() } };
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
    inputs: { sampler_name: String(params.sampler ?? 'euler') },
  };
  vGraph['16'] = {
    class_type: 'BasicScheduler',
    inputs: {
      model: vModelRef,
      scheduler: String(params.scheduler ?? 'simple'),
      steps: effectiveSteps,
      denoise: Number(params.denoise ?? 1.0),
    },
  };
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
  vGraph['19'] = is2k
    ? {
        class_type: 'MiniMaxH3VAEDecodeFast',
        inputs: {
          samples: ['18', 0],
          vae: ['3', 0],
          tiling: true,
          tile_size: 256,
          tile_overlap: 64,
          output_device: 'cpu',
          temporal_tiling: false,
          temporal_tile_frames: 85,
          temporal_context_frames: 39,
          seam_warning_threshold: 0.02,
        },
      }
    : {
        class_type: 'VAEDecode',
        inputs: { samples: ['18', 0], vae: ['3', 0] },
      };
  vGraph['20'] = {
    class_type: 'VAEDecodeAudio',
    inputs: { samples: ['18', 1], vae: ['4', 0] },
  };

  if (isObvpm) {
    const project = String(params.project ?? params.projectId ?? 'obvpm_main');
    vGraph['21'] = {
      class_type: 'H3TrimAndSaveVideoWithMCtx',
      inputs: {
        samples: ['17', 0],
        images: ['19', 0],
        audio: ['20', 0],
        pins: ['12', 2],
        conditioning: ['12', 0],
        base_folder: project,
        filename_prefix: 'clip',
        crf: 14,
        save_conditioning: true,
        metadata: '{}',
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
    targetName: catalogModel?.name || capsule?.templateName || opts.modelId || opts.templateId || 'Workflow',
    vramRequiredGb: catalogModel?.vramRequiredGb ?? 48,
  };
}
