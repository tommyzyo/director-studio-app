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
  const graph: Record<string, Record<string, unknown>> = {
    '1': {
      class_type: 'UNETLoader',
      inputs: {
        unet_name: isFlux ? 'flux1-dev-fp8.safetensors' : unetModel,
        weight_dtype: 'default',
      },
    },
    '2': {
      class_type: 'CLIPLoader',
      inputs: {
        clip_name: clipModel,
        type: isFlux ? 'flux2' : 'minimax',
        device: 'default',
      },
    },
    '3': {
      class_type: 'VAELoader',
      inputs: { vae_name: vaeModel },
    },
  };

  let modelRef: [string, number] = ['1', 0];
  let clipRef: [string, number] = ['2', 0];
  let nextNodeId = 10;

  // Mount optional LoRAs cleanly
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

  const slots = normalizeRefPackSlots(opts.refPacks);

  if (modality === 'image' && !isFlux) {
    const mp = Number(params.megapixels ?? (opts.modelId === 'p-h3-image/8k' ? 33.2 : 4.0));
    const { width, height } =
      typeof params.width === 'number' && typeof params.height === 'number'
        ? {
            width: Math.max(512, Math.round(Number(params.width) / 32) * 32),
            height: Math.max(512, Math.round(Number(params.height) / 32) * 32),
          }
        : parseAspectDimensions(params.aspect_ratio ?? params.target_aspect_ratio ?? '16:9', mp, false);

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
    let imgPosRef: [string, number] = ['5', 0];

    if (opts.sceneFilename || slots.length > 0) {
      const rpNodeId = String(nextNodeId++);
      graph[rpNodeId] = {
        class_type: 'BExplainsRefPackToH3',
        inputs: {
          positive: imgPosRef,
          ...(opts.sceneFilename ? { scene_filename: opts.sceneFilename } : {}),
          ...(slots.length > 0 ? { refpack_slots_json: JSON.stringify(slots) } : {}),
        },
      };
      imgPosRef = [rpNodeId, 0];
    }

    graph['6'] = {
      class_type: 'ConditioningZeroOut',
      inputs: { conditioning: imgPosRef },
    };
    graph['7'] = {
      class_type: 'KSampler',
      inputs: {
        model: modelRef,
        positive: imgPosRef,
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
    graph['8'] = {
      class_type: 'VAEDecode',
      inputs: { samples: ['7', 0], vae: ['3', 0] },
    };
    graph['9'] = {
      class_type: 'SaveImage',
      inputs: { images: ['8', 0], filename_prefix: prefix },
    };
  } else if (modality === 'image') {
    // FLUX / Generic SD3 image branch
    const mp = Number(params.megapixels ?? 4.0);
    const { width, height } = parseAspectDimensions(params.aspect_ratio ?? '16:9', mp, false);
    graph['4'] = { class_type: 'CLIPTextEncode', inputs: { text: promptText, clip: clipRef } };
    graph['5'] = { class_type: 'CLIPTextEncode', inputs: { text: negativePrompt, clip: clipRef } };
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
    graph['8'] = { class_type: 'VAEDecode', inputs: { samples: ['7', 0], vae: ['3', 0] } };
    graph['9'] = { class_type: 'SaveImage', inputs: { images: ['8', 0], filename_prefix: prefix } };
  } else if (modality === 'audio') {
    graph['4'] = { class_type: 'CLIPTextEncode', inputs: { text: promptText, clip: clipRef } };
    graph['6'] = {
      class_type: 'MiniMaxH3AudioSynthesize',
      inputs: {
        model: modelRef,
        positive: ['4', 0],
        text: String(params.text ?? promptText),
        duration_seconds: Number(params.durationSeconds ?? 10),
        seed,
      },
    };
    graph['7'] = {
      class_type: 'SaveAudio',
      inputs: { audio: ['6', 0], filename_prefix: prefix },
    };
  } else {
    graph['4'] = { class_type: 'CLIPTextEncode', inputs: { text: promptText, clip: clipRef } };
    graph['5'] = { class_type: 'CLIPTextEncode', inputs: { text: negativePrompt, clip: clipRef } };
    let positiveRef: [string, number] = ['4', 0];
    if (opts.sceneFilename || slots.length > 0) {
      const rpNodeId = String(nextNodeId++);
      graph[rpNodeId] = {
        class_type: 'BExplainsRefPackToH3',
        inputs: {
          positive: positiveRef,
          ...(opts.sceneFilename ? { scene_filename: opts.sceneFilename } : {}),
          ...(slots.length > 0 ? { refpack_slots_json: JSON.stringify(slots) } : {}),
        },
      };
      positiveRef = [rpNodeId, 0];
    }
    // Video / OBVPM / Hybrid H3 Pipeline
    const durationSec = Number(params.durationSeconds ?? params.durationSec ?? 6);
    const frames = snapFramesToH3Grid(durationSec, 24);
    const is2k =
      opts.modelId?.includes('2k') ||
      opts.modelId?.includes('2x') ||
      opts.modelId?.includes('upscale') ||
      params.preset === 'upscale_detail_vae_2x_clean';
    const { width, height } =
      typeof params.width === 'number' && typeof params.height === 'number'
        ? { width: Number(params.width), height: Number(params.height) }
        : parseAspectDimensions(params.aspect ?? '16:9', is2k ? 3.6 : 0.92, true);

    const obvpmMode = typeof params.mode === 'string' ? params.mode : undefined;
    graph['6'] = {
      class_type: obvpmMode ? 'OBVPMTimelineLatentSource' : 'EmptyMiniMaxH3LatentVideo',
      inputs: {
        width,
        height,
        length: frames,
        batch_size: 1,
        ...(obvpmMode ? { mode: obvpmMode } : {}),
        ...(typeof params.project === 'string' ? { project: params.project } : {}),
        ...(typeof params.fromClipIndex === 'number' ? { from_clip_index: params.fromClipIndex } : {}),
        ...(typeof params.toClipIndex === 'number' ? { to_clip_index: params.toClipIndex } : {}),
        ...(typeof params.firstFrame === 'string' && params.firstFrame ? { first_frame: params.firstFrame } : {}),
        ...(typeof params.lastFrame === 'string' && params.lastFrame ? { last_frame: params.lastFrame } : {}),
      },
    };

    graph['7'] = {
      class_type: 'SelfLiftAvatarH3Sampler',
      inputs: {
        model: modelRef,
        positive: positiveRef,
        negative: ['5', 0],
        latent: ['6', 0],
        seed,
        steps,
        preset: String(params.preset ?? 'sweetsmile_v2_9step_hq'),
        denoise: Number(params.denoise ?? 1.0),
      },
    };

    graph['8'] = {
      class_type: 'MiniMaxH3VAEDecodeFast',
      inputs: { samples: ['7', 0], vae: ['3', 0] },
    };

    graph['9'] = {
      class_type: obvpmMode ? 'OBVPMContextArchive' : 'VHS_VideoCombine',
      inputs: {
        images: ['8', 0],
        frame_rate: 24,
        filename_prefix: prefix,
        format: 'video/h265-mp4',
        pix_fmt: 'yuv420p10le',
        crf: 12,
        ...(typeof params.project === 'string' ? { project: params.project } : {}),
      },
    };
  }

  return {
    workflow: graph,
    digest: computeWorkflowDigest(graph),
    modality,
    seedUsed: seed,
    targetName: catalogModel?.name || capsule?.templateName || opts.modelId || opts.templateId || 'Workflow',
    vramRequiredGb: catalogModel?.vramRequiredGb ?? (modality === 'video' ? 48 : 22),
  };
}
