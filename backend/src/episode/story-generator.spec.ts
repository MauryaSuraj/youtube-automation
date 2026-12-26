import { BadRequestException } from '@nestjs/common';
import { allocatePlotDurations, generateEpisodeStory } from './story-generator';
import { Brief, StorySchema, validateStage } from './episode.schema';
import { TextGenerationRequest, TextGenerationResult } from '../ai/text-generation-provider.interface';
import { EpisodeService } from './episode.service';

const brief:Brief={premise:'एक यात्री को आधी रात में एक अज्ञात प्लेटफॉर्म दिखाई देता है।',genre:'horror',durationSeconds:30,language:'hi',style:'cinematic suspense',aspectRatio:'16:9'};
const core={title:'अंतिम प्लेटफॉर्म',logline:'एक यात्री लौटने का रास्ता खोजता है।',synopsis:'अरविंद को एक वीरान स्टेशन पर अनजान ट्रेन दिखती है। वह पुराने संकेतों से सच पहचानता है और सही रास्ता चुनता है।',ending:'अरविंद घड़ी की आवाज़ पहचानकर स्टेशन से बाहर निकल जाता है।'};
const rules={rules:['घड़ी की आवाज़ बंद होने से पहले बाहर निकलना होगा।']};
const clues={clues:[{setup:'टूटी हुई घड़ी',payoff:'घड़ी रास्ता बताती है।'}]};
const foundation={...core,...rules,...clues};
const answer=(value:unknown,doneReason='stop',completionTokens=100):TextGenerationResult=>({text:JSON.stringify(value),model:'local',promptTokens:100,completionTokens,durationMs:20,doneReason});
const truncated={...answer({},'length',2400),text:'{"title":"अंतिम प्लेटफॉर्म","synopsis":"एक अधूरी कहानी'};
const beats=(number:number,durationSeconds:number)=>({beats:Array.from({length:number},(_,i)=>({title:'दृश्य '+(i+1),beat:'यात्री को स्टेशन पर एक नया संकेत मिलता है।',durationSeconds}))});
const details=(...ids:string[])=>({scenes:ids.map((id,i)=>({id,event:'अरविंद '+(i+1)+' कदम आगे बढ़ता है और पुराने बोर्ड को ध्यान से पढ़ता है।',purpose:'नए संकेत से रहस्य आगे बढ़ता है।',emotion:'बेचैनी'}))});
const input={model:'local',brief,instructions:'अरविंद का नाम और कहानी का अंत सुरक्षित रखें।'};

describe('bounded cinematic story generation',()=>{
  it('keeps already correct creator-proposed durations and reconciles only mismatched AI draft timings',()=>{
    expect(allocatePlotDurations(870,[60,65,70,65,65,65,65,65,65,65,65,80,75])).toEqual([60,65,70,65,65,65,65,65,65,65,65,80,75]);
    for(const [runtime,proposed] of [[30,[12,10,13]],[1800,[1800,...Array(19).fill(1)]],[15,[1,1800,1]]] as Array<[number,number[]]>){
      const durations=allocatePlotDurations(runtime,proposed);
      expect(durations.reduce((a,b)=>a+b,0)).toBe(runtime);
      expect(durations.every(n=>Number.isInteger(n)&&n>=5&&n<=180)).toBe(true);
    }
    expect(()=>allocatePlotDurations(870,[10])).toThrow('Scene count');
  });

  it('retries a truncated foundation with a larger bounded budget and never saves partial JSON',async()=>{
    const generate=jest.fn()
      .mockResolvedValueOnce(truncated)
      .mockResolvedValueOnce(answer(foundation))
      .mockResolvedValueOnce(answer(beats(2,16)))
      .mockResolvedValueOnce(answer(details('SC001','SC002')));
    const story=await generateEpisodeStory({generate},input);
    expect(generate).toHaveBeenCalledTimes(4);
    expect(generate.mock.calls[1][0]).toMatchObject({numPredict:3400,temperature:.2});
    expect(generate.mock.calls[1][0].prompt).toContain('output limit');
    expect(story.scenes.map(s=>[s.id,s.durationSeconds])).toEqual([['SC001',15],['SC002',15]]);
    expect(story.treatment).toContain(story.scenes[1].event);
    expect(story.ending).toBe(core.ending);
    expect(StorySchema.safeParse(story).success).toBe(true);
    expect(()=>validateStage('story',{story},brief,true)).not.toThrow();
  });

  it('builds a 14-minute-30-second episode in small validated groups with ordered IDs',async()=>{
    const longBrief={...brief,durationSeconds:870};
    const generate=jest.fn().mockResolvedValueOnce(answer(core)).mockResolvedValueOnce(answer(rules))
      .mockResolvedValueOnce(answer(clues)).mockResolvedValueOnce(answer(beats(13,65)))
      .mockResolvedValueOnce(answer(details('SC001','SC002','SC003','SC004')))
      .mockResolvedValueOnce(answer(details('SC005','SC006','SC007','SC008')))
      .mockResolvedValueOnce(answer(details('SC009','SC010','SC011','SC012')))
      .mockResolvedValueOnce(answer(details('SC013')));
    const story=await generateEpisodeStory({generate},{...input,brief:longBrief});
    expect(generate).toHaveBeenCalledTimes(8);
    expect(story.scenes.map(s=>s.id)).toEqual(Array.from({length:13},(_,i)=>'SC'+String(i+1).padStart(3,'0')));
    expect(story.scenes.reduce((sum,s)=>sum+s.durationSeconds,0)).toBe(870);
    expect(story.treatment.length).toBeLessThan(18000);
    expect(generate.mock.calls[5][0].prompt).toContain('SC004'); // previous scene continuity is included
    expect(generate.mock.calls.every((c:[TextGenerationRequest])=>c[0].numPredict!<=5200&&c[0].numCtx!<=16384)).toBe(true);
  });

  it('subdivides a repeatedly malformed scene batch, preserving the planned scene order and timings',async()=>{
    const generate=jest.fn().mockResolvedValueOnce(answer(foundation)).mockResolvedValueOnce(answer(beats(2,15)))
      .mockResolvedValueOnce(truncated).mockResolvedValueOnce(answer(details('SC002','SC001')))
      .mockResolvedValueOnce(answer(details('SC001'))).mockResolvedValueOnce(answer(details('SC002')));
    const story=await generateEpisodeStory({generate},input);
    expect(generate).toHaveBeenCalledTimes(6);
    expect(story.scenes.map(s=>s.id)).toEqual(['SC001','SC002']);
  });

  it('rejects English prose for a Hindi draft and retries the relevant response',async()=>{
    const generate=jest.fn().mockResolvedValueOnce(answer({...foundation,synopsis:'This is only an English synopsis.',ending:'The traveller returns home.'}))
      .mockResolvedValueOnce(answer(foundation)).mockResolvedValueOnce(answer(beats(1,30))).mockResolvedValueOnce(answer(details('SC001')));
    const story=await generateEpisodeStory({generate},input);
    expect(generate.mock.calls[1][0].prompt).toContain('Devanagari');
    expect(story.scenes.length).toBe(1);
  });

  it('does not retry an uncertain transport or scheduler failure',async()=>{
    const generate=jest.fn().mockRejectedValue(new Error('GPU reservation uncertain'));
    await expect(generateEpisodeStory({generate},input)).rejects.toThrow('GPU reservation uncertain');
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it('rejects a failed scene with a stage-specific error and leaves existing story and references untouched',async()=>{
    const generate=jest.fn().mockResolvedValueOnce(answer(foundation)).mockResolvedValueOnce(answer(beats(1,30))).mockResolvedValue(truncated);
    const priorStory={...foundation,treatment:core.synopsis,scenes:[{id:'SC001',title:'पुराना दृश्य',durationSeconds:30,event:'पुरानी कहानी',purpose:'परिचय',emotion:'भय'}]};
    const {synopsis,...existing}=priorStory;
    const plan={projectId:'project',revision:4,approvedStages:[],handoffScriptId:null,brief,content:{story:existing},references:{}};
    const persist=jest.fn();
    const prisma={videoProject:{findFirst:jest.fn().mockResolvedValue({id:'project',episodePlan:plan})},$transaction:persist};
    const service=new EpisodeService(prisma as never,{resolve:jest.fn().mockResolvedValue('local')} as never,{generate} as never,{} as never);
    await expect(service.generate('owner','channel','project','story',{revision:4})).rejects.toThrow('plot scenes SC001–SC001');
    expect(persist).not.toHaveBeenCalled();
    expect(plan.content.story).toEqual(existing);
  });

  it('commits a successful story once under the original optimistic revision',async()=>{
    const generate=jest.fn().mockResolvedValueOnce(answer(foundation)).mockResolvedValueOnce(answer(beats(1,30))).mockResolvedValueOnce(answer(details('SC001'))).mockResolvedValueOnce(answer({decision:'pass',issues:[]}));
    const plan={projectId:'project',revision:4,approvedStages:[],handoffScriptId:null,brief,content:{},references:{}};
    const tx={episodePlan:{updateMany:jest.fn().mockResolvedValue({count:1}),findUniqueOrThrow:jest.fn().mockResolvedValue({...plan,revision:5})},episodeRevision:{create:jest.fn()}};
    const prisma={videoProject:{findFirst:jest.fn().mockResolvedValue({id:'project',episodePlan:plan})},$transaction:jest.fn(async(fn:any)=>fn(tx))};
    const service=new EpisodeService(prisma as never,{resolve:jest.fn().mockResolvedValue('local')} as never,{generate} as never,{} as never);
    await expect(service.generate('owner','channel','project','story',{revision:4})).resolves.toMatchObject({revision:5});
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.episodePlan.updateMany).toHaveBeenCalledWith(expect.objectContaining({where:{projectId:'project',revision:4,handoffScriptId:null},data:expect.objectContaining({content:{story:expect.objectContaining({title:core.title})},references:{}})}));
  });
});
