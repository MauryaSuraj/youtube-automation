import { PublicationService } from './publication.service';
describe('publication metric sync', () => {
  const row = { projectId: 'project', youtubeVideoId: 'abcdefghijk', status: 'PUBLISHED', publishAt: null };
  const video = { id: 'abcdefghijk', snippet: { channelId: 'actual-channel', publishedAt: '2026-12-01T00:00:00Z' },
    status: { privacyStatus: 'public' }, statistics: { viewCount: '120', likeCount: '6' } };
  function setup() {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const tx = { projectPublication: { updateMany }, publicationMetricSnapshot: {
      findFirst: jest.fn().mockResolvedValue(null), create: jest.fn(), deleteMany: jest.fn(),
    }, videoProject: { findUnique: jest.fn().mockResolvedValue(null) } };
    const prisma = { videoProject: { findFirst: jest.fn().mockResolvedValue({ id: 'project' }) },
      projectPublication: { findUnique: jest.fn().mockResolvedValue(row), updateMany },
      $transaction: (callback: (t: typeof tx) => unknown) => callback(tx) };
    const youtube = { access: jest.fn().mockResolvedValue({ token: 'test', youtubeChannelId: 'actual-channel' }),
      getVideo: jest.fn().mockResolvedValue(video) };
    return { service: new PublicationService(prisma as never, youtube as never, {} as never, {} as never), tx, prisma, youtube, updateMany };
  }
  it('records only present counters after a successful connected-channel sync', async () => {
    const f = setup();
    await f.service.sync('owner','channel','project');
    expect(f.updateMany).toHaveBeenNthCalledWith(1, expect.objectContaining({ data: { lastSyncAttemptAt: expect.any(Date) } }));
    expect(f.updateMany).toHaveBeenNthCalledWith(2, expect.objectContaining({
      where: expect.objectContaining({ youtubeVideoId: video.id, lastSyncAttemptAt: expect.any(Date) }),
      data: expect.objectContaining({ lastSyncedAt: expect.any(Date), statistics: { ...video.statistics, privacyStatus: 'public', uploadStatus: 'unknown' } }),
    }));
    expect(f.tx.publicationMetricSnapshot.create).toHaveBeenCalledWith({ data: { projectId: row.projectId, observedAt: expect.any(Date), statistics: video.statistics } });
  });
  it('does not advance successful sync time or fabricate observations on remote failure', async () => {
    const f = setup();
    f.youtube.getVideo.mockRejectedValue(new Error('Offline'));
    await expect(f.service.sync('owner','channel','project')).rejects.toThrow('Offline');
    expect(f.updateMany).toHaveBeenNthCalledWith(2, { where: { projectId: row.projectId, lastSyncAttemptAt: expect.any(Date) }, data: { errorMessage: 'Offline' } });
    expect(f.tx.publicationMetricSnapshot.create).not.toHaveBeenCalled();
  });
  it('does not persist a result for the wrong connected channel', async () => {
    const f = setup(); f.youtube.getVideo.mockResolvedValue({ ...video, snippet: { ...video.snippet, channelId: 'other' } });
    await expect(f.service.sync('owner','channel','project')).rejects.toThrow('Video not found');
    expect(f.tx.publicationMetricSnapshot.create).not.toHaveBeenCalled();
  });
  it('claims an automatic report once and preserves prior insights when remote retrieval fails',async()=>{
    const f=setup();
    const findFirst=jest.fn().mockResolvedValue({...row,project:{ownerId:'owner',channelId:'channel'}});
    Object.assign(f.prisma.projectPublication,{findFirst});
    const audience=jest.fn().mockRejectedValue(new Error('Missing Analytics scope')),saveAudiencePart=jest.fn();
    Object.assign(f.service,{audience,saveAudiencePart});
    f.updateMany.mockResolvedValueOnce({count:0});
    await f.service['syncAudienceIfDue']();
    expect(audience).not.toHaveBeenCalled();
    await f.service['syncAudienceIfDue']();
    expect(audience).toHaveBeenCalledWith('owner','channel','project');
    expect(saveAudiencePart).toHaveBeenCalledWith('project',video.id,'sync',expect.objectContaining({status:'failed'}));
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({where:expect.objectContaining({status:'PUBLISHED',project:{channel:{status:'ACTIVE',youtubeConnection:{isNot:null},automation:{is:{config:{path:['autoAudienceSync'],equals:true}}}}}})}));
  });
  it('throttles repeated snapshots to protect storage', async () => {
    const f = setup(); f.tx.publicationMetricSnapshot.findFirst.mockResolvedValue({ observedAt: new Date() });
    await f.service.sync('owner','channel','project');
    expect(f.tx.publicationMetricSnapshot.create).not.toHaveBeenCalled();
  });
});
