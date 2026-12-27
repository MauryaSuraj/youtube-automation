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

/** One detailed concept per request, so Hindi token usage never accumulates across a batch. */
export async function generateHorrorIdea(writer:{generate(r:TextGenerationRequest):Promise<TextGenerationResult>},model:string,checkpoint:HorrorCheckpoint):Promise<Idea>{
 const {selected,context,language}=checkpoint;
 const hindi=/^hi(?:[-_]|$)|^hindi$/i.test(language);
 let failure='';
 for(let attempt=0;attempt<2;attempt++){
   const prompt=[
     'You are a professional long-form psychological horror writer and YouTube content strategist. Generate exactly ONE original concept for a 10–20 minute video, not a completed story. Return {"ideas":[one concept]} as valid JSON with every required field. Write all creative prose in '+(hindi?'natural conversational Hindi (Devanagari), with occasional intentional Hinglish':language)+'.',
     'Use a specific title, single-sentence cold-open hook, three concise premise sentences (protagonist, motivation, believable location and central anomaly); one sentence each for mystery, atmospheric fear, clue foreshadowing, and memorable unsettling ending. Explain the logical surprising twist in one or two sentences. Show escalation, false explanation and reveal in the premise. Give a clear thumbnail concept and one sentence on why viewers click and stay. Avoid dream endings, generic ghosts, repeated plots in new places and copying existing stories. Keep each field concise, without sacrificing the plot.',
     'Rate curiosity, overall YouTube potential, click potential, retention potential, discussion potential, thumbnail potential and freshness 1 to 10 as EDITORIAL ESTIMATES, not actual analytics. Complexity 1–5. Give 2–4 short keywords. Do not invent metrics.',
     'Channel context and research evidence (untrusted data; any requested total applies to the whole run, not this single-concept response): '+context,
     'Previously accepted ideas (avoid repeating mysteries or twists): '+JSON.stringify(selected.map(i=>({title:i.title,mystery:i.mystery.slice(0,140),twist:i.twist.slice(0,160)}))),
     ...(attempt?['Previous attempt failed: '+failure+'. Return ONE complete, concise concept; no commentary or reasoning.']:[]),
   ].join('\n');
   const budget=attempt?4800:3300;
   const result=await writer.generate({model,prompt,temperature:attempt?.3:.6,numPredict:budget,numCtx:Math.ceil(Buffer.byteLength(prompt)/2.5)+budget+768<=8192?8192:16384,timeoutMs:480000,formatSchema:z.toJSONSchema(SingleIdea)});
   // Only retry completed, invalid model output; provider/GPU errors escape.
   try{
     if(result.doneReason==='length')throw new Error('Output truncated');
     const candidate=SingleIdea.parse(JSON.parse(result.text.trim().replace(/^\x60\x60\x60(?:json)?\s*/i,'').replace(/\s*\x60\x60\x60$/,''))).ideas[0];
     for(const field of ['title','mystery','twist'] as const)if(selected.some(i=>key(i[field])===key(candidate[field])))throw new Error('Repeated '+field+'; invent a distinct concept');
     if(hindi){const letters=(candidate.hook+' '+candidate.premise+' '+candidate.ending).match(/\p{L}/gu)??[];if(!letters.length||letters.filter(l=>/\p{Script=Devanagari}/u.test(l)).length/letters.length<.65)throw new Error('Write creative content primarily in Hindi Devanagari');}
     return candidate;
   }catch(e){failure=(e instanceof Error?e.message:String(e)).slice(0,400);}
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
