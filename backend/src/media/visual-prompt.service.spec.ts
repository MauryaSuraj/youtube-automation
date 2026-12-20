import { BadRequestException } from '@nestjs/common';
import { VisualPromptService } from './visual-prompt.service';

describe('VisualPromptService', () => {
  const models = { resolve: jest.fn().mockResolvedValue('local-model') };
  const ollama = { generate: jest.fn() };
  const service = new VisualPromptService(models as never, ollama as never);
  const channel = { id: 'channel', niche: 'stories', subNiche: null, contentFormat: 'animation' };

  it.each([
    ['कृष्ण और सुदामा मित्रता', 'Krishna welcomes his old friend Sudama into a palace courtyard.'],
    ['गांव में हास्य दृश्य', 'A village comedy scene with neighbors laughing beside a cart.'],
    ['तकनीक पर एक दृश्य', 'A technology presenter demonstrates a laptop in a modern studio.'],
  ])('preserves the source for %s without injecting a shared devotional setting', async (source, result) => {
    ollama.generate.mockResolvedValueOnce({ text: JSON.stringify({ prompt: result }) });
    const generated = await service.generate(channel, {
      sceneTitle: source,
      narration: source,
      visualDescription: source,
      imagePrompt: source,
    });
    expect(generated.prompt).toBe(result);
    expect(generated.instructions).toContain(source);
    expect(generated.instructions).not.toContain('temple');
  });

  it('rejects missing and invalid prompts', async () => {
    const scene = { sceneTitle: 'Title', narration: 'Narration', visualDescription: 'Visual', imagePrompt: null };
    await expect(service.generate(channel, scene)).rejects.toBeInstanceOf(BadRequestException);
    ollama.generate.mockResolvedValueOnce({ text: '{"prompt":"केवल हिंदी"}' });
    await expect(service.generate(channel, { ...scene, imagePrompt: 'एक दृश्य' })).rejects.toBeInstanceOf(BadRequestException);
  });
});