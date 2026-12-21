import { QueueDispatch } from '@prisma/client';
import { QueueDispatchService } from './queue-dispatch.service';

describe('QueueDispatchService', () => {
  const record: QueueDispatch = {
    id: 'dispatch', mediaJobId: 'media', renderJobId: null,
    queueName: 'voice-generation', queueJobId: 'stable-id', jobName: 'scene-voice',
    payload: { assetId: 'asset', text: 'test', language: 'hi-IN' },
    maxAttempts: 3, backoffMs: 10000, attempts: 0, lastError: null,
    nextAttemptAt: new Date(0), dispatchedAt: null, createdAt: new Date(0), updatedAt: new Date(0),
  };
  let service: QueueDispatchService;
  let add: jest.Mock;
  let transaction: {
    queueDispatch: { updateMany: jest.Mock };
    mediaJob: { updateMany: jest.Mock };
    renderJob: { updateMany: jest.Mock };
  };

  beforeEach(() => {
    add = jest.fn().mockResolvedValue({});
    transaction = {
      queueDispatch: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      mediaJob: { updateMany: jest.fn() },
      renderJob: { updateMany: jest.fn() },
    };
    service = Object.create(QueueDispatchService.prototype) as QueueDispatchService;
    Object.assign(service, {
      connection: { status: 'ready' },
      queues: new Map([['voice-generation', { add }]]),
      logger: { warn: jest.fn(), error: jest.fn() },
      prisma: { $transaction: (callback: (tx: typeof transaction) => unknown) => callback(transaction) },
    });
  });

  it('uses the persistent job id and retains BullMQ records for idempotent redispatch', async () => {
    await service['dispatch'](record);
    expect(add).toHaveBeenCalledWith('scene-voice', record.payload, {
      jobId: 'stable-id', attempts: 3, backoff: { type: 'exponential', delay: 10000 },
      removeOnComplete: false, removeOnFail: false,
    });
    expect(transaction.queueDispatch.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'dispatch', dispatchedAt: null },
      data: expect.objectContaining({ dispatchedAt: expect.any(Date), lastError: null }),
    }));
  });

  it('records a retry without failing the job when Redis is unavailable', async () => {
    Object.assign(service, { connection: { status: 'reconnecting' } });
    await service['dispatch'](record);
    expect(add).not.toHaveBeenCalled();
    expect(transaction.queueDispatch.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ attempts: { increment: 1 }, lastError: 'Redis is not ready' }),
    }));
    expect(transaction.mediaJob.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'media', status: 'QUEUE_PENDING', attempts: 0 },
      data: expect.objectContaining({ errorMessage: expect.stringContaining('retrying') }),
    }));
  });

  it('does not requeue an already running job during startup recovery', async () => {
    const updateMany = jest.fn();
    Object.assign(service, {
      prisma: { queueDispatch: {
        findMany: jest.fn().mockResolvedValue([{ ...record, mediaJob: { status: 'RUNNING' }, renderJob: null }]),
        updateMany,
      } },
    });
    await service['dispatchPending']();
    expect(add).not.toHaveBeenCalled();
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ lastError: 'Dispatch skipped: job is RUNNING' }),
    }));
  });
  it.each([['image-generation','media'],['video-generation','media'],['voice-generation','media'],['video-render','render']])('restores a missing never-started %s entry using its stable ID', async (queueName,kind) => {
    const row={...record,queueName,dispatchedAt:new Date(),mediaJobId:kind==='media'?'media':null,renderJobId:kind==='render'?'render':null,
      mediaJob:kind==='media'?{status:'QUEUE_PENDING',attempts:0}:null,renderJob:kind==='render'?{status:'QUEUE_PENDING',attempts:0}:null};
    const findFirst=jest.fn().mockResolvedValue({id:kind});
    Object.assign(service,{reconcileDelayMs:60000,queues:new Map([[queueName,{add,getJob:jest.fn().mockResolvedValue(null)}]]),
      prisma:{queueDispatch:{findMany:jest.fn().mockResolvedValue([row])},mediaJob:{findFirst},renderJob:{findFirst},
        $transaction:(cb:(tx:typeof transaction)=>unknown)=>cb(transaction)}});
    await service['reconcileDispatched']();
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({where:{id:kind,status:'QUEUE_PENDING',attempts:0}}));
    expect(add).toHaveBeenCalledWith(record.jobName,record.payload,expect.objectContaining({jobId:'stable-id'}));
  });
  it('never restores a missing queue entry after a worker started',async()=>{
    const findFirst=jest.fn();
    Object.assign(service,{reconcileDelayMs:60000,missingMessage:'missing',queues:new Map([['voice-generation',{add,getJob:jest.fn().mockResolvedValue(null)}]]),
      prisma:{queueDispatch:{findMany:jest.fn().mockResolvedValue([{...record,dispatchedAt:new Date(),mediaJob:{status:'RUNNING',attempts:1}}])},
        mediaJob:{findFirst},$transaction:(cb:(tx:typeof transaction)=>unknown)=>cb(transaction)}});
    await service['reconcileDispatched']();
    expect(add).not.toHaveBeenCalled();
    expect(findFirst).not.toHaveBeenCalled();
  });

});
