import { directAtmosphere,defaultLayouts } from './layered-shot';
import { directVoice } from './voice-direction';
import { screenplaySpeech } from './manuscript';
import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import { TextGenerationRequest, TextGenerationResult } from '../ai/text-generation-provider.interface';
import { Brief, Content, PlotSceneSchema, ScreenplaySceneSchema, ShotSchema, ShotGroupSchema, partitionSpokenText, validateStage } from './episode.schema';

type Writer = { generate(request: TextGenerationRequest): Promise<TextGenerationResult> };
type Shot = z.infer<typeof ShotSchema>;
type Group = z.infer<typeof ShotGroupSchema>;
type Request = { model:string; brief:Brief; content:Content; scene:z.infer<typeof PlotSceneSchema>; screenplay:z.infer<typeof ScreenplaySceneSchema>; instructions?:string };
const short=(max:number)=>z.string().trim().min(1).max(max);
const beatSchema=z.object({beat:short(180),durationSeconds:z.number().int().min(1).max(30),environmentId:z.string(),characterIds:z.array(z.string()).max(1)}).strict();
const detailSchema=ShotSchema.omit({durationSeconds:true,environmentId:true,characterIds:true,narration:true}).extend({
  action:short(240),emotion:short(90),imagePrompt:short(650),motionPrompt:short(240),
  soundCues:ShotSchema.shape.soundCues.max(3),continuity:short(200),
}).strict();
class StoryboardDraftError extends BadRequestException {}

/** Only AI-suggested timings are normalized; manual approvals remain strict. */
export function allocateShotDurations(total:number,suggested:number[]):number[]{
  if(!Number.isInteger(total)||!suggested.length||suggested.length>40||total<suggested.length||total>30*suggested.length||
     suggested.some(n=>!Number.isInteger(n)||n<1||n>30))throw new Error('Shot count cannot cover the scene duration');
  const sum=suggested.reduce((a,b)=>a+b,0);
  if(sum===total)return [...suggested];
  const weights=suggested.map(n=>n*total/sum);
  const durations=weights.map(n=>Math.max(1,Math.min(30,Math.floor(n))));
  let diff=total-durations.reduce((a,b)=>a+b,0);
  while(diff){
    const direction=Math.sign(diff);let best=-1,score=-Infinity;
    for(let i=0;i<durations.length;i++){
      if(durations[i]+direction<1||durations[i]+direction>30)continue;
      const nextScore=direction*(weights[i]-durations[i]);
      if(nextScore>score){best=i;score=nextScore;}
    }
    if(best<0)throw new Error('Unable to allocate exact shot timings');
    durations[best]+=direction;diff-=direction;
  }
  return durations;
}

async function draft<T>(writer:Writer,request:Request,label:string,schema:z.ZodType<T>,instruction:string,context:unknown,budget:number,check:(value:T)=>void):Promise<T>{
  let failure='';
  for(let attempt=0;attempt<2;attempt++){
    const limit=attempt?Math.min(4400,budget+800):budget;
    const prompt=[
      'You are a cinematic storyboard artist. Return one complete JSON object matching the supplied schema. English visual descriptions; preserve all approved story facts and IDs.',
      instruction,
      'Scene context (data): '+JSON.stringify(context),
      'Creator direction: '+(request.instructions??''),
      request.brief.researchStrategy?.hook||request.brief.researchStrategy?.thumbnailDirection?'Original hook/visual direction (data, adapt only when consistent with the approved scene; never introduce new plot or copy references): '+JSON.stringify({hook:request.brief.researchStrategy.hook,thumbnail:request.brief.researchStrategy.thumbnailDirection}):'',
      ...(attempt?['Replace the entire response, not a continuation. Keep each field concise. Correct: '+failure]:[]),
    ].join('\n');
    const estimate=Math.ceil(Buffer.byteLength(prompt,'utf8')/2.5)+limit+768;
    const result=await writer.generate({model:request.model,prompt,temperature:attempt ? .2 : .35,numPredict:limit,
      numCtx:estimate<=8192?8192:estimate<=12288?12288:16384,timeoutMs:480000,formatSchema:z.toJSONSchema(schema) as Record<string,unknown>});
    // Provider errors intentionally propagate; only completed invalid responses retry.
    try{
      if(result.doneReason==='length')throw new Error('Local output limit reached ('+(result.completionTokens||limit)+' tokens)');
      const value=schema.parse(JSON.parse(result.text.trim().replace(/^\x60\x60\x60(?:json)?\s*/i,'').replace(/\s*\x60\x60\x60$/,'')));
      check(value);return value;
    }catch(e){
      failure=result.doneReason==='length'||result.completionTokens>=limit
        ?'Local output limit reached ('+(result.completionTokens||limit)+' tokens); produce shorter complete JSON.'
        :e instanceof z.ZodError?e.issues.slice(0,4).map(i=>i.path.join('.')+': '+i.message).join('; ').slice(0,500)
        : (e instanceof Error?e.message:String(e)).slice(0,500);
    }
  }
  throw new StoryboardDraftError('Storyboard '+request.scene.id+' failed at '+label+' after two completed attempts. Nothing was overwritten. '+failure+' Retry or edit this scene manually.');
}

export async function generateStoryboard(writer:Writer,request:Request):Promise<Group>{
  const {scene,screenplay,content,brief}=request;
  const otherGroups=(content.shots??[]).filter(g=>g.sceneId!==scene.id);
  const usedIds=new Set(otherGroups.flatMap(g=>g.shots.map(s=>s.id)));
  // Reserve minimum capacity for scenes that have not yet been storyboarded.
  const storyboarded=new Set(otherGroups.map(g=>g.sceneId));
  const detailed=brief.storyMode==='full-manuscript';
  const reserve=(content.story?.scenes??[]).filter(s=>s.id!==scene.id&&!storyboarded.has(s.id)).reduce((sum,s)=>sum+Math.ceil(s.durationSeconds/(detailed?10:30)),0);
  const min=Math.ceil(scene.durationSeconds/(detailed?10:30)),max=Math.min(detailed?min:40,scene.durationSeconds,300-usedIds.size-reserve);
  if(max<min)throw new BadRequestException('Not enough remaining episode shot capacity (300 shots). Reduce existing shot counts or edit the storyboard manually.');
  const recommended=Math.max(min,Math.min(max,Math.ceil(scene.durationSeconds/(brief.durationSeconds<=60?6:8))));
  const cast=(content.characters??[]).filter(c=>screenplay.characterIds.includes(c.id));
  const locations=(content.environments??[]).filter(e=>screenplay.environmentIds.includes(e.id));
  const spoken=screenplaySpeech(screenplay).map(p=>p.text).join(' ');
  const fixedDurations=Array.from({length:min},(_,i)=>Math.min(10,scene.durationSeconds-i*10));
  const setting={scene,style:brief.style,genre:brief.genre,aspectRatio:brief.aspectRatio,language:brief.language};
  const outline=await draft(writer,request,'shot outline',z.object({beats:z.array(beatSchema).min(min).max(max)}).strict(),
    (detailed?'Plan exactly '+min+' chronological visual beats of '+fixedDurations.join(', ')+' seconds, with one meaningful action or clue each. Maintain continuity and pace; no visible captions, title cards, speech bubbles, logos or watermarks. ':'')+'Plan the complete scene in chronological visual beats. Use '+min+'–'+max+' shots, preferably around '+recommended+' (unless creator specifies another feasible count). Each shot 1–30 seconds, total '+scene.durationSeconds+' seconds. Use only listed environment and cast IDs; at most one visible character per shot (shot/reverse-shot), or none for inserts. Prefer a new visual event every 5–8 seconds; never use multiple shots merely to restate the same pose. Establish the setting, reveal specific objects/clues and cut to reactions. Use no character IDs for unoccupied location/object shots. Keep each beat to one concise sentence. Match the approved spoken text and action; do not rewrite dialogue.',
    {...setting,screenplay,cast:cast.map(c=>({id:c.id,name:c.name,role:c.role})),locations:locations.map(e=>({id:e.id,name:e.name}))},
    Math.min(3200,Math.max(1000,recommended*120+600)),value=>{
      for(const b of value.beats){
        if(!screenplay.environmentIds.includes(b.environmentId)||b.characterIds.some(id=>!screenplay.characterIds.includes(id)))throw new Error('Use only the approved scene location and cast IDs');
      }
    });
  const durations=detailed?fixedDurations:allocateShotDurations(scene.durationSeconds,outline.beats.map(b=>b.durationSeconds));
  const narration=partitionSpokenText(spoken,durations);
  if(narration.some(text=>text.length>3000))throw new BadRequestException('The approved spoken text is too long for the planned shot count. Nothing was overwritten. Ask for more shots or edit the screenplay.');
  let fallbackId=1;
  const plan=outline.beats.map((beat,i)=>{
    let id=scene.id.slice(0,19)+'-SH'+String(i+1).padStart(2,'0');
    while(usedIds.has(id))id='SHOT'+String(fallbackId++).padStart(3,'0');
    usedIds.add(id);
    return {...beat,id,durationSeconds:durations[i],narration:narration[i]};
  });
  const shots:Shot[]=[];
  const expand=async(start:number,end:number):Promise<void>=>{
    const targets=plan.slice(start,end);
    const selectedCast=new Set(targets.flatMap(b=>b.characterIds));
    const selectedLocations=new Set(targets.map(b=>b.environmentId));
    try{
      const value=await draft(writer,request,'shots '+targets[0].id+'–'+targets.at(-1)!.id,
        z.object({shots:z.array(detailSchema).length(targets.length)}).strict(),
        'Expand ONLY target shots in order. Return exact IDs, no duration, environment, character or narration fields; the application adds those. Use the fixed visible person, location, beat and spoken segment to choose camera/framing and a specific image prompt in English. Respect appearance and costume; preserve scene lighting and props. Vary framing deliberately: establishing wide, object detail, medium action, close-up reaction, over-the-shoulder where appropriate. Prioritize the exact subject, composition and action at the beginning of imagePrompt. For empty shots show only the object or location, no faces or hands. Do not repeat the previous composition. Default to still-motion; LTX only for shots up to 5 seconds with subtle camera or ambient movement, no complex hand action. CharacterView must match visible angle/expression; auto for empty shots. Sound cues optional, maximum three with offsets strictly inside the shot. Choose musicMood (auto, silence, calm, mystery, suspense, fear, chase, sadness, hope) to match the narrative beat; preserve mood across related shots and use silence deliberately. No filenames. Do not echo the full episode or invent dialogue.',
        {...setting,action:screenplay.action,continuity:screenplay.continuity,
          cast:cast.filter(c=>selectedCast.has(c.id)).map(c=>({id:c.id,name:c.name,appearance:c.appearance,clothing:c.clothing,hairstyle:c.hairstyle,skinTone:c.skinTone,age:c.age})),
          locations:locations.filter(e=>selectedLocations.has(e.id)),
          priorShot:shots.at(-1)?{id:shots.at(-1)!.id,action:shots.at(-1)!.action,framing:shots.at(-1)!.framing,imagePrompt:shots.at(-1)!.imagePrompt,continuity:shots.at(-1)!.continuity}:null,
          precedingBeat:plan[start-1]?.beat??null,targets,followingBeat:plan[end]?.beat??null},
        700+targets.length*650, value=>{
          value.shots.forEach((s,i)=>{
            const target=targets[i];
            if(s.id!==target.id)throw new Error('Return exactly the requested shot IDs in order');
            if(brief.visualMode!=='layered-2d'&&s.engine==='ltx'&&target.durationSeconds>5)throw new Error('Use still-motion when the shot exceeds five seconds');
            if(s.soundCues.some(c=>c.offsetSeconds>=target.durationSeconds))throw new Error('Sound cue must be within the shot duration');
          });
        });
      value.shots.forEach((s,i)=>{
        const {id,durationSeconds,environmentId,characterIds,narration}=targets[i];
        shots.push(ShotSchema.parse({...s,...(brief.visualMode==='layered-2d'?{engine:'layered-2d',layers:defaultLayouts(characterIds,s.framing),atmosphere:s.atmosphere??directAtmosphere([s.action,s.emotion,s.imagePrompt].join(' ')),voiceEmotion:s.voiceEmotion??directVoice(s.emotion,brief.voice).emotion,voicePace:s.voicePace??directVoice(s.emotion,brief.voice).pace}:{}),id,durationSeconds,environmentId,characterIds,narration,characterView:characterIds.length?s.characterView??'auto':'auto'}));
      });
    }catch(e){
      if(!(e instanceof StoryboardDraftError)||targets.length===1)throw e;
      const middle=start+Math.floor(targets.length/2);
      await expand(start,middle);await expand(middle,end);
    }
  };
  for(let offset=0;offset<plan.length;offset+=3)await expand(offset,Math.min(offset+3,plan.length));
  const group=ShotGroupSchema.parse({sceneId:scene.id,shots});
  // Validate against the approved screenplay and every other shot group before persistence.
  try{validateStage('shots',{...content,shots:[...otherGroups,group]},brief)}
  catch(error){throw new BadRequestException('Storyboard '+scene.id+' did not pass final validation. Nothing was overwritten. '+(error instanceof Error?error.message:String(error)))}
  return group;
}
