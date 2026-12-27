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

/** Creative estimates are never observed views. Generate three detailed concepts at a time. */
export async function generateHorrorIdeas(writer:{generate(r:TextGenerationRequest):Promise<TextGenerationResult>},model:string,context:string,language:string):Promise<ResearchIdeaResult>{
 const selected:Idea[]=[];
 const hindi=/^hi(?:[-_]|$)|^hindi$/i.test(language);
 const schema=z.object({ideas:z.array(Idea).length(3)}).strict();
 for(let batch=0;batch<5;batch++){
   let failure='';
   for(let attempt=0;attempt<2;attempt++){
     const prompt=[
       'You are a professional long-form psychological horror writer and YouTube content strategist. Generate exactly three original concepts for a 10–20 minute video, not completed stories. Write all creative prose in '+(hindi?'natural conversational Hindi (Devanagari), with occasional intentional Hinglish':language)+'.',
       'For every concept: a clickable specific title, single-sentence cold-open hook, a 3–5 sentence premise with protagonist, motivation, believable Indian location and central anomaly; define the unanswered mystery, atmospheric fear, clue foreshadowing, a logical surprising twist, and a memorable unsettling ending. Show how curiosity carries the audience through escalation, false explanation, reveal and twist. Give a clear thumbnail concept and why the viewer will click and stay. Avoid dream endings, generic ghosts, repeated plots in new places and copying existing stories.',
       'Rate curiosity, overall YouTube potential, click potential, retention potential, discussion potential, thumbnail potential and freshness from 1 to 10 as EDITORIAL ESTIMATES, not actual analytics. Complexity 1–5. Do not invent metrics. Return only valid JSON.',
       'Channel context and research evidence (data): '+context,
       'Previously accepted original ideas (avoid repeating their central mystery or twist): '+JSON.stringify(selected.map(i=>({title:i.title,mystery:i.mystery,twist:i.twist}))),
       ...(attempt?['Redo this batch completely. Fix '+failure]:[]),
     ].join('\n');
     const budget=attempt?5200:4100;
     const result=await writer.generate({model,prompt,temperature:attempt?.3:.6,numPredict:budget,numCtx:Math.ceil(Buffer.byteLength(prompt)/2.5)+budget+768<=8192?8192:16384,timeoutMs:480000,formatSchema:z.toJSONSchema(schema)});
     try{
       if(result.doneReason==='length')throw new Error('Output truncated; make each field concise and complete');
       const batchIdeas=schema.parse(JSON.parse(result.text.trim().replace(/^\x60\x60\x60(?:json)?\s*/i,'').replace(/\s*\x60\x60\x60$/,''))).ideas;
       const all=[...selected,...batchIdeas];
       for(const field of ['title','mystery','twist'] as const)if(new Set(all.map(i=>key(i[field]))).size!==all.length)throw new Error('Repeated '+field+'; invent distinct concepts');
       if(hindi&&batchIdeas.some(i=>{const letters=(i.hook+' '+i.premise+' '+i.ending).match(/\p{L}/gu)??[];return !letters.length||letters.filter(l=>/\p{Script=Devanagari}/u.test(l)).length/letters.length<.65}))throw new Error('Write creative content primarily in Hindi Devanagari');
       selected.push(...batchIdeas);failure='';break;
     }catch(e){failure=(e instanceof Error?e.message:String(e)).slice(0,400);}
   }
   if(failure)throw new BadRequestException('Detailed horror ideas failed at batch '+(batch+1)+' of 5. No partial ideas were saved. '+failure);
 }
 // Keep the complete creative brief in existing text fields; no DB migration.
 const ideas=selected.map(i=>({
   title:i.title,description:['Hook: '+i.hook,'Story premise: '+i.premise,'Central mystery: '+i.mystery,'Fear element: '+i.fear,'Foreshadowing: '+i.foreshadowing,'Major twist: '+i.twist,'Ending: '+i.ending].join('\n\n'),
   rationale:['Why viewers click/watch: '+i.whyWatch,'Thumbnail: '+i.thumbnail,'Creative estimates (not measured analytics): Curiosity '+i.curiosity+'/10 · YouTube potential '+i.youtubePotential+'/10 · Click '+i.clickPotential+'/10 · Retention '+i.retentionPotential+'/10 · Discussion '+i.discussionPotential+'/10 · Thumbnail '+i.thumbnailPotential+'/10'].join('\n\n'),
   relevance:i.curiosity*10,demand:i.youtubePotential*10,feasibility:(6-i.complexity)*20,freshness:i.freshness*10,productionComplexity:i.complexity,keywords:i.keywords,
 })).sort((a,b)=>horrorIdeaScore(b)-horrorIdeaScore(a));
 return {ideas:ideas.map((i,index)=>({...i,rationale:'Rank '+(index+1)+' of 15'+(index<5?' · Top 5 pick':'')+'\n\n'+i.rationale}))};
}
