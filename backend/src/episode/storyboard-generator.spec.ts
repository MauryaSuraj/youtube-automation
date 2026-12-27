import { allocateShotDurations, generateStoryboard } from './storyboard-generator';
import { Brief, ContentSchema, validateStage } from './episode.schema';
import { EpisodeService } from './episode.service';
import { TextGenerationResult } from '../ai/text-generation-provider.interface';

const brief:Brief={premise:'A strange platform',genre:'horror',durationSeconds:70,style:'cinematic',language:'hi',aspectRatio:'16:9'};
const content=ContentSchema.parse({
  story:{title:'Unknown platform',logline:'A train appears',treatment:'An empty station at midnight',ending:'The clock stops',rules:[],clues:[],scenes:[
    {id:'SC001',title:'Arrival',durationSeconds:65,event:'A train arrives',purpose:'Mystery',emotion:'fear'},
    {id:'SC002',title:'Exit',durationSeconds:5,event:'Traveller exits',purpose:'Resolution',emotion:'relief'}]},
  characters:[{id:'CHAR001',name:'Arvind',role:'traveller',age:'32',appearance:'tired dark eyes',clothing:'charcoal jacket',hairstyle:'short black hair',skinTone:'brown',personality:'anxious',voice:'Hindi',expressions:['afraid'],poses:['standing']}],
  environments:[{id:'ENV001',name:'Platform',description:'old station',lighting:'dim',palette:'blue',timeOfDay:'night',props:['clock'],continuity:'clock frozen'}],
  screenplay:[{sceneId:'SC001',environmentIds:['ENV001'],characterIds:['CHAR001'],narration:'अरविंद स्टेशन पर अकेला था।',dialogues:[{characterId:'CHAR001',text:'यह ट्रेन कहाँ से आई?'}],action:'Train arrives',continuity:'charcoal jacket'},
    {sceneId:'SC002',environmentIds:['ENV001'],characterIds:['CHAR001'],narration:'वह वापस चला गया।',dialogues:[],action:'Leaves',continuity:'charcoal jacket'}],
  shots:[{sceneId:'SC002',shots:[{id:'SC002-SH01',durationSeconds:5,environmentId:'ENV001',characterIds:['CHAR001'],action:'Leaves',emotion:'relief',framing:'wide',camera:'static',imagePrompt:'station exit',motionPrompt:'static',narration:'वह वापस चला गया।',soundCues:[],continuity:'charcoal jacket',engine:'still-motion'}]}]
});
const input={model:'local',brief,content,scene:content.story!.scenes[0],screenplay:content.screenplay![0]};
const answer=(value:unknown,doneReason='stop'):TextGenerationResult=>({text:JSON.stringify(value),model:'local',promptTokens:100,completionTokens:100,durationMs:20,doneReason});
const truncated={...answer({},'length'),text:'{"shots":[{"id":"SC001-SH01", "action":"unfinished',completionTokens:3300};
const beats=(n=8)=>({beats:Array.from({length:n},(_,i)=>({beat:'Visual beat '+(i+1),durationSeconds:8,environmentId:'ENV001',characterIds:i%2?[]:['CHAR001']}))});
const detail=(n:number)=>({id:'SC001-SH'+String(n).padStart(2,'0'),action:'Visual action '+n,emotion:'fear',framing:n%2?'wide':'detail',camera:'static',imagePrompt:'a cold empty platform at distinct angle '+n,motionPrompt:'slow camera push',soundCues:[],continuity:'charcoal jacket',engine:'still-motion'});
const details=(...ns:number[])=>({shots:ns.map(detail)});

describe('bounded local storyboard generation',()=>{
  it('keeps exact timings and reconciles approximate timings within legal bounds',()=>{
    expect(allocateShotDurations(65,[10,20,15,20])).toEqual([10,20,15,20]);
    expect(allocateShotDurations(65,Array(8).fill(8)).reduce((a,b)=>a+b)).toBe(65);
    expect(allocateShotDurations(59,[30,1,1])).toEqual([30,15,14]);
    expect(()=>allocateShotDurations(65,[30,30])).toThrow('Shot count');
  });
  it('plans eight shots with compact groups, consistent IDs and exact approved narration',async()=>{
    const generate=jest.fn().mockResolvedValueOnce(answer(beats())).mockResolvedValueOnce(answer(details(1,2,3)))
      .mockResolvedValueOnce(answer(details(4,5,6))).mockResolvedValueOnce(answer(details(7,8)));
    const group=await generateStoryboard({generate},input);
    expect(generate).toHaveBeenCalledTimes(4);
    expect(group.shots.map(s=>s.id)).toEqual(Array.from({length:8},(_,i)=>detail(i+1).id));
    expect(group.shots.reduce((n,s)=>n+s.durationSeconds,0)).toBe(65);
    expect(group.shots.map(s=>s.narration).join(' ').replace(/\s+/g,' ').trim()).toBe('अरविंद स्टेशन पर अकेला था। यह ट्रेन कहाँ से आई?');
    expect(()=>validateStage('shots',{...content,shots:[...content.shots!,group]},brief,true)).not.toThrow();
    expect(generate.mock.calls[2][0].prompt).toContain('SC001-SH03');
    expect(group.shots[1].characterView).toBe('auto');
  });
  it('uses fixed ten-second storyboard beats for full manuscripts with a shorter scene remainder',async()=>{
    const generate=jest.fn().mockResolvedValueOnce(answer(beats(7))).mockResolvedValueOnce(answer(details(1,2,3))).mockResolvedValueOnce(answer(details(4,5,6))).mockResolvedValueOnce(answer(details(7)));
    const group=await generateStoryboard({generate},{...input,brief:{...brief,storyMode:'full-manuscript'}});
    expect(group.shots.map(s=>s.durationSeconds)).toEqual([10,10,10,10,10,10,5]);
    expect(group.shots.map(s=>s.narration).join(' ').replace(/\s+/g,' ').trim()).toBe('अरविंद स्टेशन पर अकेला था। यह ट्रेन कहाँ से आई?');
  });
  it('bounds every detailed request even for a 180-second scene with 23 shots',async()=>{
    const long=structuredClone(content);
    long.story!.scenes[0].durationSeconds=180;
    const generate=jest.fn().mockResolvedValueOnce(answer(beats(23)));
    for(let offset=0;offset<23;offset+=3)generate.mockResolvedValueOnce(answer(details(...Array.from({length:Math.min(3,23-offset)},(_,i)=>offset+i+1))));
    const group=await generateStoryboard({generate},{...input,content:long,scene:long.story!.scenes[0],brief:{...brief,durationSeconds:185}});
    expect(group.shots).toHaveLength(23);
    expect(group.shots.reduce((sum,s)=>sum+s.durationSeconds,0)).toBe(180);
    expect(generate).toHaveBeenCalledTimes(9);
    expect(generate.mock.calls.slice(1).every((call:any)=>call[0].numPredict<=2650)).toBe(true);
  });
  it('splits a repeatedly truncated batch into smaller valid requests',async()=>{
    const generate=jest.fn().mockResolvedValueOnce(answer(beats(3))).mockResolvedValueOnce(truncated).mockResolvedValueOnce(truncated)
      .mockResolvedValueOnce(answer(details(1))).mockResolvedValueOnce(answer(details(2,3)));
    const group=await generateStoryboard({generate},input);
    expect(generate).toHaveBeenCalledTimes(5);
    expect(generate.mock.calls[2][0].prompt).toContain('Local output limit');
    expect(group.shots).toHaveLength(3);
    expect(group.shots.reduce((n,s)=>n+s.durationSeconds,0)).toBe(65);
  });
  it('retries an invalid engine and rejects unknown approved IDs',async()=>{
    const bad=beats(3);bad.beats[0].environmentId='UNKNOWN';
    const group=details(1,2,3);group.shots[0].engine='ltx';
    const generate=jest.fn().mockResolvedValueOnce(answer(bad)).mockResolvedValueOnce(answer(beats(3)))
      .mockResolvedValueOnce(answer(group)).mockResolvedValueOnce(answer(details(1,2,3)));
    await expect(generateStoryboard({generate},input)).resolves.toMatchObject({sceneId:'SC001'});
    expect(generate.mock.calls[1][0].prompt).toContain('approved scene location');
    expect(generate.mock.calls[3][0].prompt).toContain('five seconds');
  });
  it('does not retry network timeouts or uncertain GPU state',async()=>{
    const generate=jest.fn().mockResolvedValueOnce(answer(beats(3))).mockRejectedValueOnce(new Error('GPU timeout'));
    await expect(generateStoryboard({generate},input)).rejects.toThrow('GPU timeout');
    expect(generate).toHaveBeenCalledTimes(2);
  });
  it('does not persist a partial or failed shot group and commits once on successful generation',async()=>{
    const plan={projectId:'project',revision:4,approvedStages:['story','characters','environments','screenplay'],handoffScriptId:null,brief,content,references:{}};
    const tx={episodePlan:{updateMany:jest.fn().mockResolvedValue({count:1}),findUniqueOrThrow:jest.fn().mockResolvedValue({...plan,revision:5})},episodeRevision:{create:jest.fn()}};
    const prisma={videoProject:{findFirst:jest.fn().mockResolvedValue({id:'project',episodePlan:plan})},$transaction:jest.fn(async(fn:any)=>fn(tx))};
    const generate=jest.fn().mockResolvedValueOnce(answer(beats(3))).mockResolvedValue(truncated);
    const service=new EpisodeService(prisma as never,{resolve:jest.fn().mockResolvedValue('local')} as never,{generate} as never,{} as never);
    await expect(service.generate('owner','channel','project','shots',{revision:4,sceneId:'SC001'})).rejects.toThrow('Storyboard SC001 failed at shots SC001-SH01');
    expect(prisma.$transaction).not.toHaveBeenCalled();
    generate.mockReset().mockResolvedValueOnce(answer(beats(3))).mockResolvedValueOnce(answer(details(1,2,3)));
    await expect(service.generate('owner','channel','project','shots',{revision:4,sceneId:'SC001'})).resolves.toMatchObject({revision:5});
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.episodePlan.updateMany).toHaveBeenCalledWith(expect.objectContaining({where:{projectId:'project',revision:4,handoffScriptId:null},data:expect.objectContaining({content:expect.objectContaining({shots:expect.arrayContaining([content.shots![0],expect.objectContaining({sceneId:'SC001'})])})})}));
  });
});
