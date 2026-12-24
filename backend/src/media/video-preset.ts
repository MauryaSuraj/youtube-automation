import * as path from 'node:path';

export const VIDEO_PRESETS = ['fast', 'quality', 'custom'] as const;
export type VideoPreset = typeof VIDEO_PRESETS[number];
type PresetConfig = {
  mode: VideoPreset;
  workflowPath: string;
  environment: NodeJS.ProcessEnv;
  outputScale: number;
  maxDurationSeconds: number;
};

/** Legacy custom graphs remain opt-in; bundled presets are explicitly selected. */
export function resolveVideoPreset(requested?: VideoPreset, config: NodeJS.ProcessEnv = process.env): PresetConfig | null {
  if (config.COMFYUI_ENABLED !== 'true') return null;
  const mode = requested ?? (config.COMFYUI_VIDEO_PRESET?.trim() || (config.COMFYUI_VIDEO_WORKFLOW_PATH?.trim() ? 'custom' : ''));
  if (!mode) return null;
  if (!(VIDEO_PRESETS as readonly string[]).includes(mode)) throw new Error('Invalid COMFYUI_VIDEO_PRESET: use fast, quality or custom');
  if (mode === 'custom') {
    const workflowPath = config.COMFYUI_VIDEO_WORKFLOW_PATH?.trim();
    if (!workflowPath) throw new Error('Custom mode requires COMFYUI_VIDEO_WORKFLOW_PATH');
    return { mode, workflowPath, environment: config, outputScale: 1, maxDurationSeconds: 15 };
  }
  const directory = config.COMFYUI_VIDEO_PRESET_DIR?.trim() || path.resolve(process.cwd(), '../comfyui-workflows');
  const quality = mode === 'quality';
  return {
    mode: quality ? 'quality' : 'fast',
    workflowPath: path.join(directory, 'ltx-' + mode + '-api.json'),
    environment: { ...config, COMFYUI_VIDEO_WIDTH: quality ? '320' : '448',
      COMFYUI_VIDEO_HEIGHT: quality ? '576' : '800', COMFYUI_VIDEO_FPS: '16', COMFYUI_VIDEO_FRAME_MULTIPLE: '8' },
    outputScale: quality ? 2 : 1,
    maxDurationSeconds: 5,
  };
}
