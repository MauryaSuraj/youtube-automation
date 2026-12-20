import { GpuSchedulerService } from '../redis/gpu-scheduler.service';
import { OllamaTextProvider } from './ollama-text-provider';

describe('Ollama GPU reservations', () => {
  afterEach(() => jest.restoreAllMocks());

  it.each([
    [404, 1],
    [500, 0],
  ])('releases only a confirmed rejection, not an uncertain HTTP %i failure', async (status, releases) => {
    const client = { set: jest.fn().mockResolvedValue('OK'), eval: jest.fn().mockResolvedValue(1) };
    const prisma = { gpuReservation: {
      createMany: jest.fn().mockResolvedValue({ count: 1 }),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    } };
    const provider = new OllamaTextProvider(new GpuSchedulerService({ client } as never, prisma as never));
    jest.spyOn(global, 'fetch').mockResolvedValue(new Response('provider error', { status }));
    await expect(provider.generate({ model: 'test', prompt: 'test' })).rejects.toThrow('provider error');
    expect(client.eval).toHaveBeenCalledTimes(releases);
  });

  it('requires a valid empty Ollama model list before stopped-work recovery', async () => {
    const provider = new OllamaTextProvider({} as never);
    const fetch = jest.spyOn(global, 'fetch');
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({ models: [{ name: 'model' }] })));
    await expect(provider.verifyNoLoadedModels()).rejects.toThrow('loaded models');
    fetch.mockResolvedValueOnce(new Response('{}'));
    await expect(provider.verifyNoLoadedModels()).rejects.toThrow('invalid');
    fetch.mockResolvedValueOnce(new Response('unavailable', { status: 503 }));
    await expect(provider.verifyNoLoadedModels()).rejects.toThrow('reservation retained');
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({ models: [] })));
    await expect(provider.verifyNoLoadedModels()).resolves.toBeUndefined();
  });
});
