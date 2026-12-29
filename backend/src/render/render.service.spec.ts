import { ConflictException } from '@nestjs/common';
import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { sceneRevision } from '../common/production-prerequisites';
import { RenderService } from './render.service';
import { freezeEditing } from './editing';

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
    expect(service['evaluateQuality']({ ...probe, streams: [probe.streams[0]] }, 1280, 720, 30, 10, false).passed).toBe(true);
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

  it('rejects a render job without an ID before updating any records', async () => {
    const updateMany = jest.fn();
    Object.assign(service, { prisma: { renderJob: { updateMany } } });
    await expect(service['processRender']({ data: {} } as never)).rejects.toThrow('Render job ID is missing');
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('records a job before queueing and rejects duplicate renders', async () => {
    const transaction = {
      renderProject: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      renderJob: { create: jest.fn().mockResolvedValue({ id: 'record' }) },
      queueDispatch: { create: jest.fn() },
    };
    const prisma = {
      channelSettings:{findUnique:jest.fn().mockResolvedValue(null)},
      renderProject: { findFirst: jest.fn().mockResolvedValue({ id: 'project' }) },
      script: { findFirst: jest.fn().mockResolvedValue({ status: 'APPROVED', version: 1 }) },
      approval: { findFirst: jest.fn().mockResolvedValue({ status: 'APPROVED' }) },
      $transaction: jest.fn((callback: (tx: typeof transaction) => unknown) => callback(transaction)),
    };
    const dispatcher = { wake: jest.fn() };
    Object.assign(service, { prisma, dispatcher });
    await expect(service.enqueueRender('owner', 'channel', 'project')).resolves.toEqual({ id: 'record' });
    expect(transaction.queueDispatch.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        renderJobId: 'record',
        payload: { ownerId: 'owner', channelId: 'channel', projectId: 'project', scriptVersion: 1 },
      }),
    }));
    expect(dispatcher.wake).toHaveBeenCalledTimes(1);
    transaction.renderProject.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(service.enqueueRender('owner', 'channel', 'project')).rejects.toBeInstanceOf(ConflictException);
    expect(dispatcher.wake).toHaveBeenCalledTimes(1);
  });

  it('does not wake dispatch when the outbox transaction fails', async () => {
    const transaction = {
      renderProject: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      renderJob: {
        create: jest.fn().mockResolvedValue({ id: 'record' }),
      },
      queueDispatch: { create: jest.fn().mockRejectedValue(new Error('Database unavailable')) },
    };
    const prisma = {
      channelSettings:{findUnique:jest.fn().mockResolvedValue(null)},
      renderProject: { findFirst: jest.fn().mockResolvedValue({ id: 'project' }) },
      script: { findFirst: jest.fn().mockResolvedValue({ status: 'APPROVED', version: 1 }) },
      approval: { findFirst: jest.fn().mockResolvedValue({ status: 'APPROVED' }) },
      $transaction: jest.fn((callback: (tx: typeof transaction) => unknown) => callback(transaction)),
    };
    const dispatcher = { wake: jest.fn() };
    Object.assign(service, { prisma, dispatcher });
    await expect(service.enqueueRender('owner', 'channel', 'project')).rejects.toThrow('Database unavailable');
    expect(dispatcher.wake).not.toHaveBeenCalled();
  });

  it('rejects a render when the approved script changed while it was queued', async () => {
    const transaction = {
      renderProject: { update: jest.fn() },
      renderJob: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: jest.fn().mockResolvedValue({ attempts: 1 }),
      },
    };
    const prisma = {
      renderProject: { update: jest.fn(), findUnique: jest.fn().mockResolvedValue({ scriptId: 'script' }) },
      renderJob: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      script: { findFirst: jest.fn().mockResolvedValue({ status: 'APPROVED', version: 2 }) },
      approval: { findFirst: jest.fn().mockResolvedValue({ status: 'APPROVED' }) },
      $transaction: jest.fn((callback: (tx: typeof transaction) => unknown) => callback(transaction)),
    };
    Object.assign(service, { prisma });
    await expect(service['processRender']({
      id: 'job', data: { projectId: 'project', ownerId: 'owner', channelId: 'channel', scriptVersion: 1 },
    } as never)).rejects.toThrow('Script changed while render was queued');
  });

  it('fails explicitly when a scene has no ready image or voice', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'render-scene-test-'));
    const previousRoot = process.env.MEDIA_STORAGE_PATH;
    process.env.MEDIA_STORAGE_PATH = root;
    const transaction = {
      renderProject: { update: jest.fn() },
      renderJob: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: jest.fn().mockResolvedValue({ attempts: 1 }),
      },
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

  it('extends rendered scenes to preserve long voice audio and aligns subtitles', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'render-duration-test-'));
    const previousRoot = process.env.MEDIA_STORAGE_PATH;
    process.env.MEDIA_STORAGE_PATH = root;
    const renderer = Object.create(RenderService.prototype) as RenderService;
    const scenes = [12, 45, 12].map((durationSeconds, index) => ({
      id: `scene-${index + 1}`, ownerId: 'owner', channelId: 'channel', scriptId: 'script',
      sceneNumber: index + 1, sceneTitle: ['Mystery','Fear','Hope'][index], durationSeconds,
      narration: 'Narration', dialogues: [], characterIds: [], backgroundDescription: null,
      visualDescription: 'Visual', cameraDirection: null, animationDirection: null,
      soundEffects: [], subtitleText: null, imagePrompt: null, continuityNotes: null,
      createdAt: new Date(), updatedAt: new Date(),
    }));
    const transaction = {
      renderProject: { update: jest.fn() },
      renderJob: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: jest.fn().mockResolvedValue({ attempts: 1 }),
      },
    };
    const prisma = {
      renderProject: { findUnique: jest.fn().mockResolvedValue({ id: 'project', scriptId: 'script' }) },
      script: { findFirst: jest.fn().mockResolvedValue({ status: 'APPROVED', version: 1 }) },
      approval: { findFirst: jest.fn().mockResolvedValue({ status: 'APPROVED' }) },
      scriptScene: { findMany: jest.fn().mockResolvedValue(scenes) },
      mediaAsset: {
        findMany: jest.fn(({ where }: { where: { sceneId: string; kind: string } }) => {
          const scene = scenes.find((item) => item.id === where.sceneId);
          if (!scene) throw new Error('Unexpected scene');
          return Promise.resolve([{
            relativePath: where.kind === 'SCENE_IMAGE' ? 'image.png' : 'voice.wav',
            metadata: { scriptVersion: 1, sceneRevision: sceneRevision(scene), review: { status: 'APPROVED' } },
          }]);
        }),
      },
      $transaction: jest.fn((callback: (tx: typeof transaction) => unknown) => callback(transaction)),
    };
    Object.assign(renderer, { prisma });
    renderer['runFfprobe'] = jest.fn()
      .mockResolvedValueOnce({ format: { duration: '23.731701' }, streams: [{ codec_type: 'audio' }] })
      .mockResolvedValueOnce({ format: { duration: '42.338186' }, streams: [{ codec_type: 'audio' }] })
      .mockResolvedValueOnce({ format: { duration: '12.01' }, streams: [{ codec_type: 'audio' }] });
    const capture = jest.fn().mockRejectedValue(new Error('Timeline captured'));
    renderer['updateProgress'] = capture;
    try {
      await fs.writeFile(path.join(root, 'image.png'), 'image');
      await fs.writeFile(path.join(root, 'voice.wav'), 'audio');
      await expect(renderer['processRender']({
        id: 'job', data: { projectId: 'project', ownerId: 'owner', channelId: 'channel',editing:await freezeEditing({musicMode:'adaptive'}) },
      } as never)).rejects.toThrow('Timeline captured');
      const timeline = capture.mock.calls[0][3];
      expect(timeline.map((scene: { durationSeconds: number }) => scene.durationSeconds)).toEqual([24, 45, 13]);
      expect(timeline.map((scene:{musicMood:string;musicSource:string})=>[scene.musicMood,scene.musicSource])).toEqual([['mystery','Local ambient score'],['fear','Local ambient score'],['hope','Local ambient score']]);
      expect(renderer['buildSrt'](timeline)).toContain('00:00:24,000 --> 00:01:06,338'); // caption ends when measured narration ends, not at subsequent scene boundary
      expect(scenes.map((scene) => scene.durationSeconds)).toEqual([12, 45, 12]);
    } finally {
      if (previousRoot === undefined) delete process.env.MEDIA_STORAGE_PATH;
      else process.env.MEDIA_STORAGE_PATH = previousRoot;
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it('does not change a render project for a superseded attempt', async () => {
    const transaction = {
      renderJob: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      renderProject: { update: jest.fn() },
    };
    Object.assign(service, { prisma: {
      $transaction: (callback: (tx: typeof transaction) => unknown) => callback(transaction),
    } });
    await expect(service['updateProgress']({
      id: 'job', data: { projectId: 'project' }, updateProgress: jest.fn(),
    } as never, 1, 20, [])).rejects.toThrow('Render job attempt is no longer active');
    expect(transaction.renderJob.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { queueJobId: 'job', status: 'RUNNING', attempts: 1 },
    }));
    expect(transaction.renderProject.update).not.toHaveBeenCalled();
  });
});
