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

  it('preserves Ollama completion reason and token counts for truncation-aware callers', async () => {
    const provider = new OllamaTextProvider({ runExclusive: async (fn:any) => fn() } as never);
    const fetch=jest.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      response:'{"title":"Incomplete',done:true,done_reason:'length',prompt_eval_count:420,eval_count:2400,
    })));
    await expect(provider.generate({model:'local',prompt:'story',numPredict:2400,numCtx:8192})).resolves.toMatchObject({
      text:'{"title":"Incomplete',doneReason:'length',completionTokens:2400,promptTokens:420,
    });
    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toMatchObject({stream:false,keep_alive:0,options:{num_predict:2400,num_ctx:8192}});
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
