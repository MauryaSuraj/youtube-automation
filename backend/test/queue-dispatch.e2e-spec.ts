import { createHash, randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import cookieParser = require('cookie-parser');
import * as request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { QueueDispatchService } from '../src/queue/queue-dispatch.service';
import { MediaService } from '../src/media/media.service';
import { ImageGenerationCancelled } from '../src/media/comfyui-image-provider';
import { UnrecoverableError } from 'bullmq';
import { VideoProjectsService } from '../src/video-projects/video-projects.service';
import { AiService } from '../src/ai/ai.service';
import { OllamaTextProvider } from '../src/ai/ollama-text-provider';
import { ModelRegistryService } from '../src/ai/model-registry.service';
import { ProductionWorkflowService } from '../src/video-projects/production-workflow.service';
import { completeWorkflowStage } from '../src/video-projects/workflow-fence';
import { CreativeService } from '../src/creative/creative.service';
import { ComfyUiImageProvider } from '../src/media/comfyui-image-provider';
import { VoiceRegistryService } from '../src/media/voice-registry.service';
import { EspeakVoiceProvider } from '../src/media/espeak-voice-provider';
import { PiperVoiceProvider } from '../src/media/piper-voice-provider';
import { VisualPromptService } from '../src/media/visual-prompt.service';
import { sceneRevision } from '../src/common/production-prerequisites';
import { ValidationPipe } from '@nestjs/common';
import { RenderService } from '../src/render/render.service';
import { ResearchService } from '../src/research/research.service';
import { AppModule } from '../src/app.module';
import { GpuSchedulerService, STOPPED_GPU_CONFIRMATION } from '../src/redis/gpu-scheduler.service';
import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const integration = process.env.RUN_OUTBOX_INTEGRATION_TEST === 'true' ? describe : describe.skip;

integration('queue outbox with isolated PostgreSQL and Redis', () => {
  let prisma: PrismaService;
  let dispatcher: QueueDispatchService | undefined;
  let storageRoot: string | undefined;
  const previousStorageRoot = process.env.MEDIA_STORAGE_PATH;

  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL ?? '');
    if (url.hostname !== '127.0.0.1' || url.pathname !== '/outbox_integration' || url.port === '5432' ||
        process.env.REDIS_HOST !== '127.0.0.1' || !process.env.REDIS_PORT || process.env.REDIS_PORT === '6379') {
      throw new Error('Outbox integration tests require isolated local PostgreSQL and Redis ports');
    }
    storageRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'outbox-integration-storage-'));
    process.env.MEDIA_STORAGE_PATH = storageRoot;
    prisma = new PrismaService();
    await prisma.$connect();
  });

  afterAll(async () => {
    await dispatcher?.onModuleDestroy();
    await prisma?.$disconnect();
    if (previousStorageRoot === undefined) delete process.env.MEDIA_STORAGE_PATH;
    else process.env.MEDIA_STORAGE_PATH = previousStorageRoot;
    if (storageRoot) await fs.rm(storageRoot, { recursive: true, force: true });
  });

  async function connectDispatcher(): Promise<QueueDispatchService> {
    const instance = new QueueDispatchService(prisma);
    const connection = instance['connection'];
    if (connection.status !== 'ready') {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Test Redis did not become ready')), 10_000);
        connection.once('ready', () => { clearTimeout(timer); resolve(); });
      });
    }
    await Promise.all([...instance['queues'].values()].map((queue) => queue.waitUntilReady()));
    return instance;
  }

  it('fences stale worker attempts and rolls back an incomplete asset commit', async () => {
    const owner = await prisma.user.create({ data: {
      email: `${randomUUID()}@example.invalid`, name: 'Test', passwordHash: 'test',
    } });
    const channel = await prisma.channel.create({ data: { ownerId: owner.id, name: 'Test' } });
    const asset = await prisma.mediaAsset.create({ data: {
      ownerId: owner.id, channelId: channel.id, kind: 'VOICE_AUDIO', providerName: 'test', status: 'PROCESSING',
    } });
    const job = await prisma.mediaJob.create({ data: {
      ownerId: owner.id, channelId: channel.id, queueName: 'voice-generation', status: 'RUNNING',
      queueJobId: randomUUID(), correlationId: randomUUID(), jobType: 'scene-voice', attempts: 2,
      payload: { assetId: asset.id },
    } });
    const media = Object.create(MediaService.prototype) as MediaService;
    Object.assign(media, { prisma });

    await expect(media['completeAsset'](job.queueJobId, 1, asset.id, { status: 'READY' }))
      .rejects.toThrow('Media job attempt is no longer active');
    await media['markJobFailed']({
      id: job.queueJobId, data: { assetId: asset.id }, attemptsMade: 0, opts: { attempts: 1 },
    } as never, 1, new Error('late failure'));
    expect((await prisma.mediaJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe('RUNNING');
    expect((await prisma.mediaAsset.findUniqueOrThrow({ where: { id: asset.id } })).status).toBe('PROCESSING');

    await expect(media['completeAsset'](job.queueJobId, 2, randomUUID(), { status: 'READY' })).rejects.toThrow();
    expect((await prisma.mediaJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe('RUNNING');
    await media['completeAsset'](job.queueJobId, 2, asset.id, { status: 'READY' });
    expect((await prisma.mediaJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe('COMPLETED');
    expect((await prisma.mediaAsset.findUniqueOrThrow({ where: { id: asset.id } })).status).toBe('READY');

    const script = await prisma.script.create({ data: {
      ownerId: owner.id, channelId: channel.id, title: 'Test', language: 'hi',
      content: {}, status: 'APPROVED', modelName: 'test',
    } });
    const project = await prisma.renderProject.create({ data: {
      ownerId: owner.id, channelId: channel.id, scriptId: script.id, title: 'Test', status: 'RENDERING',
    } });
    const renderJob = await prisma.renderJob.create({ data: {
      projectId: project.id, queueJobId: randomUUID(), correlationId: randomUUID(), status: 'RUNNING', attempts: 2,
    } });
    const render = Object.create(RenderService.prototype) as RenderService;
    Object.assign(render, { prisma });
    await expect(render['updateProgress']({
      id: renderJob.queueJobId, data: { projectId: project.id }, updateProgress: jest.fn(),
    } as never, 1, 20, [])).rejects.toThrow('Render job attempt is no longer active');
    expect((await prisma.renderProject.findUniqueOrThrow({ where: { id: project.id } })).status).toBe('RENDERING');
    expect((await prisma.renderJob.findUniqueOrThrow({ where: { id: renderJob.id } })).progress).toBe(0);
  });

  it('links channel-owned project inputs and derives readiness from current approved revisions', async () => {
    const owner = await prisma.user.create({ data: {
      email: `${randomUUID()}@example.invalid`, name: 'Owner', passwordHash: 'test',
    } });
    const channel = await prisma.channel.create({ data: { ownerId: owner.id, name: 'Channel' } });
    const otherChannel = await prisma.channel.create({ data: { ownerId: owner.id, name: 'Other channel' } });
    const research = await prisma.researchRun.create({ data: {
      ownerId: owner.id, channelId: channel.id, prompt: 'Research',
      sources: { create: { title: 'Source', verified: true } },
    } });
    const idea = await prisma.contentIdea.create({ data: {
      ownerId: owner.id, channelId: channel.id, title: 'Idea', description: 'Description', rationale: 'Reason',
      researchRunId: research.id, keywords: { create: { term: 'keyword' } },
    } });
    const otherIdea = await prisma.contentIdea.create({ data: {
      ownerId: owner.id, channelId: otherChannel.id, title: 'Other', description: 'Description', rationale: 'Reason',
    } });
    const calendar = await prisma.contentCalendar.create({ data: {
      ownerId: owner.id, channelId: channel.id, ideaId: idea.id, title: 'Schedule', plannedDate: new Date(),
    } });
    const script = await prisma.script.create({ data: {
      ownerId: owner.id, channelId: channel.id, title: 'Script', language: 'hi',
      content: {}, status: 'DRAFT', modelName: 'test',
    } });
    const otherScript = await prisma.script.create({ data: {
      ownerId: owner.id, channelId: otherChannel.id, title: 'Other', language: 'hi',
      content: {}, modelName: 'test',
    } });
    const service = new VideoProjectsService(prisma);
    await expect(service.create(randomUUID(), channel.id, { title: 'Invalid owner' })).rejects.toThrow('Channel not found');
    await expect(service.create(owner.id, channel.id, { title: ' ', ideaId: idea.id })).rejects.toThrow('blank');
    await expect(service.create(owner.id, channel.id, { title: 'Invalid idea', ideaId: otherIdea.id })).rejects.toThrow('idea not found');
    await expect(service.create(owner.id, channel.id, { title: 'Mismatch', calendarId: calendar.id, ideaId: otherIdea.id }))
      .rejects.toThrow('different idea');
    const project = await service.create(owner.id, channel.id, { title: '  Project  ', calendarId: calendar.id });
    expect(project).toMatchObject({ title: 'Project', ideaId: idea.id, calendarId: calendar.id });
    const researchService = new ResearchService(prisma, {} as OllamaTextProvider, {} as ModelRegistryService);
    expect(await researchService.calendar(owner.id, channel.id)).toEqual([
      expect.objectContaining({ id: calendar.id, videoProjectId: project.id }),
    ]);
    expect(await service.detail(owner.id, channel.id, project.id)).toMatchObject({
      stage: 'SCRIPT', channel: { name: 'Channel' },
      idea: { keywords: [{ term: 'keyword' }] }, research: { id: research.id, sources: [{ title: 'Source' }] },
    });
    const foreignResearch = await prisma.researchRun.create({ data: {
      ownerId: owner.id, channelId: otherChannel.id, prompt: 'Other research',
    } });
    await prisma.contentIdea.update({ where: { id: idea.id }, data: { researchRunId: foreignResearch.id } });
    expect((await service.detail(owner.id, channel.id, project.id)).research).toBeNull();
    await prisma.contentIdea.update({ where: { id: idea.id }, data: { researchRunId: research.id } });
    await prisma.videoProject.update({ where: { id: project.id }, data: { ideaId: otherIdea.id } });
    expect(await service.detail(owner.id, channel.id, project.id)).toMatchObject({ idea: null, research: null });
    await prisma.videoProject.update({ where: { id: project.id }, data: { ideaId: idea.id } });
    await expect(service.detail(owner.id, otherChannel.id, project.id)).rejects.toThrow('not found');
    await expect(service.attachScript(owner.id, channel.id, project.id, otherScript.id)).rejects.toThrow('Script not found');
    await expect(Promise.all([
      service.attachScript(owner.id, channel.id, project.id, script.id),
      service.attachScript(owner.id, channel.id, project.id, script.id),
    ])).resolves.toHaveLength(2);
    expect((await service.detail(owner.id, channel.id, project.id)).stage).toBe('SCRIPT_REVIEW');
    await expect(service.create(owner.id, channel.id, { title: 'Duplicate script', scriptId: script.id }))
      .rejects.toThrow('already linked');
    await expect(service.create(owner.id, channel.id, { title: 'Duplicate schedule', calendarId: calendar.id }))
      .rejects.toThrow('already linked');

    await prisma.script.update({ where: { id: script.id }, data: { status: 'APPROVED' } });
    await prisma.approval.create({ data: {
      ownerId: owner.id, entityType: 'SCRIPT', entityId: script.id, status: 'APPROVED', version: script.version,
    } });
    expect((await service.detail(owner.id, channel.id, project.id)).stage).toBe('STORYBOARD');
    const character = await prisma.character.create({ data: {
      ownerId: owner.id, channelId: channel.id, name: 'Hero', description: 'Hero',
    } });
    const foreignCharacter = await prisma.character.create({ data: {
      ownerId: owner.id, channelId: otherChannel.id, name: 'Other', description: 'Other',
    } });
    const scene = await prisma.scriptScene.create({ data: {
      ownerId: owner.id, channelId: channel.id, scriptId: script.id, sceneNumber: 1,
      sceneTitle: 'Scene', durationSeconds: 10, narration: 'नमस्ते', visualDescription: 'Village',
      characterIds: [character.id, foreignCharacter.id, 'invalid-character-id'],
    } });
    const metadata = { scriptVersion: script.version, sceneRevision: sceneRevision(scene), review: { status: 'APPROVED' } };
    await prisma.mediaAsset.createMany({ data: ['SCENE_IMAGE', 'VOICE_AUDIO'].map((kind) => ({
      ownerId: owner.id, channelId: channel.id, scriptId: script.id, sceneId: scene.id,
      kind: kind as 'SCENE_IMAGE' | 'VOICE_AUDIO', providerName: 'test', status: 'READY', relativePath: 'test/file', metadata,
    })) });
    const failedJob = await prisma.mediaJob.create({ data: {
      ownerId: owner.id, channelId: channel.id, scriptId: script.id, sceneId: scene.id,
      queueName: 'voice-generation', queueJobId: randomUUID(), correlationId: randomUUID(),
      jobType: 'scene-voice', status: 'FAILED', progress: 40, attempts: 1, errorMessage: 'Voice failed',
    } });
    await prisma.mediaJob.create({ data: {
      ownerId: owner.id, channelId: otherChannel.id, scriptId: script.id, sceneId: scene.id,
      queueName: 'voice-generation', queueJobId: randomUUID(), correlationId: randomUUID(), jobType: 'scene-voice',
    } });
    const render = await prisma.renderProject.create({ data: {
      ownerId: owner.id, channelId: channel.id, scriptId: script.id, title: 'Preview', status: 'FAILED',
    } });
    const renderJob = await prisma.renderJob.create({ data: {
      projectId: render.id, queueJobId: randomUUID(), correlationId: randomUUID(), status: 'FAILED',
      progress: 20, attempts: 1, errorMessage: 'Render failed',
    } });
    const ready = await service.detail(owner.id, channel.id, project.id);
    expect(ready.stage).toBe('RENDER');
    expect(ready.characters).toEqual([expect.objectContaining({ id: character.id, name: 'Hero' })]);
    expect(ready.missingCharacterReferences).toBe(2);
    expect(ready.scenes).toEqual([expect.objectContaining({
      id: scene.id, sceneNumber: 1, title: 'Scene',
      characterIds: [character.id, foreignCharacter.id, 'invalid-character-id'], imageApproved: true, voiceApproved: true,
    })]);
    expect(ready.mediaJobs).toEqual([expect.objectContaining({ id: failedJob.id, errorMessage: 'Voice failed', attempts: 1 })]);
    expect(ready.renders).toEqual([expect.objectContaining({
      id: render.id, renderJobs: [expect.objectContaining({ id: renderJob.id, errorMessage: 'Render failed', progress: 20 })],
    })]);
    await prisma.mediaAsset.updateMany({ where: { sceneId: scene.id, kind: 'VOICE_AUDIO' }, data: { relativePath: null } });
    expect((await service.detail(owner.id, channel.id, project.id)).stage).toBe('MEDIA_REVIEW');
    await prisma.mediaAsset.updateMany({ where: { sceneId: scene.id, kind: 'VOICE_AUDIO' }, data: { relativePath: 'test/file' } });
    await prisma.scriptScene.update({ where: { id: scene.id }, data: { narration: 'बदली हुई कथा' } });
    const stale = await service.detail(owner.id, channel.id, project.id);
    expect(stale.stage).toBe('MEDIA_REVIEW');
    expect(stale.scenes[0]).toMatchObject({ imageApproved: false, voiceApproved: false });
    const creative = new CreativeService(prisma);
    await creative.updateScene(owner.id, channel.id, script.id, scene.id, {
      characterIds: [character.id], expectedScriptVersion: script.version,
    });
    const edited = await service.detail(owner.id, channel.id, project.id);
    expect(edited).toMatchObject({ stage: 'SCRIPT_REVIEW', missingCharacterReferences: 0, script: { version: 2, status: 'DRAFT' } });
    expect(edited.scenes[0]).toMatchObject({ characterIds: [character.id], imageApproved: false, voiceApproved: false });
    await expect(creative.updateScene(owner.id, channel.id, script.id, scene.id, {
      narration: 'Stale edit', expectedScriptVersion: script.version,
    })).rejects.toThrow('script changed while editing');
    expect((await prisma.scriptScene.findUniqueOrThrow({ where: { id: scene.id } })).narration).toBe('बदली हुई कथा');
  });

  it('edits project details without crossing channels or changing established creative inputs', async () => {
    const owner = await prisma.user.create({ data: {
      email: `${randomUUID()}@example.invalid`, name: 'Owner', passwordHash: 'test',
    } });
    const channel = await prisma.channel.create({ data: { ownerId: owner.id, name: 'Channel' } });
    const otherChannel = await prisma.channel.create({ data: { ownerId: owner.id, name: 'Other channel' } });
    const idea = await prisma.contentIdea.create({ data: {
      ownerId: owner.id, channelId: channel.id, title: 'First', description: 'First', rationale: 'First',
    } });
    const secondIdea = await prisma.contentIdea.create({ data: {
      ownerId: owner.id, channelId: channel.id, title: 'Second', description: 'Second', rationale: 'Second',
    } });
    const foreignIdea = await prisma.contentIdea.create({ data: {
      ownerId: owner.id, channelId: otherChannel.id, title: 'Foreign', description: 'Foreign', rationale: 'Foreign',
    } });
    const calendar = await prisma.contentCalendar.create({ data: {
      ownerId: owner.id, channelId: channel.id, ideaId: idea.id, title: 'First schedule', plannedDate: new Date(),
    } });
    const secondCalendar = await prisma.contentCalendar.create({ data: {
      ownerId: owner.id, channelId: channel.id, ideaId: secondIdea.id, title: 'Second schedule', plannedDate: new Date(),
    } });
    const service = new VideoProjectsService(prisma);
    const project = await service.create(owner.id, channel.id, { title: 'Project', calendarId: calendar.id });
    await expect(service.update(randomUUID(), channel.id, project.id, { title: 'Other' })).rejects.toThrow('not found');
    await expect(service.update(owner.id, channel.id, project.id, {})).rejects.toThrow('at least one');
    await expect(service.update(owner.id, channel.id, project.id, { title: '  ' })).rejects.toThrow('blank');
    await expect(service.update(owner.id, channel.id, project.id, { ideaId: secondIdea.id })).rejects.toThrow('different idea');
    await expect(service.update(owner.id, channel.id, project.id, { ideaId: foreignIdea.id, calendarId: null }))
      .rejects.toThrow('idea not found');
    expect(await service.update(owner.id, channel.id, project.id, {
      title: ' Updated ', ideaId: secondIdea.id, calendarId: secondCalendar.id,
    })).toMatchObject({ title: 'Updated', ideaId: secondIdea.id, calendarId: secondCalendar.id });
    const otherProject = await service.create(owner.id, channel.id, { title: 'Other', calendarId: calendar.id });
    await expect(service.update(owner.id, channel.id, project.id, { ideaId: idea.id, calendarId: calendar.id }))
      .rejects.toThrow('already linked');
    const research = new ResearchService(prisma, {} as OllamaTextProvider, {} as ModelRegistryService);
    await prisma.videoProject.create({ data: {
      ownerId: owner.id, channelId: otherChannel.id, title: 'Cross-channel reference', ideaId: secondIdea.id,
    } });
    const ideas = await research.ideas(owner.id, channel.id);
    expect(ideas.find(item => item.id === secondIdea.id)?.videoProjects).toEqual([{ id: project.id, title: 'Updated' }]);
    const script = await prisma.script.create({ data: {
      ownerId: owner.id, channelId: channel.id, title: 'Script', language: 'en', content: {}, modelName: 'test',
    } });
    await service.attachScript(owner.id, channel.id, project.id, script.id);
    await expect(service.update(owner.id, channel.id, project.id, { ideaId: idea.id, calendarId: null }))
      .rejects.toThrow('cannot be changed');
    expect(await service.update(owner.id, channel.id, project.id, { title: 'Renamed', calendarId: null }))
      .toMatchObject({ title: 'Renamed', calendarId: null, ideaId: secondIdea.id, scriptId: script.id });
    await prisma.productionWorkflow.create({ data: {
      projectId: otherProject.id, mode: 'MANUAL', status: 'CANCELLED', currentStage: 'SCRIPT',
    } });
    await expect(service.update(owner.id, channel.id, otherProject.id, { ideaId: secondIdea.id, calendarId: null }))
      .rejects.toThrow('cannot be changed');

    const foreignCalendar = await prisma.contentCalendar.create({ data: {
      ownerId: owner.id, channelId: otherChannel.id, title: 'Foreign schedule', plannedDate: new Date(),
    } });
    const foreignScript = await prisma.script.create({ data: {
      ownerId: owner.id, channelId: otherChannel.id, title: 'Foreign script', language: 'en', content: {}, modelName: 'test',
    } });
    const invalid = await prisma.videoProject.create({ data: {
      ownerId: owner.id, channelId: channel.id, title: 'Invalid references',
      ideaId: foreignIdea.id, calendarId: foreignCalendar.id, scriptId: foreignScript.id,
    } });
    expect((await service.list(owner.id, channel.id)).find(item => item.id === invalid.id))
      .toMatchObject({ idea: null, calendar: null, script: null });
  });

  it('associates generated scripts with the intended project and fences competing attachments', async () => {
    const owner = await prisma.user.create({ data: {
      email: `${randomUUID()}@example.invalid`, name: 'Owner', passwordHash: 'test',
    } });
    const channel = await prisma.channel.create({ data: { ownerId: owner.id, name: 'Channel', language: 'en' } });
    const otherChannel = await prisma.channel.create({ data: { ownerId: owner.id, name: 'Other' } });
    const research = await prisma.researchRun.create({ data: {
      ownerId: owner.id, channelId: channel.id, prompt: 'Research',
      sources: { create: { title: 'Source evidence', snippet: 'Relevant fact', verified: false } },
    } });
    const idea = await prisma.contentIdea.create({ data: {
      ownerId: owner.id, channelId: channel.id, title: 'Selected idea', description: 'A distinctive topic',
      rationale: 'Potential audience interest', researchRunId: research.id,
      keywords: { create: { term: 'forest' } },
    } });
    const projects = new VideoProjectsService(prisma);
    const project = await projects.create(owner.id, channel.id, { title: 'Project', ideaId: idea.id });
    const provider = new OllamaTextProvider({} as GpuSchedulerService);
    const models = new ModelRegistryService(prisma, provider);
    jest.spyOn(models, 'resolve').mockResolvedValue('test');
    const response = {
      text: JSON.stringify({
        title: 'Generated story', language: 'en', summary: 'A sufficiently long summary for the story.',
        scenes: [{ sceneNumber: 1, sceneTitle: 'Opening', durationSeconds: 10,
          narration: 'A person arrives in a small village.', visualDescription: 'A quiet village at sunrise.' }],
      }),
      model: 'test', promptTokens: 1, completionTokens: 1, durationMs: 1,
    };
    const generate = jest.spyOn(provider, 'generate').mockResolvedValue(response);
    const ai = new AiService(prisma, provider, models);

    await expect(ai.generateScript(owner.id, otherChannel.id, { topic: 'Story', projectId: project.id }))
      .rejects.toThrow('Video project not found');
    expect(generate).not.toHaveBeenCalled();
    const script = await ai.generateScript(owner.id, channel.id, { topic: 'Story', projectId: project.id });
    expect((await prisma.videoProject.findUniqueOrThrow({ where: { id: project.id } })).scriptId).toBe(script.id);
    expect((await prisma.approval.findFirst({ where: { entityId: script.id, entityType: 'SCRIPT' } }))?.status).toBe('PENDING');
    expect(generate.mock.calls[0][0].prompt).toContain('Idea description: A distinctive topic');
    expect(generate.mock.calls[0][0].prompt).toContain('forest');
    expect(generate.mock.calls[0][0].prompt).toContain('Source evidence');
    await expect(ai.generateScript(owner.id, channel.id, { topic: 'Story', projectId: project.id }))
      .rejects.toThrow('already has a script');
    expect(generate).toHaveBeenCalledTimes(1);

    const race = await projects.create(owner.id, channel.id, { title: 'Race' });
    const existing = await prisma.script.create({ data: {
      ownerId: owner.id, channelId: channel.id, title: 'Existing', language: 'en', content: {}, modelName: 'test',
    } });
    generate.mockImplementationOnce(async () => {
      await projects.attachScript(owner.id, channel.id, race.id, existing.id);
      return response;
    });
    const before = await prisma.script.count({ where: { ownerId: owner.id, channelId: channel.id } });
    await expect(ai.generateScript(owner.id, channel.id, { topic: 'Story', projectId: race.id }))
      .rejects.toThrow('project changed during generation');
    expect((await prisma.videoProject.findUniqueOrThrow({ where: { id: race.id } })).scriptId).toBe(existing.id);
    expect(await prisma.script.count({ where: { ownerId: owner.id, channelId: channel.id } })).toBe(before);
    const ideaRace = await projects.create(owner.id, channel.id, { title: 'Idea race', ideaId: idea.id });
    generate.mockImplementationOnce(async () => {
      await projects.update(owner.id, channel.id, ideaRace.id, { ideaId: null });
      await projects.update(owner.id, channel.id, ideaRace.id, { ideaId: idea.id });
      return response;
    });
    await expect(ai.generateScript(owner.id, channel.id, { topic: 'Story', projectId: ideaRace.id }))
      .rejects.toThrow('project changed during generation');
    expect((await prisma.videoProject.findUniqueOrThrow({ where: { id: ideaRace.id } })).scriptId).toBeNull();
    expect(await prisma.script.count({ where: { ownerId: owner.id, channelId: channel.id } })).toBe(before);
    const standalone = await ai.generateScript(owner.id, channel.id, { topic: 'Standalone story' });
    expect(standalone.title).toBe('Generated story');
  });

  it('runs a hybrid workflow through script and media approval with durable stage records', async () => {
    const owner = await prisma.user.create({ data: {
      email: `${randomUUID()}@example.invalid`, name: 'Owner', passwordHash: 'test',
    } });
    const channel = await prisma.channel.create({ data: { ownerId: owner.id, name: 'Channel', language: 'en' } });
    const project = await new VideoProjectsService(prisma).create(owner.id, channel.id, { title: 'Village story' });
    const provider = new OllamaTextProvider({} as GpuSchedulerService);
    const models = new ModelRegistryService(prisma, provider);
    jest.spyOn(models, 'resolve').mockResolvedValue('test');
    const generate = jest.spyOn(provider, 'generate').mockResolvedValue({
      text: JSON.stringify({
        title: 'Generated story', language: 'en', summary: 'A sufficiently long summary for the story.',
        scenes: [{ sceneNumber: 1, sceneTitle: 'Opening', durationSeconds: 10,
          narration: 'A person arrives in a small village.', visualDescription: 'A quiet village at sunrise.' }],
      }),
      model: 'test', promptTokens: 1, completionTokens: 1, durationMs: 1,
    });
    const testDispatcher = await connectDispatcher();
    const espeak = new EspeakVoiceProvider();
    const voices = new VoiceRegistryService(espeak, new PiperVoiceProvider());
    jest.spyOn(voices, 'select').mockResolvedValue(espeak);
    const visuals = new VisualPromptService(models, provider);
    jest.spyOn(visuals, 'generate').mockResolvedValue({
      prompt: 'A quiet village at sunrise with a winding path', instructions: 'test', model: 'test',
    });
    const media = new MediaService(prisma, new ComfyUiImageProvider({} as GpuSchedulerService), voices, visuals, testDispatcher);
    const renderService = new RenderService(prisma, testDispatcher);
    const workflow = new ProductionWorkflowService(
      prisma, new AiService(prisma, provider, models), new CreativeService(prisma), media, renderService,
    );
    workflow.onModuleInit();
    const waitFor = async (status: string, stage: string) => {
      for (let i = 0; i < 100; i++) {
        const current = await workflow.latest(owner.id, channel.id, project.id);
        if (current?.status === status && current.currentStage === stage) return current;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      const current = await workflow.latest(owner.id, channel.id, project.id);
      throw new Error(`Workflow did not reach ${status}/${stage}: ${JSON.stringify(current)}`);
    };
    try {
      const started = await workflow.start(owner.id, channel.id, project.id);
      expect(started).toMatchObject({ mode: 'HYBRID', status: 'ACTIVE', currentStage: 'SCRIPT' });
      await expect(workflow.start(owner.id, channel.id, project.id)).rejects.toThrow('already has an active workflow');
      await expect(workflow.latest(randomUUID(), channel.id, project.id)).rejects.toThrow('not found');
      const review = await waitFor('WAITING_APPROVAL', 'SCRIPT_REVIEW');
      expect(review.stages).toEqual([expect.objectContaining({ name: 'SCRIPT', status: 'COMPLETED', attempts: 1, progress: 100 })]);
      expect(generate).toHaveBeenCalledTimes(1);
      const linked = await prisma.videoProject.findUniqueOrThrow({ where: { id: project.id } });
      if (!linked.scriptId) throw new Error('Generated script was not linked');
      const script = await prisma.script.findUniqueOrThrow({ where: { id: linked.scriptId } });
      await prisma.$transaction([
        prisma.script.update({ where: { id: script.id }, data: { status: 'APPROVED' } }),
        prisma.approval.updateMany({ where: { ownerId: owner.id, entityId: script.id, version: script.version }, data: { status: 'APPROVED' } }),
      ]);
      const mediaReview = await waitFor('WAITING_APPROVAL', 'MEDIA_REVIEW');
      expect(mediaReview.stages).toEqual([
        expect.objectContaining({ name: 'SCRIPT', status: 'COMPLETED' }),
        expect.objectContaining({ name: 'STORYBOARD', status: 'COMPLETED', attempts: 1, progress: 100 }),
        expect.objectContaining({ name: 'MEDIA', status: 'COMPLETED', attempts: 1, progress: 100 }),
      ]);
      expect(await prisma.scriptScene.count({ where: { scriptId: script.id } })).toBe(1);
      expect(await prisma.mediaJob.count({ where: { scriptId: script.id } })).toBe(2);
      await expect(workflow.resume(owner.id, channel.id, project.id, started.id)).rejects.toThrow(/Review and approve|Media jobs are queued/);
      await prisma.mediaJob.updateMany({
        where: { ownerId: owner.id, channelId: channel.id, scriptId: script.id, status: 'QUEUE_PENDING' },
        data: { status: 'COMPLETED', progress: 100, completedAt: new Date() },
      });
      const assets = await prisma.mediaAsset.findMany({ where: { ownerId: owner.id, channelId: channel.id, scriptId: script.id } });
      expect(assets).toHaveLength(2);
      for (const asset of assets) {
        if (!asset.metadata || typeof asset.metadata !== 'object' || Array.isArray(asset.metadata)) throw new Error('Missing asset metadata');
        await prisma.mediaAsset.update({ where: { id: asset.id }, data: {
          status: 'READY', relativePath: 'test/file', metadata: { ...asset.metadata, review: { status: 'APPROVED' } },
        } });
      }
      const rendering = await waitFor('WAITING_RENDER', 'PREVIEW_RENDER');
      const renderStage = rendering.stages.find(stage => stage.name === 'RENDER');
      expect(renderStage).toMatchObject({ status: 'COMPLETED', progress: 100, attempts: 1 });
      if (!renderStage?.output || typeof renderStage.output !== 'object' || Array.isArray(renderStage.output) ||
          typeof renderStage.output.renderJobId !== 'string' || typeof renderStage.output.renderProjectId !== 'string') {
        throw new Error('Missing workflow preview render IDs');
      }
      const renderJobId = renderStage.output.renderJobId;
      const renderProjectId = renderStage.output.renderProjectId;
      await prisma.$transaction([
        prisma.renderJob.update({ where: { id: renderJobId }, data: { status: 'COMPLETED', progress: 100, completedAt: new Date() } }),
        prisma.renderProject.update({ where: { id: renderProjectId }, data: { status: 'READY' } }),
        prisma.renderOutput.create({ data: {
          projectId: renderProjectId, type: 'MP4', relativePath: 'test/preview.mp4', mimeType: 'video/mp4',
        } }),
        prisma.renderQualityCheck.create({ data: { projectId: renderProjectId, passed: true, hasVideo: true, hasAudio: true } }),
      ]);
      const reviewPreview = await waitFor('WAITING_MANUAL', 'FINAL_REVIEW');
      expect(reviewPreview.message).toContain('Preview is ready');
      expect(reviewPreview.stages.some(stage => stage.name === 'FINAL_RENDER')).toBe(false);
      await expect(workflow.resume(randomUUID(), channel.id, project.id, started.id)).rejects.toThrow();
      await workflow.resume(owner.id, channel.id, project.id, started.id);
      const finalRendering = await waitFor('WAITING_RENDER', 'FINAL_RENDERING');
      const finalStage = finalRendering.stages.find(stage => stage.name === 'FINAL_RENDER');
      if (!finalStage?.output || typeof finalStage.output !== 'object' || Array.isArray(finalStage.output) ||
          typeof finalStage.output.renderJobId !== 'string' || typeof finalStage.output.renderProjectId !== 'string') {
        throw new Error('Missing final render IDs');
      }
      expect(finalStage.output.manifest).toEqual(renderStage.output.manifest);
      const finalJobId = finalStage.output.renderJobId;
      const finalProjectId = finalStage.output.renderProjectId;
      expect(await prisma.renderProject.findUniqueOrThrow({ where: { id: finalProjectId } }))
        .toMatchObject({ format: 'landscape', width: 1920, height: 1080 });
      expect(await prisma.queueDispatch.count({ where: { renderJobId: finalJobId } })).toBe(1);
      await prisma.$transaction([
        prisma.renderJob.update({ where: { id: finalJobId }, data: { status: 'COMPLETED', progress: 100, completedAt: new Date() } }),
        prisma.renderProject.update({ where: { id: finalProjectId }, data: { status: 'READY' } }),
        prisma.renderOutput.create({ data: {
          projectId: finalProjectId, type: 'MP4', relativePath: 'test/final.mp4', mimeType: 'video/mp4',
        } }),
        prisma.renderQualityCheck.create({ data: { projectId: finalProjectId, passed: true, hasVideo: true, hasAudio: true } }),
      ]);
      const finalReady = await waitFor('COMPLETED', 'EXPORT_READY');
      expect(finalReady.message).toContain('Publishing is not yet available');
    } finally {
      await workflow.onModuleDestroy();
      try {
        const pending = await prisma.mediaJob.findMany({
          where: { ownerId: owner.id, channelId: channel.id, status: 'QUEUE_PENDING', attempts: 0 },
        });
        for (const job of pending) await media.cancelJob(owner.id, channel.id, job.id);
      } finally {
        await media.onModuleDestroy();
        await renderService.onModuleDestroy();
        await testDispatcher.onModuleDestroy();
      }
    }
  }, 60_000);

  it('does not queue a final render after media approval is revoked', async () => {
    const owner = await prisma.user.create({ data: {
      email: `${randomUUID()}@example.invalid`, name: 'Owner', passwordHash: 'test',
    } });
    const channel = await prisma.channel.create({ data: { ownerId: owner.id, name: 'Channel' } });
    const script = await prisma.script.create({ data: {
      ownerId: owner.id, channelId: channel.id, title: 'Script', language: 'en',
      content: {}, status: 'APPROVED', modelName: 'test',
    } });
    await prisma.approval.create({ data: {
      ownerId: owner.id, entityType: 'SCRIPT', entityId: script.id, status: 'APPROVED', version: script.version,
    } });
    const scene = await prisma.scriptScene.create({ data: {
      ownerId: owner.id, channelId: channel.id, scriptId: script.id, sceneNumber: 1,
      sceneTitle: 'Scene', durationSeconds: 10, narration: 'Narration', visualDescription: 'Village',
    } });
    const project = await new VideoProjectsService(prisma).create(owner.id, channel.id, { title: 'Project', scriptId: script.id });
    const renderProject = await prisma.renderProject.create({ data: {
      ownerId: owner.id, channelId: channel.id, scriptId: script.id, title: 'Preview', status: 'READY',
      outputs: { create: { type: 'MP4', relativePath: 'test/preview.mp4', mimeType: 'video/mp4' } },
      qualityChecks: { create: { passed: true, hasVideo: true, hasAudio: true } },
    } });
    const job = await prisma.renderJob.create({ data: {
      projectId: renderProject.id, queueJobId: randomUUID(), correlationId: randomUUID(), status: 'COMPLETED',
    } });
    const run = await prisma.productionWorkflow.create({ data: {
      projectId: project.id, status: 'WAITING_MANUAL', currentStage: 'FINAL_REVIEW',
      stages: { create: {
        name: 'RENDER', status: 'COMPLETED',
        input: { scriptId: script.id, scriptVersion: script.version, scenes: [{ id: scene.id, revision: sceneRevision(scene) }] },
        output: { renderProjectId: renderProject.id, renderJobId: job.id, aspectRatio: '16:9',
          manifest: [{ sceneId: scene.id, revision: sceneRevision(scene),
            assets: [{ id: randomUUID(), kind: 'SCENE_IMAGE' }, { id: randomUUID(), kind: 'VOICE_AUDIO' }] }] },
      } },
    } });
    const workflow = Object.create(ProductionWorkflowService.prototype) as ProductionWorkflowService;
    Object.assign(workflow, { prisma, stopping: true });
    expect(await workflow.resume(owner.id, channel.id, project.id, run.id)).toMatchObject({
      status: 'WAITING_MANUAL', currentStage: 'INPUT_CHANGED', message: expect.stringContaining('preview asset is unavailable'),
    });
    expect(await prisma.productionWorkflowStage.count({ where: { workflowId: run.id, name: 'FINAL_RENDER' } })).toBe(0);
    expect(await prisma.renderProject.count({ where: { scriptId: script.id } })).toBe(1);
  });

  it('allows recovery when all scenes are removed during a preview render', async () => {
    const owner = await prisma.user.create({ data: {
      email: `${randomUUID()}@example.invalid`, name: 'Owner', passwordHash: 'test',
    } });
    const channel = await prisma.channel.create({ data: { ownerId: owner.id, name: 'Channel' } });
    const script = await prisma.script.create({ data: {
      ownerId: owner.id, channelId: channel.id, title: 'Script', language: 'en',
      content: {}, status: 'APPROVED', modelName: 'test',
    } });
    await prisma.approval.create({ data: {
      ownerId: owner.id, entityType: 'SCRIPT', entityId: script.id, status: 'APPROVED', version: script.version,
    } });
    const project = await new VideoProjectsService(prisma).create(owner.id, channel.id, { title: 'Project', scriptId: script.id });
    const renderProject = await prisma.renderProject.create({ data: {
      ownerId: owner.id, channelId: channel.id, scriptId: script.id, title: 'Preview',
    } });
    const job = await prisma.renderJob.create({ data: {
      projectId: renderProject.id, queueJobId: randomUUID(), correlationId: randomUUID(), status: 'RUNNING',
    } });
    const run = await prisma.productionWorkflow.create({ data: {
      projectId: project.id, status: 'WAITING_RENDER', currentStage: 'PREVIEW_RENDER',
      stages: { create: {
        name: 'RENDER', status: 'COMPLETED', input: {},
        output: { renderProjectId: renderProject.id, renderJobId: job.id },
      } },
    } });
    const workflow = Object.create(ProductionWorkflowService.prototype) as ProductionWorkflowService;
    Object.assign(workflow, { prisma });
    const check = () => prisma.$transaction(transaction =>
      workflow['prepareNext'](transaction, run.id, owner.id, channel.id, project.id, true));

    expect(await check()).toMatchObject({
      status: 'WAITING_RENDER', message: expect.stringContaining('scenes changed'),
    });
    await prisma.renderJob.update({ where: { id: job.id }, data: { status: 'FAILED' } });
    expect(await check()).toMatchObject({
      status: 'WAITING_MANUAL', currentStage: 'INPUT_CHANGED', message: expect.stringContaining('scenes changed'),
    });
    expect(await workflow.cancel(owner.id, channel.id, project.id, run.id)).toMatchObject({ status: 'CANCELLED' });
  });

  it('cancels unstarted work and fences recovery of a previously running stage', async () => {
    const owner = await prisma.user.create({ data: {
      email: `${randomUUID()}@example.invalid`, name: 'Owner', passwordHash: 'test',
    } });
    const channel = await prisma.channel.create({ data: { ownerId: owner.id, name: 'Channel' } });
    const project = await new VideoProjectsService(prisma).create(owner.id, channel.id, { title: 'Manual project' });
    const provider = new OllamaTextProvider({} as GpuSchedulerService);
    const workflow = new ProductionWorkflowService(
      prisma, new AiService(prisma, provider, new ModelRegistryService(prisma, provider)),
      new CreativeService(prisma), Object.create(MediaService.prototype) as MediaService,
      Object.create(RenderService.prototype) as RenderService,
    );
    workflow['stopping'] = true;
    try {
      const initial = await workflow.start(owner.id, channel.id, project.id, 'MANUAL');
      expect(initial).toMatchObject({ status: 'WAITING_MANUAL', currentStage: 'SCRIPT' });
      await workflow.resume(owner.id, channel.id, project.id, initial.id);
      await workflow.cancel(owner.id, channel.id, project.id, initial.id);
      const cancelled = await workflow.latest(owner.id, channel.id, project.id);
      expect(cancelled).toMatchObject({ status: 'CANCELLED', stages: [{ status: 'CANCELLED', attempts: 0 }] });

      const running = await workflow.start(owner.id, channel.id, project.id, 'MANUAL');
      await workflow.resume(owner.id, channel.id, project.id, running.id);
      const stage = await prisma.productionWorkflowStage.findFirstOrThrow({ where: { workflowId: running.id } });
      await prisma.productionWorkflowStage.update({
        where: { id: stage.id }, data: { status: 'RUNNING', attempts: 1, startedAt: new Date() },
      });
      await expect(workflow.cancel(owner.id, channel.id, project.id, running.id)).rejects.toThrow('stage is running');
      await expect(workflow.recover(owner.id, channel.id, project.id, running.id, false)).rejects.toThrow('Confirm');
      const redis = workflow['connection'];
      if (redis.status !== 'ready') await new Promise<void>((resolve) => redis.once('ready', () => resolve()));
      await expect(workflow.recover(randomUUID(), channel.id, project.id, running.id, true)).rejects.toThrow('No running');
      const queued = await workflow['queue'].add('stage', { stageId: stage.id }, { jobId: stage.id });
      await expect(workflow.recover(owner.id, channel.id, project.id, running.id, true)).rejects.toThrow('queue entry is');
      await queued.remove();
      await workflow.recover(owner.id, channel.id, project.id, running.id, true);
      await expect(prisma.$transaction(transaction => completeWorkflowStage(
        transaction, { stageId: stage.id, workflowId: running.id, attempt: 1 }, 'SCRIPT',
        { scriptId: randomUUID() }, { status: 'WAITING_APPROVAL', stage: 'SCRIPT_REVIEW', message: 'Review' },
      ))).rejects.toThrow('Workflow changed');
      expect(await prisma.productionWorkflow.findUniqueOrThrow({ where: { id: running.id } })).toMatchObject({ status: 'FAILED' });
      expect(await prisma.auditLog.findFirst({ where: {
        userId: owner.id, entityId: running.id, action: 'WORKFLOW_STAGE_RECOVERED_AFTER_STOP',
      } })).not.toBeNull();
    } finally {
      await workflow.onModuleDestroy();
    }
  }, 20_000);

  it('starts and stops the application with the outbox enabled', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    const app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    try {
      await app.init();
      await request(app.getHttpServer()).get('/api/v1/media/providers/gpu').expect(401);
      const owner = await prisma.user.create({ data: {
        email: `${randomUUID()}@example.invalid`, name: 'Test', passwordHash: 'test',
      } });
      const token = randomUUID();
      const csrf = randomUUID();
      await prisma.session.create({ data: {
        userId: owner.id,
        tokenHash: createHash('sha256').update(token).digest('hex'),
        csrfHash: createHash('sha256').update(csrf).digest('hex'),
        expiresAt: new Date(Date.now() + 60_000),
      } });
      const response = await request(app.getHttpServer()).get('/api/v1/media/providers/gpu')
        .set('Cookie', `ai_creator_session=${token}`).expect(200);
      expect(response.body).toMatchObject({ state: 'idle' });
      expect(response.body).not.toHaveProperty('ownerToken');
      await request(app.getHttpServer()).post('/api/v1/media/providers/gpu/recover').expect(401);
      await request(app.getHttpServer()).post('/api/v1/media/providers/gpu/recover')
        .set('Cookie', `ai_creator_session=${token}`).expect(401);
      await request(app.getHttpServer()).post('/api/v1/media/providers/gpu/recover')
        .set('Cookie', `ai_creator_session=${token}`).set('X-CSRF-Token', csrf).expect(409);
      await request(app.getHttpServer()).get('/api/v1/media/providers/health')
        .set('Cookie', `ai_creator_session=${token}`).expect(200)
        .expect(({ body }) => {
          expect(body.image).toHaveProperty('status');
          expect(body.imageConfiguration).toEqual(expect.objectContaining({
            state: expect.stringMatching(/^(checks_passed|blocked|unknown)$/),
            detail: expect.any(String),
          }));
          expect(body.voice).toHaveProperty('status');
          expect(body.storage).toMatchObject({ status: 'healthy', capacityStatus: 'available' });
        });
      const channel = await prisma.channel.create({ data: { ownerId: owner.id, name: 'Test' } });
      const videoProjectsUrl = `/api/v1/channels/${channel.id}/video-projects`;
      await request(app.getHttpServer()).post(`/api/v1/channels/${channel.id}/scripts/generate`)
        .set('Cookie', `ai_creator_session=${token}`).set('X-CSRF-Token', csrf)
        .send({ topic: 'Story', projectId: 'not-a-uuid' }).expect(400);
      await request(app.getHttpServer()).get(videoProjectsUrl).expect(401);
      await request(app.getHttpServer()).post(videoProjectsUrl).send({ title: 'Test' }).expect(401);
      await request(app.getHttpServer()).post(videoProjectsUrl)
        .set('Cookie', `ai_creator_session=${token}`).send({ title: 'Test' }).expect(401);
      await request(app.getHttpServer()).post(videoProjectsUrl)
        .set('Cookie', `ai_creator_session=${token}`).set('X-CSRF-Token', csrf)
        .send({ title: 'Test', scriptId: 'not-a-uuid' }).expect(400);
      const createdProject = await request(app.getHttpServer()).post(videoProjectsUrl)
        .set('Cookie', `ai_creator_session=${token}`).set('X-CSRF-Token', csrf).send({ title: 'Test' }).expect(201);
      const projectUrl = `${videoProjectsUrl}/${createdProject.body.id}`;
      await request(app.getHttpServer()).patch(projectUrl).send({ title: 'Updated' }).expect(401);
      await request(app.getHttpServer()).patch(projectUrl)
        .set('Cookie', `ai_creator_session=${token}`).send({ title: 'Updated' }).expect(401);
      await request(app.getHttpServer()).patch(projectUrl)
        .set('Cookie', `ai_creator_session=${token}`).set('X-CSRF-Token', csrf).send({ title: null }).expect(400);
      await request(app.getHttpServer()).patch(projectUrl)
        .set('Cookie', `ai_creator_session=${token}`).set('X-CSRF-Token', csrf)
        .send({ title: '  Updated  ', ideaId: null }).expect(200)
        .expect(({ body }) => expect(body.title).toBe('Updated'));
      await request(app.getHttpServer()).get(`${videoProjectsUrl}/${createdProject.body.id}`)
        .set('Cookie', `ai_creator_session=${token}`).expect(200)
        .expect(({ body }) => expect(body.stage).toBe('SCRIPT'));
      const resolveModel = jest.spyOn(app.get(ModelRegistryService), 'resolve').mockResolvedValue('test');
      const generateText = jest.spyOn(app.get(OllamaTextProvider), 'generate').mockResolvedValue({
        text: JSON.stringify({
          title: 'Generated story', language: 'en', summary: 'A sufficiently long summary for the story.',
          scenes: [{ sceneNumber: 1, sceneTitle: 'Opening', durationSeconds: 10,
            narration: 'A person arrives in a small village.', visualDescription: 'A quiet village at sunrise.' }],
        }),
        model: 'test', promptTokens: 1, completionTokens: 1, durationMs: 1,
      });
      try {
        const generated = await request(app.getHttpServer()).post(`/api/v1/channels/${channel.id}/scripts/generate`)
          .set('Cookie', `ai_creator_session=${token}`).set('X-CSRF-Token', csrf)
          .send({ topic: 'Story', projectId: createdProject.body.id }).expect(201);
        await request(app.getHttpServer()).get(`${videoProjectsUrl}/${createdProject.body.id}`)
          .set('Cookie', `ai_creator_session=${token}`).expect(200)
          .expect(({ body }) => {
            expect(body.script.id).toBe(generated.body.id);
            expect(body.stage).toBe('SCRIPT_REVIEW');
          });
        const scene = await prisma.scriptScene.create({ data: {
          ownerId: owner.id, channelId: channel.id, scriptId: generated.body.id,
          sceneNumber: 1, sceneTitle: 'Opening', durationSeconds: 10,
          narration: 'Narration', visualDescription: 'Village',
        } });
        const sceneUrl = `/api/v1/channels/${channel.id}/scripts/${generated.body.id}/scenes/${scene.id}`;
        await request(app.getHttpServer()).patch(sceneUrl)
          .set('Cookie', `ai_creator_session=${token}`).set('X-CSRF-Token', csrf)
          .send({ narration: 'Changed', expectedScriptVersion: null }).expect(400);
        await request(app.getHttpServer()).patch(sceneUrl)
          .set('Cookie', `ai_creator_session=${token}`).set('X-CSRF-Token', csrf)
          .send({ narration: 'Changed', expectedScriptVersion: 999 }).expect(409);
        await request(app.getHttpServer()).patch(sceneUrl)
          .set('Cookie', `ai_creator_session=${token}`).set('X-CSRF-Token', csrf)
          .send({ narration: 'Changed', expectedScriptVersion: generated.body.version }).expect(200);
      } finally {
        resolveModel.mockRestore();
        generateText.mockRestore();
      }
      const workflowsUrl = `${videoProjectsUrl}/${createdProject.body.id}/workflows`;
      await request(app.getHttpServer()).post(workflowsUrl).send({ mode: 'MANUAL' }).expect(401);
      await request(app.getHttpServer()).post(workflowsUrl)
        .set('Cookie', `ai_creator_session=${token}`).send({ mode: 'MANUAL' }).expect(401);
      await request(app.getHttpServer()).post(workflowsUrl)
        .set('Cookie', `ai_creator_session=${token}`).set('X-CSRF-Token', csrf)
        .send({ mode: 'INVALID' }).expect(400);
      const startedWorkflow = await request(app.getHttpServer()).post(workflowsUrl)
        .set('Cookie', `ai_creator_session=${token}`).set('X-CSRF-Token', csrf)
        .send({ mode: 'MANUAL' }).expect(201);
      expect(startedWorkflow.body.status).toBe('WAITING_APPROVAL');
      await request(app.getHttpServer()).post(`${workflowsUrl}/${startedWorkflow.body.id}/continue`)
        .set('Cookie', `ai_creator_session=${token}`).set('X-CSRF-Token', csrf).send({}).expect(409);
      await request(app.getHttpServer()).post(`${workflowsUrl}/${startedWorkflow.body.id}/cancel`)
        .set('Cookie', `ai_creator_session=${token}`).set('X-CSRF-Token', csrf).send({}).expect(201);
      const asset = await prisma.mediaAsset.create({ data: {
        ownerId: owner.id, channelId: channel.id, kind: 'VOICE_AUDIO', providerName: 'test',
      } });
      const mediaJob = await prisma.mediaJob.create({ data: {
        ownerId: owner.id, channelId: channel.id, queueName: 'voice-generation',
        queueJobId: randomUUID(), correlationId: randomUUID(), jobType: 'scene-voice', payload: { assetId: asset.id },
      } });
      const mediaUrl = `/api/v1/channels/${channel.id}/media/jobs/${mediaJob.id}/cancel`;
      await request(app.getHttpServer()).post(mediaUrl).expect(401);
      await request(app.getHttpServer()).post(mediaUrl)
        .set('Cookie', `ai_creator_session=${token}`).expect(401);
      await request(app.getHttpServer()).post(mediaUrl)
        .set('Cookie', `ai_creator_session=${token}`).set('X-CSRF-Token', csrf).expect(201)
        .expect(({ body }) => expect(body.status).toBe('CANCELLED'));

      const stoppedAsset = await prisma.mediaAsset.create({ data: {
        ownerId: owner.id, channelId: channel.id, kind: 'VOICE_AUDIO', providerName: 'test', status: 'PROCESSING',
      } });
      const stoppedMediaJob = await prisma.mediaJob.create({ data: {
        ownerId: owner.id, channelId: channel.id, queueName: 'voice-generation', status: 'RUNNING', attempts: 1,
        queueJobId: randomUUID(), correlationId: randomUUID(), jobType: 'scene-voice', payload: { assetId: stoppedAsset.id },
      } });
      const recoverMediaUrl = `/api/v1/channels/${channel.id}/media/jobs/${stoppedMediaJob.id}/recover-stopped`;
      await request(app.getHttpServer()).post(recoverMediaUrl).send({ confirmedStopped: true }).expect(401);
      await request(app.getHttpServer()).post(recoverMediaUrl)
        .set('Cookie', `ai_creator_session=${token}`).set('X-CSRF-Token', csrf).send({}).expect(400);
      await expect(app.get(MediaService).recoverStoppedJob(randomUUID(), channel.id, stoppedMediaJob.id, true))
        .rejects.toThrow('Media job not found');
      const queue = app.get(QueueDispatchService)['queues'].get('voice-generation');
      if (!queue) throw new Error('Test queue is missing');
      await queue.pause();
      try {
        const queued = await queue.add('test-recovery', {}, { jobId: stoppedMediaJob.queueJobId });
        await request(app.getHttpServer()).post(recoverMediaUrl)
          .set('Cookie', `ai_creator_session=${token}`).set('X-CSRF-Token', csrf)
          .send({ confirmedStopped: true }).expect(409);
        expect((await prisma.mediaJob.findUniqueOrThrow({ where: { id: stoppedMediaJob.id } })).status).toBe('RUNNING');
        await queued.remove();
      } finally {
        await queue.resume();
      }
      await request(app.getHttpServer()).post(recoverMediaUrl)
        .set('Cookie', `ai_creator_session=${token}`).set('X-CSRF-Token', csrf)
        .send({ confirmedStopped: true }).expect(201);
      expect((await prisma.mediaJob.findUniqueOrThrow({ where: { id: stoppedMediaJob.id } })).status).toBe('FAILED');
      expect((await prisma.mediaAsset.findUniqueOrThrow({ where: { id: stoppedAsset.id } })).status).toBe('FAILED');
      const approvedAsset = await prisma.mediaAsset.create({ data: {
        ownerId: owner.id, channelId: channel.id, kind: 'VOICE_AUDIO', providerName: 'test',
        status: 'READY', metadata: { review: { status: 'APPROVED' } },
      } });
      const approvedJob = await prisma.mediaJob.create({ data: {
        ownerId: owner.id, channelId: channel.id, queueName: 'voice-generation', status: 'RUNNING', attempts: 1,
        queueJobId: randomUUID(), correlationId: randomUUID(), jobType: 'scene-voice', payload: { assetId: approvedAsset.id },
      } });
      await request(app.getHttpServer())
        .post(`/api/v1/channels/${channel.id}/media/jobs/${approvedJob.id}/recover-stopped`)
        .set('Cookie', `ai_creator_session=${token}`).set('X-CSRF-Token', csrf)
        .send({ confirmedStopped: true }).expect(201);
      expect(await prisma.mediaAsset.findUniqueOrThrow({ where: { id: approvedAsset.id } })).toMatchObject({
        status: 'READY', metadata: { review: { status: 'APPROVED' } },
      });

      const script = await prisma.script.create({ data: {
        ownerId: owner.id, channelId: channel.id, title: 'Test', language: 'hi',
        content: {}, status: 'APPROVED', modelName: 'test',
      } });
      const project = await prisma.renderProject.create({ data: {
        ownerId: owner.id, channelId: channel.id, scriptId: script.id, title: 'Test', status: 'QUEUE_PENDING',
      } });
      const renderJob = await prisma.renderJob.create({ data: {
        projectId: project.id, queueJobId: randomUUID(), correlationId: randomUUID(),
      } });
      const renderUrl = `/api/v1/channels/${channel.id}/render-projects/${project.id}/jobs/${renderJob.id}/cancel`;
      await request(app.getHttpServer()).post(renderUrl)
        .set('Cookie', `ai_creator_session=${token}`).set('X-CSRF-Token', csrf).expect(201)
        .expect(({ body }) => expect(body.status).toBe('CANCELLED'));

      const stoppedProject = await prisma.renderProject.create({ data: {
        ownerId: owner.id, channelId: channel.id, scriptId: script.id, title: 'Stopped', status: 'RENDERING',
      } });
      const stoppedRenderJob = await prisma.renderJob.create({ data: {
        projectId: stoppedProject.id, queueJobId: randomUUID(), correlationId: randomUUID(),
        status: 'RUNNING', attempts: 1,
      } });
      const recoverRenderUrl = `/api/v1/channels/${channel.id}/render-projects/${stoppedProject.id}/jobs/${stoppedRenderJob.id}/recover-stopped`;
      await request(app.getHttpServer()).post(recoverRenderUrl)
        .set('Cookie', `ai_creator_session=${token}`).set('X-CSRF-Token', csrf).send({}).expect(409);
      await expect(app.get(RenderService).recoverStoppedJob(randomUUID(), channel.id, stoppedProject.id, stoppedRenderJob.id, true))
        .rejects.toThrow('Render job not found');
      await request(app.getHttpServer()).post(recoverRenderUrl)
        .set('Cookie', `ai_creator_session=${token}`).set('X-CSRF-Token', csrf)
        .send({ confirmedStopped: true }).expect(201);
      expect((await prisma.renderProject.findUniqueOrThrow({ where: { id: stoppedProject.id } })).status).toBe('FAILED');

      const previousComfyUrl = process.env.COMFYUI_BASE_URL;
      const previousComfyEnabled = process.env.COMFYUI_ENABLED;
      process.env.COMFYUI_BASE_URL = 'http://comfyui.test:8188';
      process.env.COMFYUI_ENABLED = 'true';
      const scheduler = app.get(GpuSchedulerService);
      const fetch = jest.spyOn(global, 'fetch');
      try {
        await expect(scheduler['acquire']('old-owner', 'comfyui', 'http://comfyui.test:8188')).resolves.toBe(true);
        await scheduler['updateReservation']('old-owner', {
          providerJobId: 'test-prompt', heartbeatAt: new Date(Date.now() - 120_000),
        });
        fetch.mockResolvedValueOnce(new Response(JSON.stringify({
          'test-prompt': { status: { status_str: 'success', completed: true } },
        })));
        fetch.mockResolvedValueOnce(new Response(JSON.stringify({ queue_running: [], queue_pending: [] })));
        await request(app.getHttpServer()).post('/api/v1/media/providers/gpu/recover')
          .set('Cookie', `ai_creator_session=${token}`).set('X-CSRF-Token', csrf).expect(201)
          .expect(({ body }) => expect(body).toEqual({ state: 'released', providerJobId: 'test-prompt' }));
        expect(await prisma.gpuReservation.findUnique({ where: { resource: 'ai-creator:gpu:inference' } })).toBeNull();

        await expect(scheduler['acquire']('old-ollama-owner', 'ollama')).resolves.toBe(true);
        await scheduler['updateReservation']('old-ollama-owner', {
          heartbeatAt: new Date(Date.now() - 600_000),
        });
        const stoppedUrl = '/api/v1/media/providers/gpu/recover-stopped';
        await request(app.getHttpServer()).post(stoppedUrl).send({ confirmation: STOPPED_GPU_CONFIRMATION }).expect(401);
        await request(app.getHttpServer()).post(stoppedUrl)
          .set('Cookie', `ai_creator_session=${token}`).expect(401);
        await request(app.getHttpServer()).post(stoppedUrl)
          .set('Cookie', `ai_creator_session=${token}`).set('X-CSRF-Token', csrf).send({}).expect(400);
        fetch.mockResolvedValueOnce(new Response(JSON.stringify({ queue_running: [[1, 'other']], queue_pending: [] })));
        await request(app.getHttpServer()).post(stoppedUrl)
          .set('Cookie', `ai_creator_session=${token}`).set('X-CSRF-Token', csrf)
          .send({ confirmation: STOPPED_GPU_CONFIRMATION }).expect(409);
        expect(await prisma.gpuReservation.findUnique({ where: { resource: 'ai-creator:gpu:inference' } })).not.toBeNull();
        await expect(scheduler.recoverStopped(randomUUID(), STOPPED_GPU_CONFIRMATION, async () => undefined))
          .rejects.toThrow();
        expect(await prisma.gpuReservation.findUnique({ where: { resource: 'ai-creator:gpu:inference' } })).not.toBeNull();
        fetch.mockResolvedValueOnce(new Response(JSON.stringify({ queue_running: [], queue_pending: [] })));
        fetch.mockResolvedValueOnce(new Response(JSON.stringify({ models: [] })));
        await request(app.getHttpServer()).post(stoppedUrl)
          .set('Cookie', `ai_creator_session=${token}`).set('X-CSRF-Token', csrf)
          .send({ confirmation: STOPPED_GPU_CONFIRMATION }).expect(201);
        expect(await prisma.gpuReservation.findUnique({ where: { resource: 'ai-creator:gpu:inference' } })).toBeNull();
        expect(await prisma.auditLog.findFirst({ where: {
          userId: owner.id, action: 'GPU_RESERVATION_RECOVERED_AFTER_STOP',
        } })).not.toBeNull();
      } finally {
        fetch.mockRestore();
        if (previousComfyUrl === undefined) delete process.env.COMFYUI_BASE_URL;
        else process.env.COMFYUI_BASE_URL = previousComfyUrl;
        if (previousComfyEnabled === undefined) delete process.env.COMFYUI_ENABLED;
        else process.env.COMFYUI_ENABLED = previousComfyEnabled;
      }
    } finally {
      await app.close();
    }
  }, 30_000);

  it('rolls back failed creation, recovers delayed dispatch and deduplicates replay', async () => {
    const ownerId = randomUUID();
    const channelId = randomUUID();
    const rollbackQueueJobId = randomUUID();
    await prisma.user.create({ data: {
      id: ownerId, email: `${ownerId}@example.invalid`, name: 'Test', passwordHash: 'test',
    } });
    await prisma.channel.create({ data: { id: channelId, ownerId, name: 'Test' } });
    const jobData = {
      ownerId, channelId, queueName: 'voice-generation', queueJobId: rollbackQueueJobId,
      correlationId: randomUUID(), jobType: 'scene-voice',
    };
    await expect(prisma.$transaction(async (transaction) => {
      await transaction.mediaJob.create({ data: jobData });
      await transaction.queueDispatch.create({
        data: { queueName: 'voice-generation', queueJobId: rollbackQueueJobId, jobName: 'scene-voice', payload: {}, maxAttempts: 3 },
      });
    })).rejects.toThrow();
    expect(await prisma.mediaJob.count({ where: { queueJobId: rollbackQueueJobId } })).toBe(0);

    const media = Object.create(MediaService.prototype) as MediaService;
    Object.assign(media, { prisma, dispatcher: { wake: jest.fn() } });
    const result = await media['dispatchMediaJob']({
      ownerId, channelId, scriptId: randomUUID(), sceneId: randomUUID(),
      queueName: 'voice-generation', jobType: 'scene-voice', inputKey: 'same-input',
      assetData: { ownerId, channelId, kind: 'VOICE_AUDIO', providerName: 'espeak-ng' },
      payload: (assetId) => ({
        assetId, text: 'नमस्ते', language: 'hi-IN', providerName: 'espeak-ng', voiceModelPath: undefined,
      }),
      backoff: 10000,
    });
    const queueJobId = result.queueJobId;
    expect((await prisma.queueDispatch.findUniqueOrThrow({ where: { queueJobId } })).payload).toMatchObject({
      text: 'नमस्ते', language: 'hi-IN',
    });

    dispatcher = await connectDispatcher();
    dispatcher['connection'].disconnect();
    await dispatcher['dispatchPending']();
    expect((await prisma.queueDispatch.findUniqueOrThrow({ where: { queueJobId } })).lastError).toContain('Redis');
    expect((await prisma.mediaJob.findUniqueOrThrow({ where: { queueJobId } })).status).toBe('QUEUE_PENDING');
    await dispatcher.onModuleDestroy();

    await prisma.queueDispatch.update({ where: { queueJobId }, data: { nextAttemptAt: new Date(0) } });
    dispatcher = await connectDispatcher();
    await dispatcher['dispatchPending']();
    const queue = dispatcher['queues'].get('voice-generation');
    expect(queue).toBeDefined();
    const job = await queue!.getJob(queueJobId);
    expect(job?.data).toMatchObject({ text: 'नमस्ते', language: 'hi-IN' });
    expect((await prisma.queueDispatch.findUniqueOrThrow({ where: { queueJobId } })).dispatchedAt).not.toBeNull();

    await prisma.queueDispatch.update({ where: { queueJobId }, data: { dispatchedAt: null, nextAttemptAt: new Date(0) } });
    await dispatcher['dispatchPending']();
    expect((await queue!.getJobCounts('wait')).wait).toBe(1);
    expect((await prisma.queueDispatch.findUniqueOrThrow({ where: { queueJobId } })).dispatchedAt).not.toBeNull();

    await (await queue!.getJob(queueJobId))!.remove();
    await prisma.queueDispatch.update({ where: { queueJobId }, data: { nextAttemptAt: new Date(0) } });
    await dispatcher['reconcileDispatched']();
    expect(await queue!.getJob(queueJobId)).toBeDefined();
    expect((await prisma.mediaJob.findUniqueOrThrow({ where: { queueJobId } })).attempts).toBe(0);

    await (await queue!.getJob(queueJobId))!.remove();
    await prisma.mediaJob.update({ where: { queueJobId }, data: { attempts: 1 } });
    await prisma.queueDispatch.update({ where: { queueJobId }, data: { nextAttemptAt: new Date(0) } });
    await dispatcher['reconcileDispatched']();
    expect(await queue!.getJob(queueJobId)).toBeUndefined();
    expect((await prisma.mediaJob.findUniqueOrThrow({ where: { queueJobId } })).errorMessage)
      .toContain('Queue entry is missing');

    await prisma.mediaJob.update({ where: { queueJobId }, data: { status: 'RUNNING' } });
    await expect(media['markJobFailed']({
      id: queueJobId, data: { assetId: randomUUID() }, attemptsMade: 0, opts: { attempts: 3 },
    } as never, 1, new Error('test failure'))).rejects.toThrow();
    expect((await prisma.mediaJob.findUniqueOrThrow({ where: { queueJobId } })).status).toBe('RUNNING');
  }, 30_000);

  it('creates and dispatches a render through the transactional outbox', async () => {
    await dispatcher?.onModuleDestroy();
    dispatcher = await connectDispatcher();
    const owner = await prisma.user.create({ data: {
      email: `${randomUUID()}@example.invalid`, name: 'Test', passwordHash: 'test',
    } });
    const channel = await prisma.channel.create({ data: { ownerId: owner.id, name: 'Test' } });
    const script = await prisma.script.create({ data: {
      ownerId: owner.id, channelId: channel.id, title: 'Test', language: 'hi',
      content: {}, status: 'APPROVED', modelName: 'test',
    } });
    await prisma.approval.create({ data: {
      ownerId: owner.id, entityType: 'SCRIPT', entityId: script.id, status: 'APPROVED', version: script.version,
    } });
    const project = await prisma.renderProject.create({ data: {
      ownerId: owner.id, channelId: channel.id, scriptId: script.id, title: 'Test',
    } });
    const render = Object.create(RenderService.prototype) as RenderService;
    Object.assign(render, { prisma, dispatcher: { wake: jest.fn() } });
    const job = await render.enqueueRender(owner.id, channel.id, project.id);
    await expect(render.enqueueRender(owner.id, channel.id, project.id)).rejects.toThrow('already queued');
    expect(await prisma.queueDispatch.findUniqueOrThrow({ where: { queueJobId: job.queueJobId } }))
      .toMatchObject({ renderJobId: job.id, queueName: 'video-render' });
    await dispatcher['dispatchPending']();
    const queued = await dispatcher['queues'].get('video-render')!.getJob(job.queueJobId);
    expect(queued?.data).toEqual({
      ownerId: owner.id, channelId: channel.id, projectId: project.id, scriptVersion: script.version,
    });
    await queued!.remove();
    await prisma.queueDispatch.update({ where: { queueJobId: job.queueJobId }, data: { nextAttemptAt: new Date(0) } });
    await dispatcher['reconcileDispatched']();
    const recovered = await dispatcher['queues'].get('video-render')!.getJob(job.queueJobId);
    expect(recovered).toBeDefined();
    expect((await prisma.renderJob.findUniqueOrThrow({ where: { queueJobId: job.queueJobId } })).attempts).toBe(0);
    await recovered!.remove();
    await prisma.renderJob.update({ where: { queueJobId: job.queueJobId }, data: { attempts: 1 } });
    await prisma.queueDispatch.update({ where: { queueJobId: job.queueJobId }, data: { nextAttemptAt: new Date(0) } });
    await dispatcher['reconcileDispatched']();
    expect(await dispatcher['queues'].get('video-render')!.getJob(job.queueJobId)).toBeUndefined();
    expect((await prisma.renderJob.findUniqueOrThrow({ where: { queueJobId: job.queueJobId } })).errorMessage).toContain('Queue entry is missing');
  });

  it('cancels only never-started media while preserving previously approved assets', async () => {
    await dispatcher?.onModuleDestroy();
    dispatcher = await connectDispatcher();
    const ownerId = randomUUID();
    const channelId = randomUUID();
    const scriptId = randomUUID();
    const sceneId = randomUUID();
    await prisma.user.create({ data: {
      id: ownerId, email: `${ownerId}@example.invalid`, name: 'Test', passwordHash: 'test',
    } });
    await prisma.channel.create({ data: { id: channelId, ownerId, name: 'Test' } });
    const media = Object.create(MediaService.prototype) as MediaService;
    Object.assign(media, { prisma, dispatcher: { wake: jest.fn() } });
    const approved = await prisma.mediaAsset.create({ data: {
      ownerId, channelId, scriptId, sceneId, kind: 'VOICE_AUDIO', providerName: 'test',
      status: 'READY', metadata: { review: { status: 'APPROVED' } },
    } });
    const createJob = () => media['dispatchMediaJob']({
      ownerId, channelId, scriptId, sceneId,
      queueName: 'voice-generation', jobType: 'scene-voice', inputKey: randomUUID(),
      assetData: { ownerId, channelId, scriptId, sceneId, kind: 'VOICE_AUDIO', providerName: 'espeak-ng' },
      payload: (assetId) => ({ assetId, text: 'test', language: 'hi-IN', providerName: 'espeak-ng' }),
      backoff: 10000,
    });
    const job = await createJob();
    await expect(media.cancelJob(randomUUID(), channelId, job.id)).rejects.toThrow('Media job not found');
    await expect(Promise.all([
      media.cancelJob(ownerId, channelId, job.id),
      media.cancelJob(ownerId, channelId, job.id),
    ])).resolves.toEqual([
      { id: job.id, status: 'CANCELLED' }, { id: job.id, status: 'CANCELLED' },
    ]);
    const payload = job.payload as { assetId: string };
    expect(await prisma.mediaAsset.findUniqueOrThrow({ where: { id: payload.assetId } }))
      .toMatchObject({ status: 'CANCELLED' });
    expect(await prisma.mediaAsset.findUniqueOrThrow({ where: { id: approved.id } }))
      .toMatchObject({ status: 'READY', metadata: { review: { status: 'APPROVED' } } });
    await dispatcher['dispatchPending']();
    expect(await dispatcher['queues'].get('voice-generation')!.getJob(job.queueJobId)).toBeUndefined();
    const process = jest.fn();
    await expect(media['runMediaJob']({
      id: job.queueJobId, data: { assetId: payload.assetId, text: 'test', language: 'hi-IN' },
      attemptsMade: 0, opts: { attempts: 3 },
    } as never, process)).rejects.toThrow('Media job is not queued');
    expect(process).not.toHaveBeenCalled();

    const raceJob = await createJob();
    const race = await Promise.allSettled([
      media.cancelJob(ownerId, channelId, raceJob.id),
      prisma.mediaJob.updateMany({
        where: { id: raceJob.id, status: 'QUEUE_PENDING' },
        data: { status: 'RUNNING', attempts: { increment: 1 } },
      }),
    ]);
    expect(race[1].status).toBe('fulfilled');
    const state = await prisma.mediaJob.findUniqueOrThrow({ where: { id: raceJob.id } });
    const raceAssetId = (raceJob.payload as { assetId: string }).assetId;
    const asset = await prisma.mediaAsset.findUniqueOrThrow({ where: { id: raceAssetId } });
    if (state.status === 'CANCELLED') {
      expect(race[0].status).toBe('fulfilled');
      expect(asset.status).toBe('CANCELLED');
    } else {
      expect(state.status).toBe('RUNNING');
      expect(race[0].status).toBe('rejected');
      expect(asset.status).toBe('PENDING');
      await expect(media.cancelJob(ownerId, channelId, raceJob.id)).rejects.toThrow('have not started');
    }

    const inconsistent = await prisma.mediaJob.create({ data: {
      ownerId, channelId, scriptId, sceneId, queueName: 'voice-generation',
      queueJobId: randomUUID(), correlationId: randomUUID(), jobType: 'scene-voice',
      payload: { assetId: approved.id },
    } });
    await expect(media.cancelJob(ownerId, channelId, inconsistent.id)).rejects.toThrow('Job asset changed');
    expect((await prisma.mediaJob.findUniqueOrThrow({ where: { id: inconsistent.id } })).status).toBe('QUEUE_PENDING');
    await prisma.mediaJob.update({ where: { id: inconsistent.id }, data: { attempts: 1 } });
    await expect(media.cancelJob(ownerId, channelId, inconsistent.id)).rejects.toThrow('have not started');
  }, 30_000);

  it('persists running image cancellation and never retries an unconfirmed outcome', async () => {
    const owner = await prisma.user.create({ data: {
      email: `${randomUUID()}@example.invalid`, name: 'Test', passwordHash: 'test',
    } });
    const channel = await prisma.channel.create({ data: { ownerId: owner.id, name: 'Test' } });
    const media = Object.create(MediaService.prototype) as MediaService;
    Object.assign(media, { prisma });
    const createRunning = async () => {
      const asset = await prisma.mediaAsset.create({ data: {
        ownerId: owner.id, channelId: channel.id, kind: 'SCENE_IMAGE',
        providerName: 'comfyui', status: 'PROCESSING',
      } });
      const job = await prisma.mediaJob.create({ data: {
        ownerId: owner.id, channelId: channel.id, queueName: 'image-generation',
        queueJobId: randomUUID(), correlationId: randomUUID(), jobType: 'scene-image',
        status: 'RUNNING', attempts: 1, payload: { assetId: asset.id },
      } });
      return { job, asset };
    };
    const { job, asset } = await createRunning();
    await expect(media.cancelJob(randomUUID(), channel.id, job.id)).rejects.toThrow('not found');
    await expect(Promise.all([
      media.cancelJob(owner.id, channel.id, job.id),
      media.cancelJob(owner.id, channel.id, job.id),
    ])).resolves.toEqual([
      { id: job.id, status: 'RUNNING', cancellationRequested: true },
      { id: job.id, status: 'RUNNING', cancellationRequested: true },
    ]);
    expect(await media['cancellationRequested'](job.queueJobId, 1)).toBe(true);
    await media['markJobCancelled'](job.queueJobId, 1, asset.id);
    expect((await prisma.mediaJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe('CANCELLED');
    expect((await prisma.mediaAsset.findUniqueOrThrow({ where: { id: asset.id } })).status).toBe('CANCELLED');
    await expect(media['completeAsset'](job.queueJobId, 1, asset.id, { status: 'READY' }))
      .rejects.toThrow('no longer active');

    const uncertain = await createRunning();
    await media.cancelJob(owner.id, channel.id, uncertain.job.id);
    await expect(media['markJobFailed']({
      id: uncertain.job.queueJobId, data: { assetId: uncertain.asset.id },
      attemptsMade: 0, opts: { attempts: 3 },
    } as never, 1, new Error('connection lost'))).resolves.toBe(true);
    expect(await prisma.mediaJob.findUniqueOrThrow({ where: { id: uncertain.job.id } }))
      .toMatchObject({ status: 'FAILED', errorMessage: expect.stringContaining('Cancellation could not be confirmed') });
    expect((await prisma.mediaAsset.findUniqueOrThrow({ where: { id: uncertain.asset.id } })).status).toBe('FAILED');

    const worker = await createRunning();
    await prisma.mediaJob.update({ where: { id: worker.job.id }, data: { status: 'QUEUE_PENDING', attempts: 0 } });
    const workerJob = {
      id: worker.job.queueJobId, data: { assetId: worker.asset.id, prompt: 'test', width: 64, height: 64, characterReferencePaths: [] },
      attemptsMade: 0, opts: { attempts: 3 },
    };
    await expect(media['runMediaJob'](workerJob as never, async () => {
      await media.cancelJob(owner.id, channel.id, worker.job.id);
      throw new Error('connection lost');
    })).rejects.toBeInstanceOf(UnrecoverableError);
    expect((await prisma.mediaJob.findUniqueOrThrow({ where: { id: worker.job.id } })).status).toBe('FAILED');

    const cancelled = await createRunning();
    await prisma.mediaJob.update({ where: { id: cancelled.job.id }, data: { status: 'QUEUE_PENDING', attempts: 0 } });
    await expect(media['runMediaJob']({
      ...workerJob, id: cancelled.job.queueJobId, data: { ...workerJob.data, assetId: cancelled.asset.id },
    } as never, async () => {
      await media.cancelJob(owner.id, channel.id, cancelled.job.id);
      throw new ImageGenerationCancelled();
    })).resolves.toBe('cancelled');
    expect((await prisma.mediaJob.findUniqueOrThrow({ where: { id: cancelled.job.id } })).status).toBe('CANCELLED');
  });

  it('cancels a queued render and fences a concurrent worker claim', async () => {
    const ownerId = randomUUID();
    const channelId = randomUUID();
    await prisma.user.create({ data: {
      id: ownerId, email: `${ownerId}@example.invalid`, name: 'Test', passwordHash: 'test',
    } });
    await prisma.channel.create({ data: { id: channelId, ownerId, name: 'Test' } });
    const script = await prisma.script.create({ data: {
      ownerId, channelId, title: 'Test', language: 'hi',
      content: {}, status: 'APPROVED', modelName: 'test',
    } });
    await prisma.approval.create({ data: {
      ownerId, entityType: 'SCRIPT', entityId: script.id, status: 'APPROVED', version: script.version,
    } });
    const project = await prisma.renderProject.create({ data: {
      ownerId, channelId, scriptId: script.id, title: 'Test',
    } });
    const render = Object.create(RenderService.prototype) as RenderService;
    Object.assign(render, { prisma, dispatcher: { wake: jest.fn() } });
    const job = await render.enqueueRender(ownerId, channelId, project.id);
    await expect(render.cancelJob(randomUUID(), channelId, project.id, job.id)).rejects.toThrow('Render job not found');
    await expect(render.cancelJob(ownerId, channelId, project.id, job.id))
      .resolves.toMatchObject({ status: 'CANCELLED' });
    await expect(render.cancelJob(ownerId, channelId, project.id, job.id))
      .resolves.toMatchObject({ status: 'CANCELLED' });
    expect((await prisma.renderProject.findUniqueOrThrow({ where: { id: project.id } })).status).toBe('CANCELLED');
    await expect(render['processRender']({
      id: job.queueJobId, data: { ownerId, channelId, projectId: project.id },
    } as never)).rejects.toThrow('Render job is not queued');
    expect((await prisma.renderProject.findUniqueOrThrow({ where: { id: project.id } })).status).toBe('CANCELLED');

    const raceJob = await render.enqueueRender(ownerId, channelId, project.id);
    const race = await Promise.allSettled([
      render.cancelJob(ownerId, channelId, project.id, raceJob.id),
      prisma.renderJob.updateMany({
        where: { id: raceJob.id, status: 'QUEUE_PENDING' },
        data: { status: 'RUNNING', attempts: { increment: 1 } },
      }),
    ]);
    expect(race[1].status).toBe('fulfilled');
    const state = await prisma.renderJob.findUniqueOrThrow({ where: { id: raceJob.id } });
    const currentProject = await prisma.renderProject.findUniqueOrThrow({ where: { id: project.id } });
    if (state.status === 'CANCELLED') {
      expect(race[0].status).toBe('fulfilled');
      expect(currentProject.status).toBe('CANCELLED');
    } else {
      expect(state.status).toBe('RUNNING');
      expect(race[0].status).toBe('rejected');
      await expect(render.cancelJob(ownerId, channelId, project.id, raceJob.id)).rejects.toThrow('have not started');
    }
    const retry = await prisma.renderJob.create({ data: {
      projectId: project.id, queueJobId: randomUUID(), correlationId: randomUUID(), attempts: 1,
    } });
    await expect(render.cancelJob(ownerId, channelId, project.id, retry.id)).rejects.toThrow('have not started');
    const conflictingProject = await prisma.renderProject.create({ data: {
      ownerId, channelId, scriptId: script.id, title: 'Conflicting jobs', status: 'QUEUE_PENDING',
    } });
    const first = await prisma.renderJob.create({ data: {
      projectId: conflictingProject.id, queueJobId: randomUUID(), correlationId: randomUUID(),
    } });
    await prisma.renderJob.create({ data: {
      projectId: conflictingProject.id, queueJobId: randomUUID(), correlationId: randomUUID(),
    } });
    await expect(render.cancelJob(ownerId, channelId, conflictingProject.id, first.id))
      .rejects.toThrow('Render project changed');
    expect((await prisma.renderJob.findUniqueOrThrow({ where: { id: first.id } })).status).toBe('QUEUE_PENDING');
  }, 30_000);

  it('reports missing legacy jobs without restarting or replacing existing errors', async () => {
    await dispatcher?.onModuleDestroy();
    dispatcher = await connectDispatcher();
    const ownerId = randomUUID();
    const channelId = randomUUID();
    await prisma.user.create({ data: {
      id: ownerId, email: `${ownerId}@example.invalid`, name: 'Test', passwordHash: 'test',
    } });
    await prisma.channel.create({ data: { id: channelId, ownerId, name: 'Test' } });
    const media = await prisma.mediaJob.create({ data: {
      ownerId, channelId, queueName: 'voice-generation', queueJobId: randomUUID(),
      correlationId: randomUUID(), jobType: 'scene-voice', status: 'RUNNING', attempts: 1,
    } });
    const existingError = await prisma.mediaJob.create({ data: {
      ownerId, channelId, queueName: 'voice-generation', queueJobId: randomUUID(),
      correlationId: randomUUID(), jobType: 'scene-voice', errorMessage: 'Existing provider error',
    } });
    const script = await prisma.script.create({ data: {
      ownerId, channelId, title: 'Test', language: 'hi', content: {}, modelName: 'test',
    } });
    const project = await prisma.renderProject.create({ data: {
      ownerId, channelId, scriptId: script.id, title: 'Test', status: 'QUEUE_PENDING',
    } });
    const render = await prisma.renderJob.create({ data: {
      projectId: project.id, queueJobId: randomUUID(), correlationId: randomUUID(),
    } });
    await dispatcher['reconcileLegacy']();
    expect(await prisma.mediaJob.findUniqueOrThrow({ where: { id: media.id } }))
      .toMatchObject({ status: 'RUNNING', attempts: 1, errorMessage: expect.stringContaining('Queue entry is missing') });
    expect((await prisma.mediaJob.findUniqueOrThrow({ where: { id: existingError.id } })).errorMessage)
      .toBe('Existing provider error');
    expect((await prisma.renderJob.findUniqueOrThrow({ where: { id: render.id } })).errorMessage)
      .toContain('Queue entry is missing');
    const queue = dispatcher['queues'].get('voice-generation')!;
    expect(await queue.getJob(media.queueJobId)).toBeUndefined();
    await queue.add('scene-voice', {}, { jobId: media.queueJobId });
    dispatcher['legacyMediaCursor'] = undefined;
    await dispatcher['reconcileLegacy']();
    expect((await prisma.mediaJob.findUniqueOrThrow({ where: { id: media.id } })).errorMessage)
      .toContain('not active');
    await prisma.mediaJob.update({ where: { id: media.id }, data: { status: 'QUEUE_PENDING' } });
    dispatcher['legacyMediaCursor'] = undefined;
    await dispatcher['reconcileLegacy']();
    expect((await prisma.mediaJob.findUniqueOrThrow({ where: { id: media.id } })).errorMessage).toBeNull();
    await (await queue.getJob(media.queueJobId))!.remove();
  }, 30_000);

  it('keeps the GPU reserved if Redis loses its lock', async () => {
    await dispatcher?.onModuleDestroy();
    dispatcher = await connectDispatcher();
    const client = dispatcher['connection'];
    const scheduler = new GpuSchedulerService({ client } as never, prisma);
    const key = 'ai-creator:gpu:inference';
    await expect(scheduler['acquire']('owner-one', 'comfyui')).resolves.toBe(true);
    await client.pexpire(key, 5000);
    await scheduler['renew']('owner-one');
    expect(await client.pttl(key)).toBeGreaterThan(40_000);
    await scheduler['updateReservation']('owner-one', { providerJobId: 'prompt-123', heartbeatAt: new Date() });
    expect(await scheduler.status()).toMatchObject({
      state: 'reserved', provider: 'comfyui', providerJobId: 'prompt-123',
    });
    await client.del(key);
    expect(await scheduler.status()).toMatchObject({ state: 'uncertain', provider: 'comfyui' });
    await expect(scheduler['acquire']('owner-two')).resolves.toBe(false);
    expect(await prisma.gpuReservation.findUniqueOrThrow({ where: { resource: key } }))
      .toMatchObject({ ownerToken: 'owner-one' });
    await client.set(key, 'owner-one', 'NX');
    await scheduler['release']('owner-one');
    expect(await prisma.gpuReservation.findUnique({ where: { resource: key } })).toBeNull();
    expect(await scheduler.status()).toMatchObject({ state: 'idle' });
  });

  it('recovers verified legacy locks without clearing a competing owner or losing the database fence', async () => {
    await dispatcher?.onModuleDestroy();
    dispatcher = await connectDispatcher();
    const client = dispatcher['connection'];
    const scheduler = new GpuSchedulerService({ client } as never, prisma);
    const key = 'ai-creator:gpu:inference';
    const owner = await prisma.user.create({ data: {
      email: `${randomUUID()}@example.invalid`, name: 'Test', passwordHash: 'test',
    } });
    await client.set(key, 'legacy-owner');
    await expect(scheduler.recoverStopped(owner.id, STOPPED_GPU_CONFIRMATION, async () => {
      throw new Error('provider is busy');
    })).rejects.toThrow('provider is busy');
    expect(await client.get(key)).toBe('legacy-owner');
    expect(await prisma.gpuReservation.findUnique({ where: { resource: key } })).toBeNull();

    await expect(scheduler.recoverStopped(owner.id, STOPPED_GPU_CONFIRMATION, async () => {
      await prisma.gpuReservation.create({ data: { resource: key, ownerToken: 'competing-owner' } });
    })).rejects.toThrow('reservation changed');
    expect(await client.get(key)).toBe('legacy-owner');
    await prisma.gpuReservation.delete({ where: { resource: key } });

    await expect(scheduler.recoverStopped(owner.id, STOPPED_GPU_CONFIRMATION, async () => {
      await client.set(key, 'new-owner');
    })).rejects.toThrow('lock ownership changed');
    expect(await client.get(key)).toBe('new-owner');
    expect(await prisma.gpuReservation.findUnique({ where: { resource: key } })).toBeNull();

    await client.set(key, 'legacy-owner');
    await expect(scheduler.recoverStopped(randomUUID(), STOPPED_GPU_CONFIRMATION, async () => undefined))
      .rejects.toThrow();
    expect(await prisma.gpuReservation.findUniqueOrThrow({ where: { resource: key } }))
      .toMatchObject({ ownerToken: 'legacy-owner', provider: 'legacy-recovery' });
    await expect(scheduler['acquire']('competing-owner')).resolves.toBe(false);
    await prisma.gpuReservation.update({
      where: { resource: key }, data: { heartbeatAt: new Date(Date.now() - 600_000) },
    });
    await expect(scheduler.recoverStopped(owner.id, STOPPED_GPU_CONFIRMATION, async () => undefined))
      .resolves.toEqual({ state: 'released' });

    await client.set(key, 'legacy-owner');
    await expect(scheduler.recoverStopped(owner.id, STOPPED_GPU_CONFIRMATION, async () => undefined))
      .resolves.toEqual({ state: 'released' });
    expect(await client.get(key)).toBeNull();
    expect(await prisma.gpuReservation.findUnique({ where: { resource: key } })).toBeNull();
    expect(await prisma.auditLog.findFirst({ where: {
      userId: owner.id, action: 'GPU_RESERVATION_RECOVERED_AFTER_STOP',
      metadata: { path: ['provider'], equals: 'legacy-redis-only' },
    } })).not.toBeNull();
  });

  it('fences recovery against a renewed heartbeat and recovers after Redis key loss', async () => {
    await dispatcher?.onModuleDestroy();
    dispatcher = await connectDispatcher();
    const client = dispatcher['connection'];
    const scheduler = new GpuSchedulerService({ client } as never, prisma);
    const key = 'ai-creator:gpu:inference';
    await expect(scheduler['acquire']('old-owner', 'comfyui', 'http://comfyui:8188')).resolves.toBe(true);
    await scheduler['updateReservation']('old-owner', {
      providerJobId: 'completed-prompt', heartbeatAt: new Date(Date.now() - 120_000),
    });
    await expect(scheduler.recoverComfyUi('operator', 'http://comfyui:8188', async () => {
      await scheduler['updateReservation']('old-owner', { heartbeatAt: new Date() });
    })).rejects.toThrow('reservation changed');
    expect(await prisma.gpuReservation.findUniqueOrThrow({ where: { resource: key } }))
      .toMatchObject({ ownerToken: 'old-owner' });
    await expect(scheduler['acquire']('competing-owner')).resolves.toBe(false);
    await scheduler['updateReservation']('old-owner', { heartbeatAt: new Date(Date.now() - 120_000) });
    expect(await client.get(key)).toBeNull();
    await expect(scheduler.recoverComfyUi('operator', 'http://comfyui:8188', async () => undefined))
      .resolves.toEqual({ state: 'released', providerJobId: 'completed-prompt' });
    expect(await prisma.gpuReservation.findUnique({ where: { resource: key } })).toBeNull();
    expect(await client.get(key)).toBeNull();
    await expect(scheduler['acquire']('new-owner')).resolves.toBe(true);
    await scheduler['release']('new-owner');
  });
});
