import { ComfyUiImageProvider } from './comfyui-image-provider';
import { EspeakVoiceProvider } from './espeak-voice-provider';

describe('Phase 6 media providers', () => {
  it('reports ComfyUI unavailable when disabled', async () => {
    process.env.COMFYUI_ENABLED = 'false';
    const provider = new ComfyUiImageProvider();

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
});
