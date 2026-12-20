import { BadRequestException, NotFoundException } from '@nestjs/common';
import { MediaService } from './media.service';
import { isApprovedAsset, sceneRevision } from '../common/production-prerequisites';
import { normalizeVoiceLanguage } from './voice-language';
import { GpuExecutionUncertainError } from '../redis/gpu-scheduler.service';
import { UnrecoverableError } from 'bullmq';

describe('media production safeguards', () => {
  const service = Object.create(MediaService.prototype) as MediaService;

  it('rejects generation for an unapproved script', async () => {
    Object.assign(service, { prisma: {
      script: { findFirst: jest.fn().mockResolvedValue({ status: 'DRAFT', version: 1 }) },
      approval: { findFirst: jest.fn().mockResolvedValue(null) },
    } });
    await expect(service.requestSceneVoice('owner', 'channel', 'script', 'scene'))
      .rejects.toBeInstanceOf(BadRequestException);
  });

  it('requires review and the exact input revision for a production asset', () => {
    const scene = { id: 'scene', sceneNumber: 1, narration: 'first' } as never;
    const revision = sceneRevision(scene);
    const approved = { scriptVersion: 1, sceneRevision: revision, review: { status: 'APPROVED' } };
    expect(isApprovedAsset(approved, 1, revision)).toBe(true);
    expect(isApprovedAsset({ ...approved, review: { status: 'PENDING' } }, 1, revision)).toBe(false);
    expect(isApprovedAsset(approved, 2, revision)).toBe(false);
    expect(isApprovedAsset(approved, 1, sceneRevision({ ...scene as object, narration: 'changed' } as never))).toBe(false);
  });

  it('normalizes Hindi aliases and rejects unsupported languages', () => {
    expect(['hi', 'hi-IN', 'Hindi'].map(normalizeVoiceLanguage)).toEqual(['hi-IN', 'hi-IN', 'hi-IN']);
    expect(() => normalizeVoiceLanguage('fr')).toThrow('Unsupported voice language');
  });

  it('reports a missing media file without masking invalid paths', async () => {
    const previousRoot = process.env.MEDIA_STORAGE_PATH;
    process.env.MEDIA_STORAGE_PATH = process.cwd();
    const findFirst = jest.fn().mockResolvedValue({ relativePath: 'missing-file-for-test' });
    Object.assign(service, { prisma: { mediaAsset: { findFirst } } });
    try {
      await expect(service.getAssetFile('owner', 'channel', 'asset')).rejects.toBeInstanceOf(NotFoundException);
      findFirst.mockResolvedValueOnce({ relativePath: '../outside' });
      await expect(service.getAssetFile('owner', 'channel', 'asset')).rejects.toBeInstanceOf(BadRequestException);
    } finally {
      if (previousRoot === undefined) delete process.env.MEDIA_STORAGE_PATH;
      else process.env.MEDIA_STORAGE_PATH = previousRoot;
    }
  });

  it('does not start voice inference if approval or scene revision changed while queued', async () => {
    const scene = { id: 'scene', sceneNumber: 1, narration: 'current' } as never;
    const select = jest.fn();
    const approval = jest.fn().mockResolvedValue(null);
    Object.assign(service, {
      voices: { select },
      prisma: {
        mediaJob: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
        mediaAsset: {
          findUnique: jest.fn().mockResolvedValue({
            ownerId: 'owner', channelId: 'channel', scriptId: 'script', sceneId: 'scene', kind: 'VOICE_AUDIO',
          }),
          update: jest.fn(),
        },
        script: { findFirst: jest.fn().mockResolvedValue({ status: 'APPROVED', version: 1 }) },
        approval: { findFirst: approval },
        scriptScene: { findFirst: jest.fn().mockResolvedValue(scene) },
      },
    });
    const job = {
      id: 'job',
      data: { assetId: 'asset', text: 'old', language: 'hi-IN', scriptVersion: 1, sceneRevision: 'old-revision' },
      updateProgress: jest.fn(),
    };
    await expect(service['processVoiceJob'](job as never, 1)).rejects.toThrow('Approve the current script');
    approval.mockResolvedValue({ status: 'APPROVED' });
    await expect(service['processVoiceJob'](job as never, 1)).rejects.toThrow('inputs are stale');
    expect(select).not.toHaveBeenCalled();
  });

  it("does not change another worker's running job when a duplicate cannot claim it", async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 0 });
    const updateAsset = jest.fn();
    const transaction = {
      mediaJob: { updateMany },
      mediaAsset: { update: updateAsset },
    };
    Object.assign(service, { prisma: {
      ...transaction,
      $transaction: (callback: (tx: typeof transaction) => unknown) => callback(transaction),
    } });
    const process = jest.fn();
    const job = {
      id: 'job', data: { assetId: 'asset', text: 'test', language: 'hi-IN' },
      attemptsMade: 0, opts: { attempts: 3 },
    };
    await expect(service['runMediaJob'](job as never, process)).rejects.toThrow('Media job is not queued');
    expect(process).not.toHaveBeenCalled();
    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(updateAsset).not.toHaveBeenCalled();
  });

  it('rejects a job without an ID before updating any records', async () => {
    const updateMany = jest.fn();
    Object.assign(service, { prisma: { mediaJob: { updateMany } } });
    await expect(service['runMediaJob']({ data: {} } as never, jest.fn()))
      .rejects.toThrow('Media job ID is missing');
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('records failure when the worker successfully claimed the job', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const updateAsset = jest.fn();
    const transaction = {
      mediaJob: { updateMany, findUniqueOrThrow: jest.fn().mockResolvedValue({ attempts: 1 }) },
      mediaAsset: { update: updateAsset },
    };
    Object.assign(service, { prisma: {
      ...transaction,
      $transaction: (callback: (tx: typeof transaction) => unknown) => callback(transaction),
    } });
    const job = {
      id: 'job', data: { assetId: 'asset', text: 'test', language: 'hi-IN' },
      attemptsMade: 0, opts: { attempts: 3 },
    };
    await expect(service['runMediaJob'](job as never, async () => { throw new Error('test failure'); }))
      .rejects.toThrow('test failure');
    expect(updateMany).toHaveBeenCalledTimes(2);
    expect(updateAsset).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'PENDING', errorMessage: 'test failure' }),
    }));
  });

  it('does not retry an image job whose provider execution is uncertain', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const updateAsset = jest.fn();
    const transaction = {
      mediaJob: { updateMany, findUniqueOrThrow: jest.fn().mockResolvedValue({ attempts: 1 }) },
      mediaAsset: { update: updateAsset },
    };
    Object.assign(service, { prisma: {
      $transaction: (callback: (tx: typeof transaction) => unknown) => callback(transaction),
    } });
    const job = {
      id: 'job', data: { assetId: 'asset', prompt: 'test', width: 64, height: 64, characterReferencePaths: [] },
      attemptsMade: 0, opts: { attempts: 3 },
    };
    await expect(service['runMediaJob'](job as never, async () => {
      throw new GpuExecutionUncertainError('GPU lock retained');
    })).rejects.toBeInstanceOf(UnrecoverableError);
    expect(updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'FAILED', errorMessage: 'GPU lock retained' }),
    }));
    expect(updateAsset).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'FAILED' }),
    }));
  });

  it('does not publish an asset from a superseded attempt', async () => {
    const transaction = {
      mediaJob: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      mediaAsset: { update: jest.fn() },
    };
    Object.assign(service, { prisma: {
      $transaction: (callback: (tx: typeof transaction) => unknown) => callback(transaction),
    } });
    await expect(service['completeAsset']('job', 1, 'asset', { status: 'READY' }))
      .rejects.toThrow('Media job attempt is no longer active');
    expect(transaction.mediaJob.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { queueJobId: 'job', status: 'RUNNING', attempts: 1 },
    }));
    expect(transaction.mediaAsset.update).not.toHaveBeenCalled();
  });

  it('persists the job and full dispatch payload in the same transaction', async () => {
    const transaction = {
      mediaJob: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'job-record' }),
      },
      mediaAsset: {
        create: jest.fn().mockResolvedValue({ id: 'asset' }),
      },
      queueDispatch: { create: jest.fn() },
    };
    const dispatcher = { wake: jest.fn() };
    Object.assign(service, { prisma: {
      $transaction: jest.fn((callback: (tx: typeof transaction) => unknown) => callback(transaction)),
    }, dispatcher });
    await expect(service['dispatchMediaJob']({
      ownerId: 'owner', channelId: 'channel', scriptId: 'script', sceneId: 'scene',
      queueName: 'voice-generation', jobType: 'scene-voice', inputKey: 'key',
      assetData: {} as never, payload: () => ({ assetId: 'asset', text: 'text', language: 'hi' }),
      backoff: 1,
    })).resolves.toEqual({ id: 'job-record' });
    expect(transaction.queueDispatch.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        mediaJobId: 'job-record',
        payload: { assetId: 'asset', text: 'text', language: 'hi' },
      }),
    }));
    expect(dispatcher.wake).toHaveBeenCalledTimes(1);
  });

  it('returns an existing identical queued job without dispatching another', async () => {
    const active = { id: 'existing', payload: { inputKey: 'key' } };
    const transaction = {
      mediaJob: { findFirst: jest.fn().mockResolvedValue(active) },
      mediaAsset: { create: jest.fn() },
    };
    const dispatcher = { wake: jest.fn() };
    Object.assign(service, { prisma: {
      $transaction: jest.fn((callback: (tx: typeof transaction) => unknown) => callback(transaction)),
    }, dispatcher });
    await expect(service['dispatchMediaJob']({
      ownerId: 'owner', channelId: 'channel', scriptId: 'script', sceneId: 'scene',
      queueName: 'voice-generation', jobType: 'scene-voice', inputKey: 'key',
      assetData: {} as never, payload: () => ({ assetId: 'asset', text: 'text', language: 'hi' }),
      backoff: 1,
    })).resolves.toEqual(active);
    expect(transaction.mediaAsset.create).not.toHaveBeenCalled();
    expect(dispatcher.wake).toHaveBeenCalledTimes(1);
  });
});