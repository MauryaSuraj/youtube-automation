import { GpuExecutionFinishedError, GpuSchedulerService, STOPPED_GPU_CONFIRMATION } from './gpu-scheduler.service';

describe('GpuSchedulerService', () => {
  const database = () => ({
    gpuReservation: {
      createMany: jest.fn().mockResolvedValue({ count: 1 }),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUnique: jest.fn().mockResolvedValue(null),
    },
  });

  it('releases the owned lock only after successful inference', async () => {
    const client = { set: jest.fn().mockResolvedValue('OK'), eval: jest.fn().mockResolvedValue(1) };
    const prisma = database();
    const scheduler = new GpuSchedulerService({ client } as never, prisma as never);
    await expect(scheduler.runExclusive(async () => 'done')).resolves.toBe('done');
    expect(client.set).toHaveBeenCalledWith('ai-creator:gpu:inference', expect.any(String), 'PX', 45_000, 'NX');
    expect(client.eval).toHaveBeenCalledTimes(1);
    expect(prisma.gpuReservation.deleteMany).toHaveBeenCalledWith({
      where: { resource: 'ai-creator:gpu:inference', ownerToken: client.set.mock.calls[0][1] },
    });
  });

  it('respects the configured GPU wait limit and rejects invalid values', async () => {
    const previous = process.env.GPU_WAIT_TIMEOUT_MS;
    process.env.GPU_WAIT_TIMEOUT_MS = '0';
    try {
      const client = { set: jest.fn().mockResolvedValue(null) };
      const scheduler = new GpuSchedulerService({ client } as never, database() as never);
      await expect(scheduler.runExclusive(async () => 'unexpected')).rejects.toThrow('GPU is busy');
      expect(client.set).toHaveBeenCalledTimes(1);
      process.env.GPU_WAIT_TIMEOUT_MS = '-1';
      expect(() => new GpuSchedulerService({ client } as never, database() as never))
        .toThrow('GPU_WAIT_TIMEOUT_MS');
    } finally {
      if (previous === undefined) delete process.env.GPU_WAIT_TIMEOUT_MS;
      else process.env.GPU_WAIT_TIMEOUT_MS = previous;
    }
  });

  it('reports the blocking provider and prompt instead of suggesting a blind lock clear', async () => {
    const previous = process.env.GPU_WAIT_TIMEOUT_MS;
    process.env.GPU_WAIT_TIMEOUT_MS = '0';
    try {
      const client = { status: 'ready', set: jest.fn().mockResolvedValue(null), get: jest.fn().mockResolvedValue('owner-secret') };
      const prisma = database();
      prisma.gpuReservation.findUnique.mockResolvedValue({
        ownerToken: 'owner-secret', provider: 'comfyui', providerJobId: 'blocking-prompt',
        heartbeatAt: new Date(), createdAt: new Date(),
      });
      const scheduler = new GpuSchedulerService({ client } as never, prisma as never);
      const work = jest.fn();
      await expect(scheduler.runExclusive(work)).rejects.toThrow(/reservation reserved.*comfyui.*blocking-prompt.*do not clear/i);
      expect(work).not.toHaveBeenCalled();
    } finally {
      if (previous === undefined) delete process.env.GPU_WAIT_TIMEOUT_MS;
      else process.env.GPU_WAIT_TIMEOUT_MS = previous;
    }
  });

  it('does not wait a full polling interval when the configured limit is shorter', async () => {
    const previous = process.env.GPU_WAIT_TIMEOUT_MS;
    process.env.GPU_WAIT_TIMEOUT_MS = '250';
    jest.useFakeTimers();
    try {
      const client = { set: jest.fn().mockResolvedValue(null) };
      const scheduler = new GpuSchedulerService({ client } as never, database() as never);
      const result = expect(scheduler.runExclusive(async () => 'unexpected')).rejects.toThrow('GPU is busy');
      await jest.advanceTimersByTimeAsync(249);
      expect(client.set).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);
      await result;
      expect(client.set).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
      if (previous === undefined) delete process.env.GPU_WAIT_TIMEOUT_MS;
      else process.env.GPU_WAIT_TIMEOUT_MS = previous;
    }
  });

  it('retains the lock when inference fails because the provider may still be running', async () => {
    const client = { set: jest.fn().mockResolvedValue('OK'), eval: jest.fn() };
    const prisma = database();
    const scheduler = new GpuSchedulerService({ client } as never, prisma as never);
    await expect(scheduler.runExclusive(async () => { throw new Error('timeout'); }))
      .rejects.toThrow('GPU lock retained');
    expect(client.eval).not.toHaveBeenCalled();
    expect(prisma.gpuReservation.deleteMany).not.toHaveBeenCalled();
  });

  it('releases the lock for a confirmed terminal provider failure', async () => {
    const client = { set: jest.fn().mockResolvedValue('OK'), eval: jest.fn().mockResolvedValue(1) };
    const scheduler = new GpuSchedulerService({ client } as never, database() as never);
    await expect(scheduler.runExclusive(async () => { throw new GpuExecutionFinishedError('Rejected'); }))
      .rejects.toThrow('Rejected');
    expect(client.eval).toHaveBeenCalledTimes(1);
    expect(client.eval.mock.calls[0][3]).toBe(client.set.mock.calls[0][1]);
  });

  it('does not report successful release when the lock owner changed', async () => {
    const client = { set: jest.fn().mockResolvedValue('OK'), eval: jest.fn().mockResolvedValue(0) };
    const prisma = database();
    const scheduler = new GpuSchedulerService({ client } as never, prisma as never);
    await expect(scheduler.runExclusive(async () => { throw new GpuExecutionFinishedError('Rejected'); }))
      .rejects.toThrow('GPU lock could not be released');
    expect(prisma.gpuReservation.deleteMany).not.toHaveBeenCalled();
  });

  it('refuses a Redis lock if an earlier database reservation remains', async () => {
    const client = { set: jest.fn().mockResolvedValue('OK'), eval: jest.fn().mockResolvedValue(1) };
    const prisma = database();
    prisma.gpuReservation.createMany.mockResolvedValue({ count: 0 });
    const scheduler = new GpuSchedulerService({ client } as never, prisma as never);
    await expect(scheduler['acquire']('new-owner')).resolves.toBe(false);
    expect(client.eval).toHaveBeenCalledTimes(1);
    expect(prisma.gpuReservation.deleteMany).not.toHaveBeenCalled();
  });

  it('releases the Redis lock if reservation creation fails before inference', async () => {
    const client = { set: jest.fn().mockResolvedValue('OK'), eval: jest.fn().mockResolvedValue(1) };
    const prisma = database();
    prisma.gpuReservation.createMany.mockRejectedValue(new Error('database unavailable'));
    const scheduler = new GpuSchedulerService({ client } as never, prisma as never);
    await expect(scheduler['acquire']('owner')).rejects.toThrow('database unavailable');
    expect(client.eval).toHaveBeenCalledTimes(1);
  });

  it('records the provider job under the reservation owner and retains the lock on failure', async () => {
    const client = { set: jest.fn().mockResolvedValue('OK'), eval: jest.fn() };
    const prisma = database();
    const scheduler = new GpuSchedulerService({ client } as never, prisma as never);
    await expect(scheduler.runExclusive(async (context) => {
      await context.recordProviderJob('prompt-id');
      throw new Error('timeout');
    }, 'comfyui')).rejects.toThrow('GPU lock retained');
    expect(prisma.gpuReservation.createMany).toHaveBeenCalledWith(expect.objectContaining({
      data: [expect.objectContaining({ provider: 'comfyui' })],
    }));
    expect(prisma.gpuReservation.updateMany).toHaveBeenCalledWith({
      where: { resource: 'ai-creator:gpu:inference', ownerToken: client.set.mock.calls[0][1] },
      data: { providerJobId: 'prompt-id', heartbeatAt: expect.any(Date) },
    });
    expect(prisma.gpuReservation.deleteMany).not.toHaveBeenCalled();
  });

  it('keeps the lock if the provider job ID cannot be recorded', async () => {
    const client = { set: jest.fn().mockResolvedValue('OK'), eval: jest.fn() };
    const prisma = database();
    prisma.gpuReservation.updateMany.mockResolvedValue({ count: 0 });
    const scheduler = new GpuSchedulerService({ client } as never, prisma as never);
    await expect(scheduler.runExclusive((context) => context.recordProviderJob('prompt-id')))
      .rejects.toThrow('GPU lock retained');
    expect(client.eval).not.toHaveBeenCalled();
  });

  it('sends an owner-scoped heartbeat only while inference is active', async () => {
    jest.useFakeTimers();
    try {
      const client = { set: jest.fn().mockResolvedValue('OK'), eval: jest.fn().mockResolvedValue(1) };
      const prisma = database();
      const scheduler = new GpuSchedulerService({ client } as never, prisma as never);
      let finish: (value: string) => void = () => undefined;
      const result = scheduler.runExclusive(() => new Promise<string>((resolve) => { finish = resolve; }), 'ollama');
      await jest.advanceTimersByTimeAsync(15_000);
      expect(client.eval).toHaveBeenCalledWith(expect.stringContaining('pexpire'), 1,
        'ai-creator:gpu:inference', client.set.mock.calls[0][1], 45_000);
      expect(prisma.gpuReservation.updateMany).toHaveBeenCalledWith({
        where: { resource: 'ai-creator:gpu:inference', ownerToken: client.set.mock.calls[0][1] },
        data: { heartbeatAt: expect.any(Date) },
      });
      finish('done');
      await expect(result).resolves.toBe('done');
      const count = prisma.gpuReservation.updateMany.mock.calls.length;
      await jest.advanceTimersByTimeAsync(30_000);
      expect(prisma.gpuReservation.updateMany).toHaveBeenCalledTimes(count);
    } finally {
      jest.useRealTimers();
    }
  });

  it('clears its database fence after completed work if its Redis lease has expired', async () => {
    const client = { set: jest.fn().mockResolvedValue('OK'), eval: jest.fn().mockResolvedValue(2) };
    const prisma = database();
    const scheduler = new GpuSchedulerService({ client } as never, prisma as never);
    await expect(scheduler.runExclusive(async () => 'done')).resolves.toBe('done');
    expect(prisma.gpuReservation.deleteMany).toHaveBeenCalledWith({
      where: { resource: 'ai-creator:gpu:inference', ownerToken: client.set.mock.calls[0][1] },
    });
  });

  it('reports mismatched locks without exposing the owner token', async () => {
    const client = { status: 'ready', get: jest.fn().mockResolvedValue(null) };
    const prisma = database();
    prisma.gpuReservation.findUnique.mockResolvedValue({
      ownerToken: 'secret-owner-token', provider: 'comfyui', providerJobId: 'prompt-id',
      createdAt: new Date(0), heartbeatAt: new Date(1000),
    });
    const scheduler = new GpuSchedulerService({ client } as never, prisma as never);
    const status = await scheduler.status();
    expect(status).toMatchObject({ state: 'uncertain', provider: 'comfyui', providerJobId: 'prompt-id' });
    expect(status).not.toHaveProperty('ownerToken');
    expect(JSON.stringify(status)).not.toContain('secret-owner-token');
  });

  it('does not report idle when Redis cannot be checked', async () => {
    const client = { status: 'reconnecting', get: jest.fn() };
    const scheduler = new GpuSchedulerService({ client } as never, database() as never);
    await expect(scheduler.status()).resolves.toMatchObject({ state: 'unavailable' });
    expect(client.get).not.toHaveBeenCalled();
  });

  it('reports an existing Redis-only lock as uncertain', async () => {
    const client = { status: 'ready', get: jest.fn().mockResolvedValue('legacy-owner') };
    const scheduler = new GpuSchedulerService({ client } as never, database() as never);
    await expect(scheduler.status()).resolves.toMatchObject({ state: 'uncertain' });
  });

  it('reports a stale worker at startup without clearing its reservation', async () => {
    const client = { status: 'ready', get: jest.fn().mockResolvedValue('owner') };
    const prisma = database();
    prisma.gpuReservation.findUnique.mockResolvedValue({
      ownerToken: 'owner', provider: 'ollama', providerJobId: null,
      createdAt: new Date(0), heartbeatAt: new Date(0),
    });
    const scheduler = new GpuSchedulerService({ client } as never, prisma as never);
    await expect(scheduler.status()).resolves.toMatchObject({
      state: 'uncertain', detail: expect.stringContaining('heartbeat is stale'),
    });
    await scheduler.onApplicationBootstrap();
    expect(prisma.gpuReservation.deleteMany).not.toHaveBeenCalled();
  });

  it('reports Redis read failures rather than declaring the GPU idle', async () => {
    const client = { status: 'ready', get: jest.fn().mockRejectedValue(new Error('Redis read failed')) };
    const scheduler = new GpuSchedulerService({ client } as never, database() as never);
    await expect(scheduler.status()).resolves.toMatchObject({
      state: 'unavailable', detail: expect.stringContaining('Redis read failed'),
    });
  });

  it('recovers a verified terminal ComfyUI reservation with owner and heartbeat fencing', async () => {
    const heartbeatAt = new Date(Date.now() - 120_000);
    const client = { status: 'ready', eval: jest.fn().mockResolvedValue(1) };
    const prisma = database();
    prisma.gpuReservation.findUnique.mockResolvedValue({
      resource: 'ai-creator:gpu:inference', ownerToken: 'original', provider: 'comfyui',
      providerJobId: 'prompt-id', providerEndpoint: 'http://comfyui:8188', heartbeatAt,
    });
    const scheduler = new GpuSchedulerService({ client } as never, prisma as never);
    const verify = jest.fn().mockResolvedValue(undefined);
    await expect(scheduler.recoverComfyUi('operator', 'http://comfyui:8188/', verify))
      .resolves.toEqual({ state: 'released', providerJobId: 'prompt-id' });
    expect(verify).toHaveBeenCalledWith('prompt-id');
    expect(prisma.gpuReservation.deleteMany).toHaveBeenCalledWith({
      where: {
        resource: 'ai-creator:gpu:inference', ownerToken: 'original', provider: 'comfyui',
        providerEndpoint: 'http://comfyui:8188', providerJobId: 'prompt-id', heartbeatAt,
      },
    });
    expect(client.eval).toHaveBeenCalledTimes(2);
    expect(client.eval.mock.calls[0][3]).toBe('original');
    expect(client.eval.mock.calls[1][3]).toBe(client.eval.mock.calls[0][4]);
  });

  it('refuses recovery for an active worker or an unverified provider endpoint', async () => {
    const client = { status: 'ready', eval: jest.fn() };
    const prisma = database();
    const reservation = {
      resource: 'ai-creator:gpu:inference', ownerToken: 'original', provider: 'comfyui',
      providerJobId: 'prompt-id', providerEndpoint: 'http://comfyui:8188', heartbeatAt: new Date(),
    };
    prisma.gpuReservation.findUnique.mockResolvedValue(reservation);
    const scheduler = new GpuSchedulerService({ client } as never, prisma as never);
    const verify = jest.fn();
    await expect(scheduler.recoverComfyUi('operator', 'http://comfyui:8188', verify))
      .rejects.toThrow('worker may still be active');
    prisma.gpuReservation.findUnique.mockResolvedValue({ ...reservation, heartbeatAt: new Date(0), providerEndpoint: null });
    await expect(scheduler.recoverComfyUi('operator', 'http://comfyui:8188', verify))
      .rejects.toThrow('original ComfyUI endpoint cannot be verified');
    prisma.gpuReservation.findUnique.mockResolvedValue({ ...reservation, heartbeatAt: new Date(0), provider: 'ollama' });
    await expect(scheduler.recoverComfyUi('operator', 'http://comfyui:8188', verify))
      .rejects.toThrow('Only a tracked ComfyUI prompt');
    expect(verify).not.toHaveBeenCalled();
    expect(client.eval).not.toHaveBeenCalled();
    expect(prisma.gpuReservation.deleteMany).not.toHaveBeenCalled();
  });

  it('does not recover when verification fails or the reservation changes', async () => {
    const client = { status: 'ready', eval: jest.fn().mockResolvedValue(1) };
    const prisma = database();
    prisma.gpuReservation.findUnique.mockResolvedValue({
      resource: 'ai-creator:gpu:inference', ownerToken: 'original', provider: 'comfyui',
      providerJobId: 'prompt-id', providerEndpoint: 'http://comfyui:8188', heartbeatAt: new Date(0),
    });
    const scheduler = new GpuSchedulerService({ client } as never, prisma as never);
    await expect(scheduler.recoverComfyUi('operator', 'http://comfyui:8188', async () => {
      throw new Error('provider is still busy');
    })).rejects.toThrow('provider is still busy');
    expect(client.eval).not.toHaveBeenCalled();
    prisma.gpuReservation.deleteMany.mockResolvedValueOnce({ count: 0 });
    await expect(scheduler.recoverComfyUi('operator', 'http://comfyui:8188', async () => undefined))
      .rejects.toThrow('reservation changed');
    expect(client.eval).toHaveBeenCalledTimes(2);
  });

  it('does not clear another Redis owner during recovery', async () => {
    const client = { status: 'ready', eval: jest.fn().mockResolvedValue(0) };
    const prisma = database();
    prisma.gpuReservation.findUnique.mockResolvedValue({
      resource: 'ai-creator:gpu:inference', ownerToken: 'original', provider: 'comfyui',
      providerJobId: 'prompt-id', providerEndpoint: 'http://comfyui:8188', heartbeatAt: new Date(0),
    });
    const scheduler = new GpuSchedulerService({ client } as never, prisma as never);
    await expect(scheduler.recoverComfyUi('operator', 'http://comfyui:8188', async () => undefined))
      .rejects.toThrow('lock ownership changed');
    expect(prisma.gpuReservation.deleteMany).not.toHaveBeenCalled();
    expect(client.eval).toHaveBeenCalledTimes(1);
  });

  it('requires explicit confirmation, a stale heartbeat and successful idle checks before manual recovery', async () => {
    const client = { status: 'ready', eval: jest.fn().mockResolvedValue(1) };
    const prisma = database();
    const reservation = {
      resource: 'ai-creator:gpu:inference', ownerToken: 'original', provider: 'ollama',
      providerJobId: null, providerEndpoint: null, heartbeatAt: new Date(), createdAt: new Date(0),
    };
    prisma.gpuReservation.findUnique.mockResolvedValue(reservation);
    const scheduler = new GpuSchedulerService({ client } as never, prisma as never);
    const verify = jest.fn().mockRejectedValue(new Error('provider is busy'));
    await expect(scheduler.recoverStopped('operator', false, verify)).rejects.toThrow('Explicit confirmation');
    await expect(scheduler.recoverStopped('operator', STOPPED_GPU_CONFIRMATION, verify))
      .rejects.toThrow('at least five minutes');
    prisma.gpuReservation.findUnique.mockResolvedValue({ ...reservation, heartbeatAt: new Date(0) });
    await expect(scheduler.recoverStopped('operator', STOPPED_GPU_CONFIRMATION, verify))
      .rejects.toThrow('provider is busy');
    expect(client.eval).not.toHaveBeenCalled();
    expect(prisma.gpuReservation.deleteMany).not.toHaveBeenCalled();
  });

  it('retains the legacy database fence if Redis takeover has an unknown outcome', async () => {
    const client = {
      status: 'ready',
      get: jest.fn().mockResolvedValue('legacy-owner'),
      eval: jest.fn().mockRejectedValue(new Error('Redis connection lost')),
    };
    const prisma = database();
    const scheduler = new GpuSchedulerService({ client } as never, prisma as never);
    await expect(scheduler.recoverStopped('operator', STOPPED_GPU_CONFIRMATION, async () => undefined))
      .rejects.toThrow('Redis connection lost');
    expect(prisma.gpuReservation.createMany).toHaveBeenCalledWith(expect.objectContaining({
      data: [expect.objectContaining({ ownerToken: 'legacy-owner', provider: 'legacy-recovery' })],
    }));
    expect(prisma.gpuReservation.deleteMany).not.toHaveBeenCalled();
  });

  it('audits manual recovery and refuses a changed reservation', async () => {
    const client = { status: 'ready', eval: jest.fn().mockResolvedValue(1) };
    const prisma = database();
    const reservation = {
      resource: 'ai-creator:gpu:inference', ownerToken: 'original', provider: 'ollama',
      providerJobId: null, providerEndpoint: null, heartbeatAt: new Date(0), createdAt: new Date(0),
    };
    prisma.gpuReservation.findUnique.mockResolvedValue(reservation);
    const transaction = { gpuReservation: prisma.gpuReservation, auditLog: { create: jest.fn() } };
    const store = { ...prisma, $transaction: (callback: (tx: typeof transaction) => unknown) => callback(transaction) };
    const scheduler = new GpuSchedulerService({ client } as never, store as never);
    prisma.gpuReservation.deleteMany.mockResolvedValueOnce({ count: 0 });
    await expect(scheduler.recoverStopped('operator', STOPPED_GPU_CONFIRMATION, async () => undefined))
      .rejects.toThrow('reservation changed');
    expect(transaction.auditLog.create).not.toHaveBeenCalled();
    await expect(scheduler.recoverStopped('operator', STOPPED_GPU_CONFIRMATION, async () => undefined))
      .resolves.toEqual({ state: 'released' });
    expect(transaction.gpuReservation.deleteMany).toHaveBeenLastCalledWith({
      where: expect.objectContaining({ ownerToken: 'original', heartbeatAt: reservation.heartbeatAt }),
    });
    expect(transaction.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ userId: 'operator', action: 'GPU_RESERVATION_RECOVERED_AFTER_STOP' }),
    }));
    expect(client.eval).toHaveBeenCalledTimes(4);
  });

  it('serializes competing application inference operations', async () => {
    let owner: string | null = null;
    const client = {
      set: jest.fn(async (_key: string, token: string) => {
        if (owner) return null;
        owner = token;
        return 'OK';
      }),
      eval: jest.fn(async (_script: string, _count: number, _key: string, token: string) => {
        if (owner !== token) return 0;
        owner = null;
        return 1;
      }),
    };
    const scheduler = new GpuSchedulerService({ client } as never, database() as never);
    const order: string[] = [];
    const first = scheduler.runExclusive(async () => {
      order.push('first-start');
      await new Promise((resolve) => setTimeout(resolve, 50));
      order.push('first-end');
    });
    const second = scheduler.runExclusive(async () => { order.push('second'); });
    await Promise.all([first, second]);
    expect(order).toEqual(['first-start', 'first-end', 'second']);
  });
});
