import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import { TextGenerationRequest, TextGenerationResult } from '../ai/text-generation-provider.interface';
import { Brief, StorySchema, validateStage } from './episode.schema';

type Story = z.infer<typeof StorySchema>;
type Writer = { generate(request: TextGenerationRequest): Promise<TextGenerationResult> };
type StoryRequest = { model: string; brief: Brief; instructions?: string };
const short = (max: number) => z.string().trim().min(1).max(max);
// Deliberately smaller than the public editor schema. The user can still enter
// a much longer canon manually; inference is broken into bounded responses.
const CoreSchema = z.object({
  title: short(180), logline: short(400), synopsis: short(1400), ending: short(900),
}).strict();
const RulesSchema = z.object({rules:z.array(short(180)).max(30)}).strict();
const CluesSchema = z.object({clues:z.array(z.object({ setup: short(180), payoff: short(180) }).strict()).max(30)}).strict();
const FoundationSchema=CoreSchema.extend({...RulesSchema.shape,...CluesSchema.shape});
const BeatSchema = z.object({
  title: short(120), beat: short(180), durationSeconds: z.number().int().min(1).max(1800),
}).strict();
const DetailSchema = z.object({
  id: z.string().regex(/^SC\d{3}$/), event: short(500), purpose: short(180), emotion: short(100),
}).strict();

function clamp(value:number, min:number, max:number){return Math.min(max, Math.max(min,value));}

/** Retain correct timings verbatim. Only reconcile suggested timings for new
 * AI drafts; the manual editor and approvals still enforce exact totals. */
export function allocatePlotDurations(total:number, proposed:number[]):number[]{
  if(!Number.isInteger(total)||!proposed.length||proposed.length>30||
     proposed.some(n=>!Number.isInteger(n)||n<1||n>1800)||
     total<5*proposed.length||total>180*proposed.length)throw new Error('Scene count cannot cover the requested runtime (5–180 seconds per plot scene)');
  const sum=proposed.reduce((a,b)=>a+b,0);
  if(sum===total&&proposed.every(n=>n>=5&&n<=180))return [...proposed];
  const desired=proposed.map(n=>n*total/sum);
  const result=desired.map(n=>clamp(Math.floor(n),5,180));
  let difference=total-result.reduce((a,b)=>a+b,0);
  while(difference!==0){
    const direction=difference>0?1:-1;
    let best=-1, score=-Infinity;
    for(let i=0;i<result.length;i++){
      if(result[i]+direction<5||result[i]+direction>180)continue;
      const candidate=direction*(desired[i]-result[i]);
      if(candidate>score){best=i;score=candidate;}
    }
    if(best===-1)throw new Error('Could not allocate exact plot duration');
    result[best]+=direction;difference-=direction;
  }
  return result;
}

function languageInstruction(language:string){
  return /^hi(?:[-_]|$)|^hindi$/i.test(language)
    ? 'Write all story prose in fluent, natural Hindi (Devanagari); no literal translation, generic filler or repeated paragraphs. Use simple spoken Hindi, concrete verbs, cause and effect, and a meaningful change in each scene. Example: रात के बारह बज चुके थे। स्टेशन पर अरविंद अकेला था। तभी दूर से ट्रेन की आवाज़ सुनाई दी। Original names and the title may remain as supplied.'
    : 'Write the story prose in the requested language: '+language+'. Use clear natural storytelling and keep names unchanged.';
}
function requireHindi(language:string, prose:string){
  if(!/^hi(?:[-_]|$)|^hindi$/i.test(language))return;
  const letters=prose.match(/\p{L}/gu)??[];
  if(!letters.length||letters.filter(letter=>/\p{Script=Devanagari}/u.test(letter)).length/letters.length<.65)
    throw new Error('Use primarily natural Hindi in Devanagari for the narrative fields, not English translations.');
}

/** Bounded context sizing: normally 8K, grow only for unusually long supplied
 * briefs and continuity data. Avoid silently clipping the creator's canon. */
function contextSize(prompt:string,budget:number){
  const estimatedInput=Math.ceil(Buffer.byteLength(prompt,'utf8')/2.5);
  const required=estimatedInput+budget+768;
  return required<=8192?8192:required<=12288?12288:16384;
}

function validationReason(error:unknown,response:TextGenerationResult,budget:number){
  if(response.doneReason==='length'||response.completionTokens>=budget)
    return 'The response reached its output limit ('+(response.completionTokens||budget)+' generated tokens); return a shorter, complete JSON object.';
  if(error instanceof SyntaxError)return 'The response was incomplete or invalid JSON. Return one complete object, with no prose outside it.';
  if(error instanceof z.ZodError)return error.issues.slice(0,5).map(issue=>issue.path.join('.')+': '+issue.message).join('; ').slice(0,500);
  return (error instanceof Error?error.message:'Invalid response').slice(0,500);
}

/** Retry only known completed model responses. Do not retry transport timeouts
 * or unknown GPU state, which are managed by the existing scheduler. */
async function draft<T>(writer:Writer,request:StoryRequest,label:string,schema:z.ZodType<T>,
  instruction:string,context:unknown,budget:number,check?:(value:T)=>void):Promise<T>{
  let failure='';
  for(let attempt=0;attempt<2;attempt++){
    const numPredict=attempt?Math.min(5200,budget+1000):budget;
    const prompt=[
      'You are developing an original cinematic story for a creator. Return only a single complete JSON object matching the supplied schema.',
      languageInstruction(request.brief.language),instruction,
      'Keep every requested field concise, concrete and causally connected. Never produce a screenplay or repeat the same event for padding.',
      'Creator brief (data): '+JSON.stringify(request.brief),
      'Creator direction (creative requirements, preserve specific facts, timings and canon): '+(request.instructions??''),
      'Story continuity data: '+JSON.stringify(context),
      ...(attempt?['Regenerate the complete requested object from scratch, not a continuation of an earlier response. Use shorter sentences and fields. Correct: '+failure]:[]),
    ].join('\n');
    const response=await writer.generate({
      model:request.model,prompt,temperature:attempt ? .2 : .35,numPredict,numCtx:contextSize(prompt,numPredict),
      timeoutMs:480000,formatSchema:z.toJSONSchema(schema) as Record<string,unknown>,
    });
    try{
      if(response.doneReason==='length')throw new Error('Generation hit the output limit');
      const raw=response.text.trim().replace(/^\x60\x60\x60(?:json)?\s*/i,'').replace(/\s*\x60\x60\x60$/,'');
      const value=schema.parse(JSON.parse(raw));
      check?.(value);
      return value;
    }catch(error){failure=validationReason(error,response,numPredict);}
  }
  throw new StoryDraftValidationError('Story generation failed at '+label+' after two completed attempts. Nothing was overwritten. '+failure+' Use a shorter brief or edit/import the story manually, then retry.');
}

/** Full story construction with a small foundation, a compact ordered outline,
 * and bounded scene chunks. No database mutation occurs in this function. */
export async function generateEpisodeStory(writer:Writer,request:StoryRequest):Promise<Story>{
  const {brief}=request;
  const coreInstruction='Decide the ending first. Give a compelling title, one-line premise, concise beginning-to-end synopsis and specific ending. Do not enumerate detailed scenes yet.';
  const mysteryInstruction='Identify concise world rules and clues with concrete payoffs; each must matter to the resolution. Prefer 3–8 rules/clues unless the creator expressly specifies more. A realistic story may have no supernatural rules.';
  let foundation:z.infer<typeof FoundationSchema>;
  // A short pilot normally fits one foundation response. Long episodes use
  // smaller semantic parts, so even many requested clues cannot cut off
  // the ending or core story. If a short foundation still truncates, split it.
  const splitFoundation=async()=>{
    const core=await draft(writer,request,'story premise and ending',CoreSchema,coreInstruction,{},1500,
      value=>requireHindi(brief.language,value.synopsis+' '+value.ending));
    const rules=await draft(writer,request,'story rules',RulesSchema,
      'Write the world rules for this foundation, keeping explicit creator rules; keep each rule a single short sentence. No clues or other fields.',core,1500);
    const clues=await draft(writer,request,'clues and payoffs',CluesSchema,
      'List the essential distinct clues and their payoffs based on the ending and world rules. Prefer 3–8 unless creator explicitly specifies more. Each setup/payoff must be one concise sentence. No plot treatment.',{...core,...rules},2600);
    return FoundationSchema.parse({...core,...rules,...clues});
  };
  if(brief.durationSeconds>180){
    foundation=await splitFoundation();
  }else{
    try{
      foundation=await draft(writer,request,'story foundation',FoundationSchema,coreInstruction+' '+mysteryInstruction,
        {},2400,value=>requireHindi(brief.language,value.synopsis+' '+value.ending));
    }catch(error){
      if(!(error instanceof StoryDraftValidationError))throw error;
      foundation=await splitFoundation();
    }
  }
  const minScenes=Math.ceil(brief.durationSeconds/180),maxScenes=Math.min(30,Math.floor(brief.durationSeconds/5));
  const recommended=clamp(Math.ceil(brief.durationSeconds/65),minScenes,maxScenes);
  const outline=await draft(writer,request,'ordered plot outline',
    z.object({beats:z.array(BeatSchema).min(minScenes).max(maxScenes)}).strict(),
    'Create the chronological plot outline from the fixed foundation. Each beat must be a distinct chronological event with a new discovery, decision or consequence, not a rephrasing. Each beat must contain a short title, one very concise specific event (one short sentence, ideally 5–15 words) and suggested durationSeconds. Use '+minScenes+' to '+maxScenes+' scenes (around '+recommended+' unless the creator specifies another feasible count). Preserve any explicitly specified scene timings. End with the foundation resolution. Target '+brief.durationSeconds+' seconds in total. Do not put detailed treatment, dialogue or repeated exposition in beats.',
    foundation,Math.min(3800,Math.max(1400,recommended*150+600)),value=>requireHindi(brief.language,value.beats.map(b=>b.beat).join(' ')));
  const timings=allocatePlotDurations(brief.durationSeconds,outline.beats.map(beat=>beat.durationSeconds));
  const plan=outline.beats.map((beat,i)=>({...beat,id:'SC'+String(i+1).padStart(3,'0'),durationSeconds:timings[i]}));
  const scenes:Story['scenes']=[];
  // Bounded batches preserve a long episode's order without requesting the
  // entire treatment back from the model in one JSON response.
  const expand=async(start:number,end:number):Promise<void>=>{
    const selected=plan.slice(start,end);
    const schema=z.object({scenes:z.array(DetailSchema).length(selected.length)}).strict();
    const instructions='Expand ONLY the listed target beats into concrete plot scenes. Return exactly their IDs in the given order; do not change the timeline, names, ending, clues or world rules. Give each event a narrative paragraph (at most 500 characters), including cause and consequence, vivid story actions and relevant clues; avoid summarizing the rest of the episode. Purpose states what this scene accomplishes, emotion is brief. No title/duration fields: those are fixed by the application.';
    try{
      const value=await draft(writer,request,'plot scenes '+selected[0].id+'–'+selected[selected.length-1].id,schema,instructions,
        {foundation,previous:scenes.at(-1)?{id:scenes.at(-1)!.id,event:scenes.at(-1)!.event}:null,
          precedingBeat:plan[start-1]??null,targetBeats:selected,followingBeat:plan[end]??null},
        Math.min(2800,Math.max(1000,selected.length*650)),value=>{
          if(value.scenes.some((scene,i)=>scene.id!==selected[i].id))throw new Error('Return exactly the listed scene IDs in their given order.');
          requireHindi(brief.language,value.scenes.map(s=>s.event).join(' '));
        });
      value.scenes.forEach((scene,i)=>scenes.push({...scene,title:selected[i].title,durationSeconds:selected[i].durationSeconds}));
    }catch(error){
      // A completed but invalid multi-scene response can be retried as smaller
      // independent parts. Provider/network errors must propagate untouched.
      if(!(error instanceof StoryDraftValidationError)||selected.length===1)throw error;
      const middle=start+Math.floor(selected.length/2);
      await expand(start,middle);await expand(middle,end);
    }
  };
  for(let offset=0;offset<plan.length;offset+=4)await expand(offset,Math.min(offset+4,plan.length));
  const story=StorySchema.parse({
    title:foundation.title,logline:foundation.logline,ending:foundation.ending,rules:foundation.rules,clues:foundation.clues,
    treatment:[foundation.synopsis,...scenes.map(s=>s.event)].join('\n\n'),scenes,
  });
  validateStage('story',{story},brief,true);
  return story;
}

class StoryDraftValidationError extends BadRequestException {}
