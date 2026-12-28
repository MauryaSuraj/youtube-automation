import { ComfyUiImageProvider, ImageGenerationCancelled } from './comfyui-image-provider';
import { EspeakVoiceProvider } from './espeak-voice-provider';
import { GpuExecutionFinishedError, GpuExecutionUncertainError, GpuSchedulerService } from '../redis/gpu-scheduler.service';
import * as path from 'node:path';
import * as os from 'node:os';
import { promises as fs } from 'node:fs';

describe('Phase 6 media providers', () => {
  afterEach(() => jest.restoreAllMocks());
  const prisma = { gpuReservation: {
    createMany: jest.fn().mockResolvedValue({ count: 1 }),
    deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
  } };
  it('reports ComfyUI unavailable when disabled', async () => {
    process.env.COMFYUI_ENABLED = 'false';
    const provider = new ComfyUiImageProvider({} as never);

    await expect(provider.healthCheck()).resolves.toEqual({
      status: 'unhealthy',
      detail: 'ComfyUI is disabled',
    });
  });

  describe('ComfyUI configuration diagnostics', () => {
    let originalEnv: NodeJS.ProcessEnv;
    const provider = new ComfyUiImageProvider({} as never);
    const connected = { status: 'healthy' as const };
    const objectInfo = () => ({
      KSampler: { input: { required: { sampler_name: [['euler', 'heun','dpmpp_2m']] } } },
      CheckpointLoaderSimple: { input: { required: { ckpt_name: [['v1-5-pruned-emaonly.safetensors']] } } },
      EmptyLatentImage: {},
      CLIPTextEncode: {},
      VAEDecode: {},
      SaveImage: {},
    });

    beforeEach(() => {
      originalEnv = process.env;
      process.env = {
        ...process.env,
        COMFYUI_ENABLED: 'true',
        COMFYUI_WORKFLOW_PATH: path.resolve(process.cwd(), '..', 'comfyui-workflows', 'scene-image.json'),
      };
      delete process.env.COMFYUI_CHECKPOINT;
      delete process.env.COMFYUI_LAYERED_2D_CHECKPOINT;
      delete process.env.COMFYUI_SAMPLER;
      delete process.env.COMFYUI_STEPS;
    });
    afterEach(() => {
      process.env = originalEnv;
      jest.restoreAllMocks();
    });

    it('checks configured nodes, checkpoint and sampler without starting inference', async () => {
      const fetch = jest.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify(objectInfo())));
      await expect(provider.configurationCheck(connected)).resolves.toMatchObject({
        state: 'checks_passed', workflow: 'scene-image.json',
        checkpoint: 'v1-5-pruned-emaonly.safetensors', sampler: 'euler',
        detail: expect.stringContaining('execution and image quality were not tested'),
      });
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(fetch.mock.calls[0][0]).toContain('/object_info');
    });

    it('checks the illustrated checkpoint independently of cinematic images',async()=>{
      process.env.COMFYUI_LAYERED_2D_CHECKPOINT='illustration.safetensors';
      const info=objectInfo();
      info.CheckpointLoaderSimple.input.required.ckpt_name[0].push('illustration.safetensors');
      jest.spyOn(global,'fetch').mockImplementation(async()=>new Response(JSON.stringify(info)));
      await expect(provider.configurationCheck(connected)).resolves.toMatchObject({state:'checks_passed',checkpoint:'v1-5-pruned-emaonly.safetensors'});
      await expect(provider.configurationCheck(connected,false,undefined,false,false,true)).resolves.toMatchObject({state:'checks_passed',checkpoint:'illustration.safetensors'});
    });
    it('blocks the stock checkpoint and does not silently use it for layered generation',async()=>{
      jest.spyOn(global,'fetch').mockImplementation(async()=>new Response(JSON.stringify(objectInfo())));
      await expect(provider.configurationCheck(connected,false,undefined,false,false,true)).resolves.toMatchObject({state:'blocked',checkpoint:'arthemy-comics-v07baked.safetensors'});
      process.env.COMFYUI_LAYERED_2D_CHECKPOINT='v1-5-pruned-emaonly.safetensors';
      await expect(provider.configurationCheck(connected,false,undefined,false,false,true)).resolves.toMatchObject({state:'blocked',detail:expect.stringContaining('illustration-trained')});
    });
    it('reports disabled, missing and malformed workflows without contacting ComfyUI', async () => {
      const fetch = jest.spyOn(global, 'fetch');
      process.env.COMFYUI_ENABLED = 'false';
      await expect(provider.configurationCheck(connected)).resolves.toMatchObject({ state: 'blocked', detail: 'ComfyUI is disabled' });
      process.env.COMFYUI_ENABLED = 'true';
      delete process.env.COMFYUI_WORKFLOW_PATH;
      await expect(provider.configurationCheck(connected)).resolves.toMatchObject({ state: 'blocked', detail: expect.stringContaining('not configured') });
      const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'comfy-workflow-test-'));
      try {
        const file = path.join(directory, 'invalid.json');
        await fs.writeFile(file, '{invalid');
        process.env.COMFYUI_WORKFLOW_PATH = file;
        await expect(provider.configurationCheck(connected)).resolves.toMatchObject({ state: 'blocked', detail: expect.stringContaining('invalid') });
        expect(fetch).not.toHaveBeenCalled();
      } finally {
        await fs.rm(directory, { recursive: true, force: true });
      }
    });

    it('distinguishes unavailable diagnostics from a working configuration', async () => {
      const fetch = jest.spyOn(global, 'fetch');
      await expect(provider.configurationCheck({ status: 'unhealthy', detail: 'Connection failed' }))
        .resolves.toMatchObject({ state: 'unknown', detail: 'Connection failed' });
      expect(fetch).not.toHaveBeenCalled();
      fetch.mockResolvedValueOnce(new Response('unavailable', { status: 503 }));
      await expect(provider.configurationCheck(connected)).resolves.toMatchObject({ state: 'unknown', detail: expect.stringContaining('503') });
      fetch.mockResolvedValueOnce(new Response('{}'));
      await expect(provider.configurationCheck(connected)).resolves.toMatchObject({ state: 'blocked', detail: expect.stringContaining('missing workflow nodes') });
      const invalid = { ...objectInfo(), CheckpointLoaderSimple: { input: { required: { ckpt_name: [] } } } };
      fetch.mockResolvedValueOnce(new Response(JSON.stringify(invalid)));
      await expect(provider.configurationCheck(connected)).resolves.toMatchObject({ state: 'unknown', detail: expect.stringContaining('choices') });
    });

    it('reports missing checkpoints, samplers and node types explicitly', async () => {
      const fetch = jest.spyOn(global, 'fetch');
      const info = objectInfo();
      process.env.COMFYUI_CHECKPOINT = 'missing.safetensors';
      fetch.mockResolvedValueOnce(new Response(JSON.stringify(info)));
      await expect(provider.configurationCheck(connected)).resolves.toMatchObject({ state: 'blocked', detail: expect.stringContaining('missing.safetensors') });
      delete process.env.COMFYUI_CHECKPOINT;
      process.env.COMFYUI_SAMPLER = 'missing-sampler';
      fetch.mockResolvedValueOnce(new Response(JSON.stringify(info)));
      await expect(provider.configurationCheck(connected)).resolves.toMatchObject({ state: 'blocked', detail: expect.stringContaining('missing-sampler') });
      delete process.env.COMFYUI_SAMPLER;
      const { SaveImage: _, ...withoutSaveImage } = info;
      fetch.mockResolvedValueOnce(new Response(JSON.stringify(withoutSaveImage)));
      await expect(provider.configurationCheck(connected)).resolves.toMatchObject({ state: 'blocked', detail: expect.stringContaining('SaveImage') });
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

  it('marks a ComfyUI failure terminal only when the prompt is no longer queued', async () => {
    const provider = new ComfyUiImageProvider({} as never);
    const fetch = jest.spyOn(global, 'fetch');
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({
      prompt: { status: { status_str: 'error', messages: [] } },
    })));
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({ queue_running: [], queue_pending: [] })));
    await expect(provider['waitForOutput']('prompt')).rejects.toBeInstanceOf(GpuExecutionFinishedError);
  });

  it('cancels only the tracked prompt and waits for it to leave the queue', async () => {
    jest.useFakeTimers();
    const provider = new ComfyUiImageProvider({} as never);
    const fetch = jest.spyOn(global, 'fetch');
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({ cancelled: true })));
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({ queue_running: [[1, 'prompt']], queue_pending: [] })));
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({ queue_running: [[1, 'other']], queue_pending: [] })));
    try {
      const result = provider['waitForOutput']('prompt', async () => true);
      const assertion = expect(result).rejects.toBeInstanceOf(ImageGenerationCancelled);
      await jest.advanceTimersByTimeAsync(3000);
      await assertion;
      expect(fetch.mock.calls[0][0]).toContain('/api/jobs/prompt/cancel');
      expect(fetch.mock.calls[0][1]).toMatchObject({ method: 'POST' });
      expect(fetch).toHaveBeenCalledTimes(3);
    } finally {
      jest.useRealTimers();
    }
  });

  it('does not release the GPU when targeted cancellation cannot be verified', async () => {
    const client = { set: jest.fn().mockResolvedValue('OK'), eval: jest.fn() };
    const scheduler = new GpuSchedulerService({ client } as never, prisma as never);
    const provider = new ComfyUiImageProvider(scheduler);
    const fetch = jest.spyOn(global, 'fetch');
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({ cancelled: true })));
    fetch.mockResolvedValueOnce(new Response('unavailable', { status: 503 }));
    await expect(scheduler.runExclusive(() => provider['waitForOutput']('prompt', async () => true)))
      .rejects.toBeInstanceOf(GpuExecutionUncertainError);
    expect(client.eval).not.toHaveBeenCalled();
  });

  it('releases the GPU only after output is terminal and absent from the queue', async () => {
    const provider = new ComfyUiImageProvider({} as never);
    const fetch = jest.spyOn(global, 'fetch');
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({
      prompt: {
        status: { status_str: 'success', completed: true },
        outputs: { node: { images: [{ filename: 'image.png' }] } },
      },
    })));
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({ queue_running: [], queue_pending: [] })));
    fetch.mockResolvedValueOnce(new Response('image-data'));
    await expect(provider['waitForOutput']('prompt')).resolves.toEqual({ bytes: Buffer.from('image-data') });
    expect(fetch.mock.calls[1][0]).toContain('/queue');
  });

  it('downloads a terminal native SaveWEBM result rather than ignoring it', async () => {
    const provider = new ComfyUiImageProvider({} as never);
    const fetch = jest.spyOn(global, 'fetch');
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({
      prompt: { status: { status_str: 'success', completed: true },
        outputs: { node: { images: [{ filename: 'clip.webm', type: 'output' }] } } },
    })));
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({ queue_running: [], queue_pending: [] })));
    fetch.mockResolvedValueOnce(new Response('video-data'));
    await expect(provider['waitForOutput']('prompt', async () => false, true)).resolves
      .toEqual({ bytes: Buffer.from('video-data'), filename: 'clip.webm' });
    expect(fetch.mock.calls[2][0]).toContain('filename=clip.webm');
  });

  it('requires terminal prompt history and an empty ComfyUI queue for recovery', async () => {
    const provider = new ComfyUiImageProvider({} as never);
    const fetch = jest.spyOn(global, 'fetch');
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({
      prompt: { status: { status_str: 'success', completed: true } },
    })));
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({ queue_running: [], queue_pending: [] })));
    await expect(provider['verifyRecovery']('prompt')).resolves.toBeUndefined();
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({
      prompt: { status: { status_str: 'error', completed: false } },
    })));
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({ queue_running: [[1, 'other']], queue_pending: [] })));
    await expect(provider['verifyRecovery']('prompt')).rejects.toThrow('running or queued work');
    fetch.mockResolvedValueOnce(new Response('{}'));
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({ queue_running: [], queue_pending: [] })));
    await expect(provider['verifyRecovery']('prompt')).rejects.toThrow('no terminal history');
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({
      prompt: { status: { status_str: 'success', completed: false } },
    })));
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({ queue_running: [], queue_pending: [] })));
    await expect(provider['verifyRecovery']('prompt')).rejects.toThrow('not confirmed terminal');
    fetch.mockResolvedValueOnce(new Response('unavailable', { status: 503 }));
    await expect(provider['verifyRecovery']('prompt')).rejects.toThrow('reservation retained');
  });

  it('requires a valid empty ComfyUI queue before stopped-work recovery', async () => {
    const oldEnabled = process.env.COMFYUI_ENABLED;
    process.env.COMFYUI_ENABLED = 'true';
    const provider = new ComfyUiImageProvider({} as never);
    const fetch = jest.spyOn(global, 'fetch');
    try {
      fetch.mockResolvedValueOnce(new Response(JSON.stringify({ queue_running: [[1, 'job']], queue_pending: [] })));
      await expect(provider.verifyEmptyQueue()).rejects.toThrow('running or queued');
      fetch.mockResolvedValueOnce(new Response('{}'));
      await expect(provider.verifyEmptyQueue()).rejects.toThrow('invalid');
      fetch.mockResolvedValueOnce(new Response('unavailable', { status: 503 }));
      await expect(provider.verifyEmptyQueue()).rejects.toThrow('reservation retained');
      fetch.mockResolvedValueOnce(new Response(JSON.stringify({ queue_running: [], queue_pending: [] })));
      await expect(provider.verifyEmptyQueue()).resolves.toBeUndefined();
    } finally {
      if (oldEnabled === undefined) delete process.env.COMFYUI_ENABLED;
      else process.env.COMFYUI_ENABLED = oldEnabled;
    }
  });

  it('waits for a failed ComfyUI prompt to leave the queue before releasing the GPU', async () => {
    jest.useFakeTimers();
    try {
      const client = { set: jest.fn().mockResolvedValue('OK'), eval: jest.fn().mockResolvedValue(1) };
      const scheduler = new GpuSchedulerService({ client } as never, prisma as never);
      const provider = new ComfyUiImageProvider(scheduler);
      const fetch = jest.spyOn(global, 'fetch');
      const failed = () => new Response(JSON.stringify({ prompt: { status: { status_str: 'error', messages: [] } } }));
      fetch.mockResolvedValueOnce(failed());
      fetch.mockResolvedValueOnce(new Response(JSON.stringify({ queue_running: [[1, 'prompt']], queue_pending: [] })));
      fetch.mockResolvedValueOnce(failed());
      fetch.mockResolvedValueOnce(new Response(JSON.stringify({ queue_running: [], queue_pending: [] })));
      const result = scheduler.runExclusive(() => provider['waitForOutput']('prompt'));
      const assertion = expect(result).rejects.toBeInstanceOf(GpuExecutionFinishedError);
      await jest.advanceTimersByTimeAsync(2999);
      expect(client.eval).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1);
      await assertion;
      expect(client.eval).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it.each([false, true])('releases confirmed terminal inference if output is missing (video=%s)', async (video) => {
    const client = { set: jest.fn().mockResolvedValue('OK'), eval: jest.fn().mockResolvedValue(1) };
    const scheduler = new GpuSchedulerService({ client } as never, prisma as never);
    const provider = new ComfyUiImageProvider(scheduler);
    const fetch = jest.spyOn(global, 'fetch');
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({ prompt: {
      status: { status_str: 'success', completed: true }, outputs: {},
    } })));
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({ queue_running: [], queue_pending: [] })));
    await expect(scheduler.runExclusive(() => provider['waitForOutput']('prompt', async () => false, video)))
      .rejects.toBeInstanceOf(GpuExecutionFinishedError);
    expect(client.eval).toHaveBeenCalledTimes(1);
  });

  it.each(['http', 'timeout', 'stream'])('releases confirmed terminal inference after %s output download failure', async (failure) => {
    const client = { set: jest.fn().mockResolvedValue('OK'), eval: jest.fn().mockResolvedValue(1) };
    const scheduler = new GpuSchedulerService({ client } as never, prisma as never);
    const provider = new ComfyUiImageProvider(scheduler);
    const fetch = jest.spyOn(global, 'fetch');
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({ prompt: {
      status: { status_str: 'success', completed: true },
      outputs: { save: { images: [{ filename: 'clip.webm' }] } },
    } })));
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({ queue_running: [], queue_pending: [] })));
    if (failure === 'http') fetch.mockResolvedValueOnce(new Response('missing', { status: 404 }));
    else if (failure === 'timeout') fetch.mockRejectedValueOnce(new Error('download timed out'));
    else fetch.mockResolvedValueOnce(new Response(new ReadableStream({
      start(controller) { controller.error(new Error('connection closed')); },
    })));
    await expect(scheduler.runExclusive(() => provider['waitForOutput']('prompt', async () => false, true)))
      .rejects.toBeInstanceOf(GpuExecutionFinishedError);
    expect(client.eval).toHaveBeenCalledTimes(1);
  });

  it('retains the lock when ComfyUI queue reconciliation fails', async () => {
    const client = { set: jest.fn().mockResolvedValue('OK'), eval: jest.fn() };
    const scheduler = new GpuSchedulerService({ client } as never, prisma as never);
    const provider = new ComfyUiImageProvider(scheduler);
    const fetch = jest.spyOn(global, 'fetch');
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({
      prompt: { status: { status_str: 'error', messages: [] } },
    })));
    fetch.mockResolvedValueOnce(new Response('unavailable', { status: 503 }));
    await expect(scheduler.runExclusive(() => provider['waitForOutput']('prompt'))).rejects.toThrow('GPU lock retained');
    expect(client.eval).not.toHaveBeenCalled();
  });

  it.each([[400, 1], [500, 0]])('classifies ComfyUI submission HTTP %i', async (status, releases) => {
    const oldEnabled = process.env.COMFYUI_ENABLED;
    const oldWorkflow = process.env.COMFYUI_WORKFLOW_PATH;
    process.env.COMFYUI_ENABLED = 'true';
    process.env.COMFYUI_WORKFLOW_PATH = path.resolve(process.cwd(), '..', 'comfyui-workflows', 'scene-image.json');
    const client = { set: jest.fn().mockResolvedValue('OK'), eval: jest.fn().mockResolvedValue(1) };
    const provider = new ComfyUiImageProvider(new GpuSchedulerService({ client } as never, prisma as never));
    const fetch = jest.spyOn(global, 'fetch');
    fetch.mockResolvedValueOnce(new Response('{}'));
    fetch.mockResolvedValueOnce(new Response('provider error', { status }));
    try {
      await expect(provider.generate({ prompt: 'test' })).rejects.toThrow('provider error');
      expect(client.eval).toHaveBeenCalledTimes(releases);
    } finally {
      if (oldEnabled === undefined) delete process.env.COMFYUI_ENABLED;
      else process.env.COMFYUI_ENABLED = oldEnabled;
      if (oldWorkflow === undefined) delete process.env.COMFYUI_WORKFLOW_PATH;
      else process.env.COMFYUI_WORKFLOW_PATH = oldWorkflow;
    }
  });

  it('retries transient history and queue timeouts on the same prompt, then releases normally', async () => {
    jest.useFakeTimers();
    const client = { set: jest.fn().mockResolvedValue('OK'), eval: jest.fn().mockResolvedValue(1) };
    const scheduler = new GpuSchedulerService({ client } as never, prisma as never);
    const provider = new ComfyUiImageProvider(scheduler);
    const fetch = jest.spyOn(global, 'fetch');
    fetch.mockRejectedValueOnce(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({ prompt: {
      status: { status_str: 'success', completed: true }, outputs: { save: { images: [{ filename: 'portrait.png' }] } },
    } })));
    fetch.mockRejectedValueOnce(new TypeError('fetch failed'));
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({ queue_running: [], queue_pending: [] })));
    fetch.mockResolvedValueOnce(new Response('portrait-image'));
    try {
      const result = scheduler.runExclusive(() => provider['waitForOutput']('prompt'));
      const assertion = expect(result).resolves.toMatchObject({ bytes: Buffer.from('portrait-image') });
      await jest.advanceTimersByTimeAsync(2000);
      await assertion;
      expect(fetch.mock.calls.map(([url]) => { const parsed = new URL(String(url)); return parsed.pathname + parsed.search; })).toEqual([
        '/history/prompt', '/history/prompt', '/queue', '/queue', '/view?filename=portrait.png&subfolder=&type=output',
      ]);
      expect(fetch.mock.calls.every(([, init]) => init?.method !== 'POST')).toBe(true);
      expect(client.eval).toHaveBeenCalledTimes(1);
    } finally { jest.useRealTimers(); }
  });

  it('retains the reservation after all bounded monitoring retries fail and identifies the endpoint', async () => {
    jest.useFakeTimers();
    const client = { set: jest.fn().mockResolvedValue('OK'), eval: jest.fn().mockResolvedValue(1) };
    const scheduler = new GpuSchedulerService({ client } as never, prisma as never);
    const provider = new ComfyUiImageProvider(scheduler);
    const fetch = jest.spyOn(global, 'fetch').mockRejectedValue(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
    try {
      const work = scheduler.runExclusive(() => provider['waitForOutput']('prompt'));
      const assertion = expect(work).rejects.toThrow('ComfyUI GET /history/prompt (history request for prompt prompt) failed after 3 attempt(s)');
      await jest.advanceTimersByTimeAsync(3000);
      await assertion;
      expect(fetch).toHaveBeenCalledTimes(3);
      expect(client.eval).not.toHaveBeenCalled();
    } finally { jest.useRealTimers(); }
  });

  it('does not retry ambiguous POST submission when it times out', async () => {
    const provider = new ComfyUiImageProvider(new GpuSchedulerService(
      { client: { set: jest.fn().mockResolvedValue('OK'), eval: jest.fn() } } as never, prisma as never));
    const fetch = jest.spyOn(global, 'fetch').mockRejectedValue(new DOMException('timed out', 'TimeoutError'));
    await expect(provider['submitWorkflow']({}, async () => false)).rejects.toThrow('ComfyUI POST /prompt submission for');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][1]?.method).toBe('POST');
  });

  it('stops monitoring at its deadline without treating the prompt as completed', async () => {
    jest.useFakeTimers();
    const provider = new ComfyUiImageProvider({} as never);
    const fetch = jest.spyOn(global, 'fetch').mockResolvedValue(new Response('{}'));
    try {
      const work = provider['waitForOutput']('prompt', async () => false, false, 1000);
      const assertion = expect(work).rejects.toThrow('monitoring timed out after 1000 ms for prompt prompt');
      await jest.advanceTimersByTimeAsync(3000);
      await assertion;
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally { jest.useRealTimers(); }
  });

  it('records a caller-assigned prompt ID before submitting to ComfyUI', async () => {
    const oldEnabled = process.env.COMFYUI_ENABLED;
    const oldWorkflow = process.env.COMFYUI_WORKFLOW_PATH;
    process.env.COMFYUI_ENABLED = 'true';
    process.env.COMFYUI_WORKFLOW_PATH = path.resolve(process.cwd(), '..', 'comfyui-workflows', 'scene-image.json');
    const client = { set: jest.fn().mockResolvedValue('OK'), eval: jest.fn() };
    const provider = new ComfyUiImageProvider(new GpuSchedulerService({ client } as never, prisma as never));
    const fetch = jest.spyOn(global, 'fetch');
    prisma.gpuReservation.updateMany.mockClear();
    fetch.mockResolvedValueOnce(new Response('{}'));
    fetch.mockImplementationOnce(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as { prompt_id: string };
      expect(body.prompt_id).toMatch(/^[0-9a-f-]{36}$/);
      expect(prisma.gpuReservation.updateMany).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ providerJobId: body.prompt_id }),
      }));
      throw new Error('connection lost after submission');
    });
    try {
      await expect(provider.generate({ prompt: 'test' })).rejects.toThrow('GPU lock retained');
      expect(client.eval).not.toHaveBeenCalled();
    } finally {
      if (oldEnabled === undefined) delete process.env.COMFYUI_ENABLED;
      else process.env.COMFYUI_ENABLED = oldEnabled;
      if (oldWorkflow === undefined) delete process.env.COMFYUI_WORKFLOW_PATH;
      else process.env.COMFYUI_WORKFLOW_PATH = oldWorkflow;
    }
  });

  it('records a different ComfyUI prompt ID before polling for its result', async () => {
    const oldEnabled = process.env.COMFYUI_ENABLED;
    const oldWorkflow = process.env.COMFYUI_WORKFLOW_PATH;
    process.env.COMFYUI_ENABLED = 'true';
    process.env.COMFYUI_WORKFLOW_PATH = path.resolve(process.cwd(), '..', 'comfyui-workflows', 'scene-image.json');
    const client = { set: jest.fn().mockResolvedValue('OK'), eval: jest.fn() };
    const provider = new ComfyUiImageProvider(new GpuSchedulerService({ client } as never, prisma as never));
    const fetch = jest.spyOn(global, 'fetch');
    fetch.mockResolvedValueOnce(new Response('{}'));
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({ prompt_id: 'prompt-123' })));
    fetch.mockImplementationOnce(async () => {
      expect(prisma.gpuReservation.updateMany).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ providerJobId: 'prompt-123' }),
      }));
      return new Response('unavailable', { status: 503 });
    });

    try {
      await expect(provider.generate({ prompt: 'test' })).rejects.toThrow('GPU lock retained');
      expect(client.eval).not.toHaveBeenCalled();
    } finally {
      if (oldEnabled === undefined) delete process.env.COMFYUI_ENABLED;
      else process.env.COMFYUI_ENABLED = oldEnabled;
      if (oldWorkflow === undefined) delete process.env.COMFYUI_WORKFLOW_PATH;
      else process.env.COMFYUI_WORKFLOW_PATH = oldWorkflow;
    }
  });

  it('does not submit if persisting the requested prompt ID fails', async () => {
    const oldEnabled = process.env.COMFYUI_ENABLED;
    const oldWorkflow = process.env.COMFYUI_WORKFLOW_PATH;
    process.env.COMFYUI_ENABLED = 'true';
    process.env.COMFYUI_WORKFLOW_PATH = path.resolve(process.cwd(), '..', 'comfyui-workflows', 'scene-image.json');
    const client = { set: jest.fn().mockResolvedValue('OK'), eval: jest.fn() };
    const provider = new ComfyUiImageProvider(new GpuSchedulerService({ client } as never, prisma as never));
    const fetch = jest.spyOn(global, 'fetch');
    fetch.mockResolvedValueOnce(new Response('{}'));
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({ prompt_id: 'prompt-123' })));
    prisma.gpuReservation.updateMany.mockRejectedValueOnce(new Error('Database unavailable'));
    try {
      await expect(provider.generate({ prompt: 'test' })).rejects.toThrow('GPU lock retained');
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(client.eval).not.toHaveBeenCalled();
    } finally {
      if (oldEnabled === undefined) delete process.env.COMFYUI_ENABLED;
      else process.env.COMFYUI_ENABLED = oldEnabled;
      if (oldWorkflow === undefined) delete process.env.COMFYUI_WORKFLOW_PATH;
      else process.env.COMFYUI_WORKFLOW_PATH = oldWorkflow;
    }
  });
});
