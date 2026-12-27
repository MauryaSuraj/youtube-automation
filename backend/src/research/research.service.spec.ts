import { NotFoundException } from '@nestjs/common';
import { ResearchService } from './research.service';

describe('ResearchService', () => {
  it('rejects research when the channel belongs to another owner', async () => {
    const prisma = {
      channel: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const service = new ResearchService(prisma as never, {} as never, {} as never);

    await expect(
      service.ideas('owner-a', 'channel-b'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('uses owner and channel identifiers for idea queries', async () => {
    const prisma = {
      channel: { findFirst: jest.fn().mockResolvedValue({ id: 'channel-a' }) },
      contentIdea: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new ResearchService(prisma as never, {} as never, {} as never);

    await service.ideas('owner-a', 'channel-a');

    expect(prisma.contentIdea.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { ownerId: 'owner-a', channelId: 'channel-a' },
      }),
    );
  });
});

describe('native research skill flow',()=>{
  it('passes channel-scoped feedback to the model and persists estimated ideas without fake demand stats',async()=>{
    const now=new Date();
    const feedback={youtubeVideoId:'own-video',remotePublishedAt:now,project:{title:'Earlier original horror story'},metricSnapshots:[
      {observedAt:now,statistics:{viewCount:'140'}},
      {observedAt:new Date(now.getTime()-6*3600000),statistics:{viewCount:'100'}}
    ]};
    const prisma: any={
      channel:{findFirst:jest.fn().mockResolvedValue({name:'Hindi Horror Stories',language:'hi',niche:'horror'})},
      channelCompetitor:{findMany:jest.fn().mockResolvedValue([])},
      projectPublication:{findMany:jest.fn().mockResolvedValue([feedback])},
      researchRun:{create:jest.fn().mockResolvedValue({id:'run'}),update:jest.fn(),findUnique:jest.fn().mockResolvedValue({id:'run',status:'COMPLETED'})},
      researchSource:{createMany:jest.fn()},
      contentIdea:{create:jest.fn().mockResolvedValue({id:'idea'})},topicScore:{create:jest.fn()},keyword:{createMany:jest.fn()},
      $transaction:async(fn:any)=>fn(prisma),
    };
    const idea={title:'आखिरी स्टेशन',description:'एक काल्पनिक कहानी जिसमें यात्री एक रहस्यमय स्टेशन पर पहुँचता है।',rationale:'Original suspense premise for a Hindi horror audience',productionComplexity:2,relevance:85,demand:70,feasibility:90,freshness:75,keywords:['horror','Hindi']};
    const ollama={generate:jest.fn().mockResolvedValue({text:JSON.stringify({ideas:Array.from({length:6},(_,i)=>({...idea,title:idea.title+' '+i}))})})};
    const models={resolve:jest.fn().mockResolvedValue('local-model')};
    const service=new ResearchService(prisma as never,ollama as never,models as never);
    await expect(service.createResearch('owner','channel',{prompt:'Original Hindi paranormal stories',useYoutubeEvidence:false,mode:'standard'})).resolves.toMatchObject({status:'COMPLETED'});
    expect(prisma.projectPublication.findMany).toHaveBeenCalledWith(expect.objectContaining({where:expect.objectContaining({project:{ownerId:'owner',channelId:'channel'}})}));
    expect(ollama.generate).toHaveBeenCalledWith(expect.objectContaining({prompt:expect.stringContaining('Own-channel observed performance')}));
    expect(ollama.generate.mock.calls[0][0].prompt).toContain('No live YouTube evidence');
    expect(prisma.researchSource.createMany).toHaveBeenCalledWith({data:[expect.objectContaining({sourceType:'own-channel-performance',verified:true,runId:'run'})]});
    expect(prisma.contentIdea.create).toHaveBeenCalledTimes(6);
    expect(prisma.contentIdea.create).toHaveBeenCalledWith({data:expect.objectContaining({ownerId:'owner',channelId:'channel',isEstimate:true,language:'hi'})});
    expect(prisma.researchRun.update).toHaveBeenCalledWith(expect.objectContaining({data:expect.objectContaining({status:'COMPLETED'})}));
  });
});
