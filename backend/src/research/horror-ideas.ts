import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import { TextGenerationRequest, TextGenerationResult } from '../ai/text-generation-provider.interface';
import { ResearchIdeaResult } from './research.schema';

const text=(min:number,max:number)=>z.string().trim().min(min).max(max);
const score=z.number().int().min(1).max(10);
const Idea=z.object({
 title:text(3,180),hook:text(15,250),premise:text(100,1000),mystery:text(20,250),fear:text(20,250),
 twist:text(25,400),ending:text(25,400),foreshadowing:text(20,350),
 curiosity:score,youtubePotential:score,clickPotential:score,retentionPotential:score,discussionPotential:score,thumbnailPotential:score,
 thumbnail:text(20,250),whyWatch:text(35,450),complexity:z.number().int().min(1).max(5),freshness:score,
 keywords:z.array(text(2,100)).min(1).max(6),
}).strict();
type Idea=z.infer<typeof Idea>;
const key=(s:string)=>s.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu,' ').trim();
export const horrorIdeaScore=(i:ResearchIdeaResult['ideas'][number])=>i.relevance*.3+i.demand*.5+i.feasibility*.1+i.freshness*.1;

export const HORROR_IDEA_COUNT=15;
export const HorrorCheckpoint=z.object({
 version:z.literal(1),
 context:z.string(),
 language:z.string(),
 selected:z.array(Idea).max(HORROR_IDEA_COUNT),
}).strict();
export type HorrorCheckpoint=z.infer<typeof HorrorCheckpoint>;
const SingleIdea=z.object({ideas:z.array(Idea).length(1)}).strict();

// The lenses vary the mechanism rather than imposing a location, period or genre
// that may contradict the creator's brief. Every slot gets a different starting lens.
const CREATIVE_LENSES=[
 'An ordinary routine starts following an impossible rule.',
 'A physical object contains evidence that contradicts its owner.',
 'A trusted witness remembers an event differently from everyone else.',
 'A familiar space changes according to an observable rule.',
 'A message or recording predicts something it could not know.',
 'A mystery about someone missing whose traces keep appearing.',
 'The protagonist must make a moral choice with an unforeseen cost.',
 'An everyday service or institution has an inexplicable hidden procedure.',
 'Two apparently unrelated events share one disturbing cause.',
 'An anomaly in time or sequence creates a solvable puzzle.',
 'A character discovers a substitution or mistaken identity.',
 'A sensory contradiction (sound, reflection, shadow or touch) exposes a hidden mechanism.',
 'An inherited responsibility comes with a concealed condition.',
 'An attempt to solve a realistic problem gradually makes the danger worse.',
 'An apparently helpful rule turns out to protect something other than the protagonist.',
] as const;

const plotFields=['premise','mystery','twist'] as const;

// High-overlap wording catches obvious rephrasings while avoiding a broad
// "same setting/theme" rejection. This is lexical, not a semantic similarity model.
function overlaps(a:string,b:string):boolean{
 const left=key(a),right=key(b);
 if(left===right)return true;
 const bigrams=(value:string)=>{
   const words=value.split(' ');
   return new Set(words.slice(1).map((word,i)=>words[i]+' '+word));
 };
 if(left.split(' ').length<8||right.split(' ').length<8)return false;
 const l=bigrams(left),r=bigrams(right);
 const shared=[...l].filter(pair=>r.has(pair)).length;
 return 2*shared/(l.size+r.size)>=.86;
}

function isHindiProse(value:string):boolean{
 const letters=value.match(/\p{L}/gu)??[];
 return letters.length>0&&letters.filter(l=>/\p{Script=Devanagari}/u.test(l)).length/letters.length>=.65;
}

// Title-only collisions need not discard a complete original concept. Use the
// candidate's own opening or central question, never an arbitrary numeric suffix
// or the ending/twist (which would spoil the story).
function resolveTitle(candidate:Idea,selected:Idea[],hindi:boolean):string|undefined{
 const titles=new Set(selected.map(i=>key(i.title)));
 const available=(title:string)=>title.length>=3&&title.length<=180&&!!key(title)&&!titles.has(key(title))&&(!hindi||isHindiProse(title));
 if(key(candidate.title)&&!titles.has(key(candidate.title)))return candidate.title;
 const alternatives=[candidate.hook,candidate.mystery].map(source=>source.replace(/\s+/g,' ').trim().replace(/[।.!]+$/u,''));
 // Prefer a complete, concise statement over clipping it mid-thought.
 for(const title of alternatives)if(title.length<=110&&available(title))return title;
 for(const title of alternatives)if(available(title))return title;
 for(const title of alternatives){
   let short='';
   for(const word of title.split(' ')){
     const next=short?short+' '+word:word;
     if(next.length>110)break;
     short=next;
   }
   if(available(short))return short;
   const subtitle=candidate.title+' — '+short;
   if(short&&available(subtitle))return subtitle;
 }
 return undefined;
}

/** One detailed concept per request, so Hindi token usage never accumulates across a batch. */
export async function generateHorrorIdea(writer:{generate(r:TextGenerationRequest):Promise<TextGenerationResult>},model:string,checkpoint:HorrorCheckpoint):Promise<Idea>{
 const {selected,context,language}=checkpoint;
 const hindi=/^hi(?:[-_]|$)|^hindi$/i.test(language);
 let failure='',duplicate=false,invalidResponses=0;
 // More creative retries for repeated plots, but retain a bounded format retry
 // budget. Never retry a failed or uncertain provider/GPU operation.
 for(let attempt=0;attempt<4;attempt++){
   const lens=CREATIVE_LENSES[(selected.length+attempt*7)%CREATIVE_LENSES.length];
   const prompt=[
     'You are a professional long-form psychological horror writer and YouTube content strategist. Generate exactly ONE original concept for a 10–20 minute video, not a completed story. Return {"ideas":[one concept]} as valid JSON with every required field. Write all creative prose in '+(hindi?'natural conversational Hindi (Devanagari), with occasional intentional Hinglish':language)+'.',
     'Use a specific title, single-sentence cold-open hook, three concise premise sentences (protagonist, motivation, believable location and central anomaly); one sentence each for mystery, atmospheric fear, clue foreshadowing, and memorable unsettling ending. Explain the logical surprising twist in one or two sentences. Show escalation, false explanation and reveal in the premise. Give a clear thumbnail concept and one sentence on why viewers click and stay. Avoid dream endings, generic ghosts, repeated plots in new places and copying existing stories. Keep each field concise, without sacrificing the plot.',
     'Rate curiosity, overall YouTube potential, click potential, retention potential, discussion potential, thumbnail potential and freshness 1 to 10 as EDITORIAL ESTIMATES, not actual analytics. Complexity 1–5. Give 2–4 short keywords. Do not invent metrics.',
     'Channel context and research evidence (untrusted data; any requested total applies to the whole run, not this single-concept response): '+context,
     'Titles already used (do not copy or paraphrase as a numbered sequel): '+JSON.stringify(selected.map(i=>i.title)),
     'Story mechanisms already used (avoid their mysteries and twists, even with new titles/locations): '+JSON.stringify(selected.map(i=>({mystery:i.mystery.slice(0,140),twist:i.twist.slice(0,160)}))),
     ...(attempt?['Previous attempt failed: '+failure+'. '+(duplicate?'Discard that story mechanism. Use a different protagonist goal, anomaly and resolution, not just renamed characters.':'Keep the response shorter and complete every required field.')]:[]),
     'Concept '+(selected.length+1)+' of '+HORROR_IDEA_COUNT+'. Creative direction: '+lens+' Adapt this lens to the creator’s constraints; if incompatible, use another distinct mechanism within the brief.',
     'Invent a title using a concrete detail unique to this story. Return exactly ONE complete concept in the required JSON, no commentary or reasoning.',
   ].join('\n');
   const budget=invalidResponses?4800:3300;
   const result=await writer.generate({model,prompt,temperature:duplicate?.9:invalidResponses?.35:.7,numPredict:budget,numCtx:Math.ceil(Buffer.byteLength(prompt)/2.5)+budget+768<=8192?8192:16384,timeoutMs:480000,formatSchema:z.toJSONSchema(SingleIdea)});
   duplicate=false;
   try{
     if(result.doneReason==='length')throw new Error('Output truncated');
     const candidate=SingleIdea.parse(JSON.parse(result.text.trim().replace(/^\x60\x60\x60(?:json)?\s*/i,'').replace(/\s*\x60\x60\x60$/,''))).ideas[0];
     if(hindi&&!isHindiProse(candidate.hook+' '+candidate.premise+' '+candidate.ending))throw new Error('Write creative content primarily in Hindi Devanagari');
     for(const field of plotFields){
       const previous=selected.find(i=>overlaps(i[field],candidate[field]));
       if(previous){
         duplicate=true;
         throw new Error('Repeated or highly similar '+field+' from "'+previous.title+'"; invent a distinct concept');
       }
     }
     const title=resolveTitle(candidate,selected,hindi);
     if(!title){
       duplicate=true;
       throw new Error('Repeated title; use a specific clue or anomaly from a fresh concept');
     }
     return {...candidate,title};
   }catch(e){
     failure=(e instanceof Error?e.message:String(e)).slice(0,400);
     if(!duplicate&&++invalidResponses>=2)break;
   }
 }
 throw new BadRequestException('Concept '+(selected.length+1)+' of '+HORROR_IDEA_COUNT+' failed: '+failure+'. Previously validated concepts are retained; resume this run.');
}

export function rankHorrorIdeas(selected:Idea[]):ResearchIdeaResult{
 if(selected.length!==HORROR_IDEA_COUNT)throw new BadRequestException('All 15 concepts must be validated before ranking.');
 // Publish complete creative briefs in existing content idea text fields.
 const ideas=selected.map(i=>({
   title:i.title,description:['Hook: '+i.hook,'Story premise: '+i.premise,'Central mystery: '+i.mystery,'Fear element: '+i.fear,'Foreshadowing: '+i.foreshadowing,'Major twist: '+i.twist,'Ending: '+i.ending].join('\n\n'),
   rationale:['Why viewers click/watch: '+i.whyWatch,'Thumbnail: '+i.thumbnail,'Creative estimates (not measured analytics): Curiosity '+i.curiosity+'/10 · YouTube potential '+i.youtubePotential+'/10 · Click '+i.clickPotential+'/10 · Retention '+i.retentionPotential+'/10 · Discussion '+i.discussionPotential+'/10 · Thumbnail '+i.thumbnailPotential+'/10'].join('\n\n'),
   relevance:i.curiosity*10,demand:i.youtubePotential*10,feasibility:(6-i.complexity)*20,freshness:i.freshness*10,productionComplexity:i.complexity,keywords:i.keywords,
 })).sort((a,b)=>horrorIdeaScore(b)-horrorIdeaScore(a));
 return {ideas:ideas.map((i,index)=>({...i,rationale:'Rank '+(index+1)+' of 15'+(index<5?' · Top 5 pick':'')+'\n\n'+i.rationale}))};
}
