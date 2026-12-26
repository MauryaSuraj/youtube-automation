import { creativeIssues, requireCreativeQuality, reviewGeneratedDraft } from './creative-quality';
import { cinematicPilot } from './cinematic-pilot';
import { buildShotPrompt,shotNegativePrompt } from './shot-direction';
import { EpisodeService } from './episode.service';
import { ComfyUiImageProvider } from '../media/comfyui-image-provider';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
const fixture=()=>cinematicPilot('hi-IN','16:9');
const answer=(data:unknown)=>({text:JSON.stringify(data),model:'local',promptTokens:10,completionTokens:30,durationMs:5,doneReason:'stop'});
describe('cinematic creative review and pilot',()=>{
  it('builds an original unapproved 45-second benchmark with eight distinct shots and references',()=>{
    const {brief,content}=fixture();
    expect(brief.durationSeconds).toBe(45);
    const shots=content.shots!.flatMap(g=>g.shots);
    expect(shots).toHaveLength(8);
    expect(shots.reduce((n,s)=>n+s.durationSeconds,0)).toBe(45);
    expect(shots.filter(s=>!s.characterIds.length).length).toBeGreaterThan(3);
    expect(shots.filter(s=>s.engine==='ltx')).toHaveLength(1);
    expect(new Set(shots.map(s=>s.framing)).size).toBeGreaterThanOrEqual(4);
    expect(creativeIssues(content,brief).filter(i=>i.severity==='blocker')).toEqual([]);
  });
  it('detects the actual mixed Hindi/Latin output defect and repeated spoken text',()=>{
    const {brief,content}=fixture();
    content.screenplay![0].narration='रखता है, मुंहmdhul। अरविंद स्टेशन पर अकेला था। अरविंद स्टेशन पर अकेला था।';
    expect(creativeIssues(content,brief,'screenplay').map(i=>i.message).join(' ')).toContain('मुंहmdhul');
    expect(()=>requireCreativeQuality(content,brief,'screenplay')).toThrow('repeats');
    content.screenplay![0].narration='उसके फोन पर SMS आया।';
    expect(creativeIssues(content,brief,'screenplay').filter(i=>i.severity==='blocker')).toEqual([]);
  });
  it('rejects copied plot beats, repeated compositions, and narration that will not fit',()=>{
    const {brief,content}=fixture();
    content.story!.scenes[1].event=content.story!.scenes[0].event;
    expect(()=>requireCreativeQuality(content,brief,'story')).toThrow('Plot event repeats');
    content.shots![0].shots.forEach(s=>s.framing='wide');
    expect(()=>requireCreativeQuality(content,brief,'shots')).toThrow('same framing');
    content.screenplay![0].narration=Array.from({length:80},(_,i)=>'शब्द'+i).join(' ');
    expect(()=>requireCreativeQuality(content,brief,'screenplay')).toThrow('too fast');
  });
  it('front-loads concrete shot framing, subject and action instead of generic reference descriptions',()=>{
    const {brief,content}=fixture();const shot=content.shots![0].shots[1];
    const prompt=buildShotPrompt(brief,shot,content.environments![0],[]);
    expect(prompt.startsWith('extreme close detail insert')).toBe(true);
    expect(prompt.indexOf(shot.action)).toBeLessThan(prompt.indexOf(content.environments![0].description));
    expect(shotNegativePrompt(0)).toContain('human silhouette');
    expect(shotNegativePrompt(1)).toContain('disembodied hand');
  });
  it('uses fresh latent composition with weaker location conditioning, not img2img',()=>{
    const raw=JSON.parse(readFileSync(path.resolve(process.cwd(),'../comfyui-workflows/episode-reference-ipadapter.json'),'utf8'));
    const p=new ComfyUiImageProvider({} as never);
    const r=p['prepareWorkflow'](raw,{prompt:'clock insert',referenceFilename:'station.png',requireReference:true,freshReference:true,referenceSubject:'environment'});
    expect(r.settings.referenceMethod).toBe('adapter');
    expect((r.workflow['13'] as any).inputs).toMatchObject({weight:.35,end_at:.55});
  });
  it('separately reviews generated prose; malformed reviews cannot be mistaken for a pass',async()=>{
    const {brief}=fixture();
    const generate=jest.fn().mockResolvedValueOnce(answer({decision:'revise',issues:['SC001 sounds translated.']})).mockResolvedValueOnce(answer({decision:'pass',issues:[]})).mockResolvedValueOnce(answer({pass:true}));
    expect(await reviewGeneratedDraft({generate},'local',brief,'screenplay',{narration:'सुबह समर्पण'})).toEqual(['SC001 sounds translated.']);
    expect(await reviewGeneratedDraft({generate},'local',brief,'screenplay',{})).toEqual([]);
    expect(await reviewGeneratedDraft({generate},'local',brief,'screenplay',{})).toContain('Editorial review returned invalid data. Retry or edit manually.');
  });
  it('rejects invalid manual approval without a persistence transaction',async()=>{
    const {brief,content}=fixture();
    content.screenplay![0].narration='रखता है, मुंहmdhul।';
    const plan={projectId:'project',revision:1,approvedStages:['story','characters','environments'],content,brief,references:{},handoffScriptId:null};
    const prisma={videoProject:{findFirst:jest.fn().mockResolvedValue({episodePlan:plan})},$transaction:jest.fn()};
    const service=new EpisodeService(prisma as never,{} as never,{} as never,{} as never);
    await expect(service.approve('u','c','p','screenplay',{revision:1})).rejects.toThrow('Mixed-script');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it('retries the whole screenplay after editorial rejection and does not persist on second rejection',async()=>{
    const {brief,content}=fixture();
    const scene=content.screenplay![0];
    const plan={projectId:'project',revision:1,approvedStages:['story','characters','environments'],content:{...content,screenplay:[],shots:[]},brief,references:{},handoffScriptId:null};
    const prisma={videoProject:{findFirst:jest.fn().mockResolvedValue({episodePlan:plan})},$transaction:jest.fn()};
    const generate=jest.fn().mockResolvedValueOnce(answer(scene)).mockResolvedValueOnce(answer({decision:'revise',issues:['Make the language natural.']})).mockResolvedValueOnce(answer(scene)).mockResolvedValueOnce(answer({decision:'revise',issues:['Still unclear.']}));
    const service=new EpisodeService(prisma as never,{resolve:jest.fn().mockResolvedValue('local')} as never,{generate} as never,{} as never);
    await expect(service.generate('u','c','p','screenplay',{revision:1,sceneId:'SC001'})).rejects.toThrow('Still unclear');
    expect(generate.mock.calls[2][0].prompt).toContain('Make the language natural');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('pilot entry point',()=>{
  it('seeds the complete draft in a new project without contacting AI or media providers',async()=>{
    const project={id:'p',title:'Pilot',channel:{language:'hi-IN',preferredAspectRatio:'16:9'},scriptId:null,productionMode:'NARRATED_STORY',episodePlan:null,contextVersion:1};
    const tx={
      videoProject:{updateMany:jest.fn().mockResolvedValue({count:1})},productionWorkflow:{findFirst:jest.fn().mockResolvedValue(null)},
      episodePlan:{create:jest.fn(async({data}:any)=>({...data,revision:1,approvedStages:[],references:{},handoffScriptId:null}))},
    };
    const prisma={videoProject:{findFirst:jest.fn().mockResolvedValue(project)},$transaction:jest.fn(async fn=>fn(tx))};
    const generate=jest.fn();
    const service=new EpisodeService(prisma as never,{resolve:generate} as never,{generate} as never,{generate} as never);
    const plan=await service.startPilot('u','c','p');
    expect(plan.approvedStages).toEqual([]);
    expect((plan.content as any).shots.flatMap((g:any)=>g.shots)).toHaveLength(8);
    expect(generate).not.toHaveBeenCalled();
    expect(tx.episodePlan.create).toHaveBeenCalledTimes(1);
  });
});
