import { GpuSchedulerService } from './gpu-scheduler.service';

describe('GpuSchedulerService', () => {
  it('releases the owned lock only after successful inference', async () => {
    const client = { set: jest.fn().mockResolvedValue('OK'), eval: jest.fn().mockResolvedValue(1) };
    const scheduler = new GpuSchedulerService({ client } as never);
    await expect(scheduler.runExclusive(async () => 'done')).resolves.toBe('done');
    expect(client.set).toHaveBeenCalledWith('ai-creator:gpu:inference', expect.any(String), 'NX');
    expect(client.eval).toHaveBeenCalledTimes(1);
  });

  it('retains the lock when inference fails because the provider may still be running', async () => {
    const client = { set: jest.fn().mockResolvedValue('OK'), eval: jest.fn() };
    const scheduler = new GpuSchedulerService({ client } as never);
    await expect(scheduler.runExclusive(async () => { throw new Error('timeout'); }))
      .rejects.toThrow('GPU lock retained');
    expect(client.eval).not.toHaveBeenCalled();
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
    const scheduler = new GpuSchedulerService({ client } as never);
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
