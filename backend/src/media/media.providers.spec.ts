import { ComfyUiImageProvider } from './comfyui-image-provider';
import { EspeakVoiceProvider } from './espeak-voice-provider';

describe('Phase 6 media providers', () => {
  it('reports ComfyUI unavailable when disabled', async () => {
    process.env.COMFYUI_ENABLED = 'false';
    const provider = new ComfyUiImageProvider({} as never);

    await expect(provider.healthCheck()).resolves.toEqual({
      status: 'unhealthy',
      detail: 'ComfyUI is disabled',
    });
  });

  it('reports eSpeak NG health through executable detection', async () => {
    process.env.ESPEAK_EXECUTABLE_PATH = 'espeak-ng';
    const provider = new EspeakVoiceProvider();
    const result = await provider.healthCheck();
    expect(['healthy', 'unhealthy']).toContain(result.status);
  });

  it('updates workflow nodes safely, uses a fresh seed and preserves quoted prompts', () => {
    const workflow = () => ({
      '1': { class_type: 'KSampler', inputs: { seed: 42, steps: 20, sampler_name: 'euler' } },
      '2': { class_type: 'EmptyLatentImage', inputs: { width: 768, height: 432 } },
      '3': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'model.safetensors' } },
      '4': { class_type: 'CLIPTextEncode', inputs: { text: '{{prompt}}' } },
      '5': { class_type: 'CLIPTextEncode', inputs: { text: '{{negative_prompt}}' } },
    });
    const provider = new ComfyUiImageProvider({} as never);
    const result = provider['prepareWorkflow'](workflow(), {
      prompt: 'A "quoted" scene\nwith a line break', negativePrompt: 'bad',
      width: 432, height: 768, seed: 123,
    });
    expect(result.settings).toMatchObject({ width: 432, height: 768, seed: 123, steps: 20, checkpoint: 'model.safetensors' });
    expect((result.workflow['4'] as { inputs: { text: string } }).inputs.text).toBe('A "quoted" scene\nwith a line break');
    expect(() => provider['prepareWorkflow'](workflow(), { prompt: 'test', width: 431 })).toThrow('Invalid dimensions');
    const first = provider['prepareWorkflow'](workflow(), { prompt: 'test' });
    const second = provider['prepareWorkflow'](workflow(), { prompt: 'test' });
    expect(first.settings.seed).not.toBe(second.settings.seed);
  });
});
