import { randomInt } from 'node:crypto';

export interface VideoWorkflowRequest {
  prompt: string;
  negativePrompt?: string;
  durationSeconds: number;
  imageFilename?: string;
  seed?: number;
}

export function prepareVideoWorkflow(raw: unknown, request: VideoWorkflowRequest, config = process.env) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Export a ComfyUI API-format workflow object');
  const graph = structuredClone(raw) as Record<string, { class_type?: unknown; inputs?: unknown }>;
  const width = Number(config.COMFYUI_VIDEO_WIDTH ?? 384), height = Number(config.COMFYUI_VIDEO_HEIGHT ?? 640);
  const fps = Number(config.COMFYUI_VIDEO_FPS ?? 16), multiple = Number(config.COMFYUI_VIDEO_FRAME_MULTIPLE ?? 8);
  if (![width,height].every(n => Number.isInteger(n) && n >= 64 && n <= 1920 && n % 8 === 0) ||
      !Number.isInteger(fps) || fps < 8 || fps > 30 || !Number.isInteger(multiple) || multiple < 1 || multiple > 16 ||
      !Number.isInteger(request.durationSeconds) || request.durationSeconds < 1 || request.durationSeconds > 15) {
    throw new Error('Invalid video dimensions, frame rate, frame alignment or shot duration');
  }
  const seed = request.seed ?? randomInt(0, 2 ** 48 - 1);
  if (!Number.isSafeInteger(seed) || seed < 0) throw new Error('Invalid seed');
  const frames = Math.ceil(request.durationSeconds * fps / multiple) * multiple + 1;
  const replacements: Record<string, string | number> = {
    '{{prompt}}': request.prompt, '{{negative_prompt}}': request.negativePrompt ?? '',
    '{{width}}': width, '{{height}}': height, '{{fps}}': fps, '{{frames}}': frames,
    '{{duration_seconds}}': request.durationSeconds, '{{seed}}': seed,
    '{{image}}': request.imageFilename ?? '',
  };
  const used = new Set<string>();
  const replace = (value: unknown): unknown => {
    if (typeof value === 'string' && value.startsWith('{{') && value.endsWith('}}')) {
      if (!(value in replacements)) throw new Error('Unknown video workflow placeholder: ' + value);
      used.add(value);
      return replacements[value];
    }
    if (Array.isArray(value)) return value.map(replace);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key,item]) => [key,replace(item)]));
    return value;
  };
  for (const node of Object.values(graph)) {
    if (!node || typeof node.class_type !== 'string' || !node.inputs || typeof node.inputs !== 'object' || Array.isArray(node.inputs)) {
      throw new Error('Invalid API workflow node');
    }
    node.inputs = replace(node.inputs);
  }
  if (!used.has('{{prompt}}') || !used.has('{{seed}}') || (!used.has('{{frames}}') && !used.has('{{duration_seconds}}'))) {
    throw new Error('Video workflow requires prompt, seed and frames/duration placeholders');
  }
  if (used.has('{{image}}') && !request.imageFilename) throw new Error('Image-to-video workflow requires a reference image');
  return { graph, settings: { width, height, fps, frames, seed, referenceConditioning: used.has('{{image}}') },
    nodeTypes: [...new Set(Object.values(graph).map(node => node.class_type as string))] };
}
