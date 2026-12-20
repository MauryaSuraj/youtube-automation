import { BadRequestException } from '@nestjs/common';
import { MediaService } from './media.service';
import { isApprovedAsset, sceneRevision } from '../common/production-prerequisites';
import { normalizeVoiceLanguage } from './voice-language';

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

  it('persists the job before dispatch and marks dispatch failure', async () => {
    const transaction = {
      mediaJob: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'job-record' }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      mediaAsset: {
        create: jest.fn().mockResolvedValue({ id: 'asset' }),
        update: jest.fn(),
      },
    };
    Object.assign(service, { prisma: {
      $transaction: jest.fn((callback: (tx: typeof transaction) => unknown) => callback(transaction)),
    } });
    const addJob = jest.fn(async () => {
      expect(transaction.mediaJob.create).toHaveBeenCalled();
      throw new Error('Redis unavailable');
    });
    await expect(service['dispatchMediaJob']({
      ownerId: 'owner', channelId: 'channel', scriptId: 'script', sceneId: 'scene',
      queueName: 'voice-generation', jobType: 'scene-voice', inputKey: 'key',
      assetData: {} as never, payload: () => ({ assetId: 'asset', text: 'text', language: 'hi' }),
      addJob, backoff: 1,
    })).rejects.toThrow('Redis unavailable');
    expect(transaction.mediaJob.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'FAILED' }),
    }));
    expect(transaction.mediaAsset.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'FAILED' }),
    }));
  });

  it('returns an existing identical queued job without dispatching another', async () => {
    const active = { id: 'existing', payload: { inputKey: 'key' } };
    const transaction = {
      mediaJob: { findFirst: jest.fn().mockResolvedValue(active) },
      mediaAsset: { create: jest.fn() },
    };
    Object.assign(service, { prisma: {
      $transaction: jest.fn((callback: (tx: typeof transaction) => unknown) => callback(transaction)),
    } });
    const addJob = jest.fn();
    await expect(service['dispatchMediaJob']({
      ownerId: 'owner', channelId: 'channel', scriptId: 'script', sceneId: 'scene',
      queueName: 'voice-generation', jobType: 'scene-voice', inputKey: 'key',
      assetData: {} as never, payload: () => ({ assetId: 'asset', text: 'text', language: 'hi' }),
      addJob, backoff: 1,
    })).resolves.toEqual(active);
    expect(transaction.mediaAsset.create).not.toHaveBeenCalled();
    expect(addJob).not.toHaveBeenCalled();
  });
});