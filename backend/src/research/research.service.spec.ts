import { ConflictException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ResearchService } from './research.service';
import { horrorFixture as idea, englishHorrorFixture } from './horror-ideas.fixture';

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
  it('persists targeted sources and ranks an evidence-linked idea above an equally scored unrelated idea',async()=>{
    const previousKey=process.env.YOUTUBE_API_KEY;
    process.env.YOUTUBE_API_KEY='fixture-only';
    const id='abcdefghijk',publishedAt=new Date(Date.now()-10*86400000).toISOString();
    const fetch=jest.spyOn(global,'fetch').mockImplementation(async input=>{
      const url=new URL(String(input));
      if(url.pathname.endsWith('/search')){
        expect(url.searchParams.get('q')).toBe('Hindi railway horror');
        return new Response(JSON.stringify({items:[{id:{videoId:id}}]}));
      }
      return new Response(JSON.stringify({items:[{id,snippet:{title:'रेलवे स्टेशन की कहानी',publishedAt},statistics:{viewCount:'12000'},contentDetails:{duration:'PT10M'}}]}));
    });
    try{
      const prisma:any={
        channel:{findFirst:jest.fn().mockResolvedValue({name:'Hindi Horror',language:'hi',niche:'horror'})},
        channelCompetitor:{findMany:jest.fn().mockResolvedValue([])},projectPublication:{findMany:jest.fn().mockResolvedValue([])},
        researchRun:{create:jest.fn().mockResolvedValue({id:'run'}),update:jest.fn(),findFirst:jest.fn().mockResolvedValue({id:'run',status:'COMPLETED',generationState:null})},
        researchSource:{createMany:jest.fn()},contentIdea:{create:jest.fn().mockResolvedValue({id:'idea'})},topicScore:{create:jest.fn()},keyword:{createMany:jest.fn()},
        $transaction:async(fn:any)=>fn(prisma),
      };
      const base={description:'Hook: A stranger vanishes.\nStory premise: An original protagonist investigates.',rationale:'Why viewers click/watch: An unusual mystery.\nThumbnail: Empty station',productionComplexity:2,relevance:80,demand:80,feasibility:80,freshness:80};
      const ideas=[{...base,title:'The forest mystery',keywords:['forest']},{...base,title:'The railway mystery',keywords:['railway']}];
      const writer={generate:jest.fn().mockResolvedValue({text:JSON.stringify({ideas})})};
      const service=new ResearchService(prisma,writer as never,{resolve:jest.fn().mockResolvedValue('local')} as never);
      await service.createResearch('owner','channel',{mode:'standard',prompt:'Invent original horror stories',useYoutubeEvidence:true,youtubeQuery:'Hindi railway horror'});
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(prisma.researchSource.createMany).toHaveBeenCalledWith({data:[expect.objectContaining({runId:'run',sourceType:'youtube-niche-search',verified:true})]});
      expect(writer.generate.mock.calls[0][0].prompt).toContain('रेलवे स्टेशन की कहानी');
      const saved=prisma.contentIdea.create.mock.calls.map(([arg]:any)=>arg.data);
      expect(saved[0]).toMatchObject({title:'The railway mystery',researchStrategy:{strategyStatus:'matched',sources:[{views:'12000'}]}});
      expect(saved[1]).toMatchObject({title:'The forest mystery',researchStrategy:{strategyStatus:'unmatched',sources:[]}});
      expect(saved[0].estimatedScore).toBeGreaterThan(saved[1].estimatedScore);
    }finally{fetch.mockRestore();if(previousKey===undefined)delete process.env.YOUTUBE_API_KEY;else process.env.YOUTUBE_API_KEY=previousKey;}
  });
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
      researchRun:{create:jest.fn().mockResolvedValue({id:'run'}),update:jest.fn(),findFirst:jest.fn().mockResolvedValue({id:'run',status:'COMPLETED',generationState:null})},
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

describe('resumable horror concept research',()=>{
 function setup(count=9){
   let revision=0;
   const run:any={id:'run',ownerId:'owner',channelId:'channel',status:'PENDING',modelName:'local',updatedAt:new Date(revision),sources:[],ideas:[],generationState:{version:1,context:'original user brief',language:'hi',selected:Array.from({length:count},(_,i)=>idea(i))}};
   const update=(data:any)=>{Object.assign(run,structuredClone(data),{updatedAt:new Date(++revision)});return structuredClone(run)};
   const matches=(where:any)=>Object.entries(where).every(([k,v])=>v!==null&&typeof (v as any)?.getTime==='function'?run[k].getTime()===(v as Date).getTime():run[k]===v);
   const prisma:any={
     channel:{findFirst:jest.fn().mockResolvedValue({id:'channel',name:'Hindi Horror Stories',niche:'horror',language:'hi'})},
     channelCompetitor:{findMany:jest.fn().mockResolvedValue([])},projectPublication:{findMany:jest.fn().mockResolvedValue([])},
     researchRun:{
       create:jest.fn(async({data})=>update({...data,generationState:null})),
       findFirst:jest.fn(async({where})=>matches(where)?structuredClone(run):null),
       updateMany:jest.fn(async({where,data})=>matches(where)?(update(data),{count:1}):{count:0}),
       update:jest.fn(async({data})=>update(data)),
     },
     contentIdea:{create:jest.fn(async({data})=>{const row={...data,id:'idea-'+run.ideas.length};run.ideas.push(row);return row})},
     topicScore:{create:jest.fn()},keyword:{createMany:jest.fn()},
     $transaction:async(fn:any)=>fn(prisma),
   };
   const generate=jest.fn();
   const review=jest.fn().mockResolvedValue({text:'{"decision":"pass","issue":""}',doneReason:'stop'});
   const writer={generate:(request:any)=>request.prompt.startsWith('Act as a strict native-language')?review(request):generate(request)};
   const service=new ResearchService(prisma as never,writer as never,{resolve:jest.fn().mockResolvedValue('local')} as never);
   return {run,prisma,generate,review,service};
 }
 it('starts incremental runs without holding the initial HTTP request for inference',async()=>{
   const {service,generate,run}=setup(0);
   const initial=await service.createResearch('owner','channel',{prompt:'Original psychological horror',mode:'detailed-horror',incremental:true});
   expect(initial.progress).toEqual({completed:0,total:15,resumable:true});
   expect(generate).not.toHaveBeenCalled();expect(run.status).toBe('PENDING');
   expect(run.generationState.conceptLanguage).toBe('en');expect(run.generationState.language).toBe('hi');
   generate.mockResolvedValueOnce({text:JSON.stringify({ideas:[englishHorrorFixture()]}),doneReason:'stop'});
   const next=await service.continueResearch('owner','channel','run');
   expect(next.progress?.completed).toBe(1);expect(next.sampleConcept?.title).toBe(englishHorrorFixture().title);expect(next.qualityVersion).toBe(2);
 });
 it('keeps synchronous research compatible with channel automation',async()=>{
   const {service,generate,prisma}=setup(0);
   for(let n=0;n<15;n++)generate.mockResolvedValueOnce({text:JSON.stringify({ideas:[idea(n)]}),doneReason:'stop'});
   const result=await service.createResearch('owner','channel',{prompt:'Original psychological horror',mode:'detailed-horror',conceptLanguage:'channel'});
   expect(result.status).toBe('COMPLETED');expect(result.ideas).toHaveLength(15);
   expect(generate).toHaveBeenCalledTimes(15);expect(prisma.contentIdea.create).toHaveBeenCalledTimes(15);
 });
 it('retains nine concepts after both truncated attempts and resumes exactly once per remaining concept',async()=>{
   const {run,prisma,generate,service}=setup();
   generate.mockResolvedValueOnce({text:'{"ideas":[',doneReason:'length'}).mockResolvedValueOnce({text:'{"ideas":[',doneReason:'length'});
   await expect(service.continueResearch('owner','channel','run')).rejects.toThrow('Concept 10 of 15');
   expect(run.status).toBe('FAILED');expect(run.generationState.selected).toHaveLength(9);
   expect(prisma.contentIdea.create).not.toHaveBeenCalled();
   for(let n=9;n<15;n++){
     generate.mockResolvedValueOnce({text:JSON.stringify({ideas:[idea(n)]}),doneReason:'stop'});
     const result=await service.continueResearch('owner','channel','run');
     expect(result.progress?.completed).toBe(n+1);expect(result).not.toHaveProperty('generationState');
   }
   expect(run.status).toBe('PENDING');expect(run.generationState.selected).toHaveLength(15);
   await service.continueResearch('owner','channel','run');
   expect(run.status).toBe('COMPLETED');expect(prisma.contentIdea.create).toHaveBeenCalledTimes(15);
   expect(run.ideas[0].rationale).toContain('Rank 1 of 15');
   await service.continueResearch('owner','channel','run');
   expect(generate).toHaveBeenCalledTimes(8);expect(prisma.contentIdea.create).toHaveBeenCalledTimes(15);
 });
 it('resumes a failed run at concept nine and saves a repaired title without regenerating prior ideas',async()=>{
   const {run,prisma,generate,service}=setup(8);
   run.status='FAILED';
   const saved=structuredClone(run.generationState.selected);
   const ninth={...idea(8),title:saved[0].title};
   generate.mockResolvedValueOnce({text:JSON.stringify({ideas:[ninth]}),doneReason:'stop'});
   const result=await service.continueResearch('owner','channel','run');
   expect(result.progress).toEqual({completed:9,total:15,resumable:true});
   expect(run.generationState.selected.slice(0,8)).toEqual(saved);
   expect(run.generationState.selected[8]).toEqual({...idea(8),title:idea(8).hook.replace(/[।.!]+$/u,'')});
   expect(generate).toHaveBeenCalledTimes(1);
   expect(prisma.contentIdea.create).not.toHaveBeenCalled();
 });
 it('retains the checkpoint when plot retry attempts are exhausted, then resumes with a new concept',async()=>{
   const {run,generate,service}=setup(8);
   const saved=structuredClone(run.generationState.selected);
   const duplicate={text:JSON.stringify({ideas:[idea(0)]}),doneReason:'stop'};
   for(let n=0;n<4;n++)generate.mockResolvedValueOnce(duplicate);
   await expect(service.continueResearch('owner','channel','run')).rejects.toThrow('Concept 9 of 15');
   expect(run.status).toBe('FAILED');expect(run.generationState.selected).toEqual(saved);
   generate.mockResolvedValueOnce({text:JSON.stringify({ideas:[idea(8)]}),doneReason:'stop'});
   await expect(service.continueResearch('owner','channel','run')).resolves.toMatchObject({progress:{completed:9}});
   expect(run.generationState.selected.slice(0,8)).toEqual(saved);
   expect(generate).toHaveBeenCalledTimes(5);
 });
 it('prevents another owner and concurrent requests from writing the same checkpoint',async()=>{
   const {run,prisma,generate,service}=setup();
   await expect(service.continueResearch('other','channel','run')).rejects.toBeInstanceOf(NotFoundException);
   run.status='RUNNING';
   await expect(service.continueResearch('owner','channel','run')).rejects.toBeInstanceOf(ConflictException);
   expect(generate).not.toHaveBeenCalled();expect(prisma.researchRun.updateMany).not.toHaveBeenCalled();
   run.status='PENDING';prisma.researchRun.updateMany.mockResolvedValueOnce({count:0});
   await expect(service.continueResearch('owner','channel','run')).rejects.toBeInstanceOf(ConflictException);
   expect(generate).not.toHaveBeenCalled();
 });
 it('keeps the checkpoint and preserves service-unavailable status after a GPU error',async()=>{
   const {run,generate,service}=setup();
   generate.mockRejectedValueOnce(new ServiceUnavailableException('GPU reservation uncertain'));
   await expect(service.continueResearch('owner','channel','run')).rejects.toBeInstanceOf(ServiceUnavailableException);
   expect(run.status).toBe('FAILED');expect(run.generationState.selected).toHaveLength(9);expect(generate).toHaveBeenCalledTimes(1);
 });
 it('does not publish a contaminated older checkpoint at the final ranking step',async()=>{
   const {run,generate,service,prisma}=setup(15);
   const corrupt=run.generationState.selected[5];
   corrupt.ending=corrupt.twist;
   const saved=structuredClone(run.generationState);
   await expect(service.continueResearch('owner','channel','run')).rejects.toThrow('Saved concept 6 failed the new quality checks');
   expect(run.status).toBe('FAILED');expect(run.generationState).toEqual(saved);
   expect(prisma.contentIdea.create).not.toHaveBeenCalled();expect(generate).not.toHaveBeenCalled();
 });
 it('does not save a concept rejected by the editorial reviewer',async()=>{
   const {run,generate,review,service,prisma}=setup(0);
   generate.mockResolvedValue({text:JSON.stringify({ideas:[idea(0)]}),doneReason:'stop'});
   review.mockResolvedValue({text:'{"decision":"revise","issue":"The plot is incoherent."}',doneReason:'stop'});
   await expect(service.continueResearch('owner','channel','run')).rejects.toThrow('The plot is incoherent');
   expect(run.generationState.selected).toHaveLength(0);expect(run.status).toBe('FAILED');
   expect(prisma.contentIdea.create).not.toHaveBeenCalled();expect(review).toHaveBeenCalledTimes(3);
 });
 it('checkpoints the repaired draft only after the new editorial pass',async()=>{
   const {run,generate,review,service,prisma}=setup(0);
   const first=idea(0);
   const revised={...first,ending:'चौकीदार अंतिम दरवाजा बंद करता है और सुबह देखता है कि पुराने नक्शे पर उसका अपना घर गायब है।'};
   generate.mockResolvedValueOnce({text:JSON.stringify({ideas:[first]}),doneReason:'stop'}).mockResolvedValueOnce({text:JSON.stringify({ideas:[revised]}),doneReason:'stop'});
   review.mockResolvedValueOnce({text:'{"decision":"revise","issue":"Tie the ending to the disappearing rooms."}',doneReason:'stop'});
   const result=await service.continueResearch('owner','channel','run');
   expect(result.progress?.completed).toBe(1);
   expect(run.generationState.selected).toEqual([revised]);
   expect(generate).toHaveBeenCalledTimes(2);expect(review).toHaveBeenCalledTimes(2);
   expect(prisma.contentIdea.create).not.toHaveBeenCalled();
 });
 it('does not regenerate a saved final concept if ranking must be retried',async()=>{
   const {run,generate,service,prisma}=setup(15);
   run.status='FAILED';
   await service.continueResearch('owner','channel','run');
   expect(prisma.contentIdea.create).toHaveBeenCalledTimes(15);expect(generate).not.toHaveBeenCalled();expect(run.status).toBe('COMPLETED');
 });
});
