import { Brief, Content, ContentSchema, partitionSpokenText, pruneAfter, validateStage } from './episode.schema';
import { EpisodeService } from './episode.service';
import { effectWav, soundCues } from './sound-cues';
import { silentWav } from '../media/silent-shot';

const brief: Brief={premise:'A train arrives at midnight',genre:'horror',durationSeconds:15,style:'cinematic',language:'hi',aspectRatio:'16:9'};
const content:Content=ContentSchema.parse({
  story:{title:'Empty station',logline:'A train appears',treatment:'An empty station at midnight',ending:'The clock stops',rules:['Do not board'],clues:[{setup:'Clock stops',payoff:'The station is frozen'}],scenes:[{id:'S01',title:'Arrival',durationSeconds:15,event:'A train arrives',purpose:'Establish mystery',emotion:'fear'}]},
  characters:[{id:'C01',name:'Aman',role:'traveller',age:'30',appearance:'long face',clothing:'blue coat',hairstyle:'short black hair',skinTone:'brown',personality:'curious',voice:'soft Hindi',expressions:['afraid'],poses:['standing']}],
  environments:[{id:'L01',name:'Station',description:'Empty platform',lighting:'dim',palette:'blue',timeOfDay:'night',props:['clock'],continuity:'clock is frozen'}],
  screenplay:[{sceneId:'S01',environmentIds:['L01'],characterIds:['C01'],narration:'अमन स्टेशन पर अकेला था।',dialogues:[{characterId:'C01',text:'यह ट्रेन कहाँ से आई?'}],action:'Train arrives',continuity:'blue coat'}],
  shots:[{sceneId:'S01',shots:[
    {id:'SH01',durationSeconds:5,environmentId:'L01',characterIds:['C01'],action:'Train enters',emotion:'fear',framing:'wide',camera:'static',imagePrompt:'empty station with traveller',motionPrompt:'train slowly enters',narration:'अमन स्टेशन पर अकेला था।',soundCues:[{description:'wind',offsetSeconds:1,effect:'wind'}],continuity:'blue coat',engine:'ltx'},
    {id:'SH02',durationSeconds:10,environmentId:'L01',characterIds:['C01'],action:'looks up',emotion:'fear',framing:'close-up',camera:'slow-push',imagePrompt:'traveller close-up',motionPrompt:'slow camera movement',narration:'यह ट्रेन कहाँ से आई?',soundCues:[],continuity:'blue coat',engine:'still-motion'}
  ]}]
});
describe('episode creative continuity',()=>{
  it('accepts a complete Hindi production plan',()=> {
    for(const s of ['story','characters','environments','screenplay','shots'] as const) expect(()=>validateStage(s,content,brief,true)).not.toThrow();
  });
  it('reports every unapproved storyboard reference before any handoff transaction',async()=>{
    const plan={projectId:'project',revision:7,approvedStages:['story','characters','environments','screenplay','shots'],handoffScriptId:null,brief,content,references:{}};
    const prisma={videoProject:{findFirst:jest.fn().mockResolvedValue({id:'project',channel:{language:brief.language,preferredAspectRatio:brief.aspectRatio},episodePlan:plan})},$transaction:jest.fn()};
    const service=new EpisodeService(prisma as never,{} as never,{} as never,{} as never);
    await expect(service.handoff('owner','channel','project',{revision:7})).rejects.toMatchObject({response:{statusCode:400,missingReferences:['environment:L01','character:C01']}});
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it('rejects unknown cast, dropped dialogue, bad runtime and too-long LTX',()=>{
    const unknown=structuredClone(content);unknown.shots![0].shots[0].characterIds=['C99'];
    expect(()=>validateStage('shots',unknown,brief,true)).toThrow('not in its screenplay');
    const lost=structuredClone(content);lost.shots![0].shots[1].narration='';
    expect(()=>validateStage('shots',lost,brief,true)).toThrow('preserve');
    const runtime=structuredClone(content);runtime.shots![0].shots[1].durationSeconds=11;
    expect(()=>validateStage('shots',runtime,brief,true)).toThrow('durations');
    const ltx=structuredClone(content);ltx.shots![0].shots[1].engine='ltx';
    expect(()=>validateStage('shots',ltx,brief,true)).toThrow('5 seconds');
  });
  it('invalidates only downstream creative stages',()=>{
    const updated=pruneAfter('characters',content,['story','characters','environments','screenplay','shots']);
    expect(updated.approvedStages).toEqual(['story']);
    expect(updated.content.story).toBe(content.story);
    expect(updated.content.characters).toBe(content.characters);
    expect(updated.content.shots).toBeUndefined();
  });
  it('partitions the approved text without losing or duplicating words',()=>{
    const phrase='अमन स्टेशन पर अकेला था। यह ट्रेन कहाँ से आई?';
    expect(partitionSpokenText(phrase,[5,4,6]).join(' ').trim().replace(/\s+/g,' ')).toBe(phrase);
  });
  it('creates actual PCM silence and bounded, original sound effects',()=>{
    const silence=silentWav(2);
    expect(silence.toString('ascii',0,4)).toBe('RIFF');
    expect(silence.readUInt32LE(40)).toBe(64000);
    expect(silence.subarray(44).every(x=>x===0)).toBe(true);
    const fx=effectWav('wind',.5);
    expect(fx.duration).toBe(.5);
    expect(fx.bytes.subarray(44).some(x=>x!==0)).toBe(true);
    expect(soundCues([{description:'wind',offsetSeconds:1,effect:'wind'},{description:'too late',offsetSeconds:5,effect:'wind'}],5)).toHaveLength(1);
  });
});
