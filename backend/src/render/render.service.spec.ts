import { ConflictException } from '@nestjs/common';
import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { RenderService } from './render.service';

describe('RenderService', () => {
  const service = Object.create(RenderService.prototype) as RenderService;

  it('rejects videos with missing audio or incorrect duration and frame rate', () => {
    const probe = {
      format: { duration: '10' },
      streams: [
        { codec_type: 'video', codec_name: 'h264', width: 1280, height: 720, r_frame_rate: '30/1' },
        { codec_type: 'audio' },
      ],
    };
    expect(service['evaluateQuality'](probe, 1280, 720, 30, 10).passed).toBe(true);
    expect(service['evaluateQuality']({ ...probe, streams: [probe.streams[0]] }, 1280, 720, 30, 10).passed).toBe(false);
    expect(service['evaluateQuality'](probe, 1280, 720, 30, 11).passed).toBe(false);
    expect(service['evaluateQuality'](probe, 1280, 720, 25, 10).passed).toBe(false);
  });

  it('rejects paths outside the storage root', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'render-path-test-'));
    try {
      await expect(service['resolveStorageFile'](root, '../outside')).rejects.toThrow('Invalid storage path');
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it('records a job before queueing and rejects duplicate renders', async () => {
    const transaction = {
      renderProject: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      renderJob: { create: jest.fn().mockResolvedValue({ id: 'record' }) },
    };
    const prisma = {
      renderProject: { findFirst: jest.fn().mockResolvedValue({ id: 'project' }) },
      script: { findFirst: jest.fn().mockResolvedValue({ status: 'APPROVED', version: 1 }) },
      approval: { findFirst: jest.fn().mockResolvedValue({ status: 'APPROVED' }) },
      $transaction: jest.fn((callback: (tx: typeof transaction) => unknown) => callback(transaction)),
    };
    const queue = {
      add: jest.fn(async () => {
        expect(transaction.renderJob.create).toHaveBeenCalled();
      }),
    };
    Object.assign(service, { prisma, queue });
    await expect(service.enqueueRender('owner', 'channel', 'project')).resolves.toEqual({ id: 'record' });
    expect(queue.add).toHaveBeenCalledTimes(1);
    transaction.renderProject.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(service.enqueueRender('owner', 'channel', 'project')).rejects.toBeInstanceOf(ConflictException);
    expect(queue.add).toHaveBeenCalledTimes(1);
  });

  it('marks a queued render failed when adding it to Redis fails', async () => {
    const transaction = {
      renderProject: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      renderJob: {
        create: jest.fn().mockResolvedValue({ id: 'record' }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const prisma = {
      renderProject: { findFirst: jest.fn().mockResolvedValue({ id: 'project' }) },
      script: { findFirst: jest.fn().mockResolvedValue({ status: 'APPROVED', version: 1 }) },
      approval: { findFirst: jest.fn().mockResolvedValue({ status: 'APPROVED' }) },
      $transaction: jest.fn((callback: (tx: typeof transaction) => unknown) => callback(transaction)),
    };
    Object.assign(service, {
      prisma,
      queue: { add: jest.fn().mockRejectedValue(new Error('Redis unavailable')) },
    });
    await expect(service.enqueueRender('owner', 'channel', 'project')).rejects.toThrow('Redis unavailable');
    expect(transaction.renderJob.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'FAILED', errorMessage: 'Redis unavailable' }),
    }));
    expect(transaction.renderProject.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'FAILED' }),
    }));
  });

  it('fails explicitly when a scene has no ready image or voice', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'render-scene-test-'));
    const previousRoot = process.env.MEDIA_STORAGE_PATH;
    process.env.MEDIA_STORAGE_PATH = root;
    const transaction = {
      renderProject: { update: jest.fn() },
      renderJob: { updateMany: jest.fn() },
    };
    const prisma = {
      renderProject: {
        update: jest.fn(),
        findUnique: jest.fn().mockResolvedValue({ id: 'project', scriptId: 'script' }),
      },
      renderJob: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      script: { findFirst: jest.fn().mockResolvedValue({ status: 'APPROVED', version: 1 }) },
      approval: { findFirst: jest.fn().mockResolvedValue({ status: 'APPROVED' }) },
      scriptScene: {
        findMany: jest.fn().mockResolvedValue([{ sceneNumber: 1, durationSeconds: 5, id: 'scene' }]),
      },
      mediaAsset: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn((callback: (tx: typeof transaction) => unknown) => callback(transaction)),
    };
    Object.assign(service, { prisma });
    try {
      await expect(service['processRender']({
        id: 'job',
        data: { projectId: 'project', ownerId: 'owner', channelId: 'channel' },
      } as never)).rejects.toThrow('Scene 1 requires an approved image and voice');
      expect(transaction.renderProject.update).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ status: 'FAILED' }),
      }));
    } finally {
      if (previousRoot === undefined) delete process.env.MEDIA_STORAGE_PATH;
      else process.env.MEDIA_STORAGE_PATH = previousRoot;
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});
