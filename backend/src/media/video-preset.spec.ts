import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { resolveVideoPreset } from './video-preset';
import { prepareVideoWorkflow } from './video-workflow';

const directory = path.resolve(__dirname, '../../../comfyui-workflows');
const config = { COMFYUI_ENABLED: 'true', COMFYUI_VIDEO_PRESET_DIR: directory, COMFYUI_VIDEO_WIDTH: '384' };
const request = { prompt: 'A cinematic doorway', negativePrompt: 'text', durationSeconds: 3, imageFilename: 'reference.png', seed: 98172645 };

describe('bundled LTX presets', () => {
  it.each([['fast', 448, 800, 1, 1], ['quality', 320, 576, 2, 2]] as const)(
    'binds the proven %s API graph with exactly one output', (mode, width, height, scale, samplerCount) => {
      const preset = resolveVideoPreset(mode, config)!;
      const result = prepareVideoWorkflow(JSON.parse(readFileSync(preset.workflowPath, 'utf8')), request, preset.environment);
      expect(preset.outputScale).toBe(scale);
      expect(result.settings).toEqual({ width, height, fps: 16, frames: 49, seed: request.seed, referenceConditioning: true });
      const nodes = Object.values(result.graph);
      const saves = nodes.filter(node => node.class_type === 'SaveWEBM');
      expect(saves).toHaveLength(1);
      expect(saves[0].inputs).toMatchObject({ fps: 16, crf: 12, codec: 'vp9' });
      expect(nodes.filter(node => node.class_type === 'SamplerCustom')).toHaveLength(samplerCount);
      expect(result.graph['78'].inputs).toMatchObject({ image: 'reference.png' });
      if (mode === 'quality') {
        expect(result.graph['100'].inputs).toMatchObject({ sigmas: '0.9094, 0.7250, 0.4219, 0.0' });
        expect(result.graph['104'].inputs).toMatchObject({ images: ['103', 0] });
        expect(result.graph['99']).toBeUndefined();
      }
      for (const node of nodes) {
        for (const value of Object.values(node.inputs as Record<string, unknown>)) {
          if (Array.isArray(value)) expect(result.graph[value[0]]).toBeDefined();
          if (typeof value === 'string') expect(value).not.toMatch(/^\{\{/);
        }
      }
    },
  );
  it('preserves custom graphs, requires explicit default and never silently substitutes a mode', () => {
    expect(resolveVideoPreset(undefined, config)).toBeNull();
    expect(resolveVideoPreset(undefined, { ...config, COMFYUI_VIDEO_WORKFLOW_PATH: '/custom.json' }))
      .toMatchObject({ mode: 'custom', workflowPath: '/custom.json' });
    expect(resolveVideoPreset(undefined, { ...config, COMFYUI_VIDEO_PRESET: 'quality' })).toMatchObject({ mode: 'quality' });
    expect(resolveVideoPreset('fast', { ...config, COMFYUI_VIDEO_PRESET: 'quality' })).toMatchObject({ mode: 'fast' });
    expect(resolveVideoPreset('quality', { ...config, COMFYUI_ENABLED: 'false' })).toBeNull();
    expect(() => resolveVideoPreset(undefined, { ...config, COMFYUI_VIDEO_PRESET: 'typo' })).toThrow('Invalid');
  });
});
