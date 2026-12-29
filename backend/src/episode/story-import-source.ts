import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import { Content, ContentSchema, StorySchema, validateStage, Brief } from './episode.schema';
import { ManuscriptPart, wordCount, nameKey } from './manuscript';

const invalid=(message:string):never=>{throw new BadRequestException(message)};
export const MAX_SOURCE_LENGTH=120_000;
export const ImportOptionsSchema=z.object({
  genre:z.string().trim().min(1).max(100),style:z.string().trim().min(1).max(500),
  visualMode:z.enum(['cinematic','layered-2d']), mode:z.enum(['automatic','guided']),
  speakerLabels:z.boolean().default(false),
}).strict();
export const SourceSchema=z.object({
  format:z.enum(['manuscript','package']),
  text:z.string().max(MAX_SOURCE_LENGTH).optional(),
  package:ContentSchema.optional(),
  files:z.array(z.string().max(255)).min(1).max(5),
}).strict().superRefine((v,ctx)=>{
  if(v.format==='manuscript'?(!v.text?.trim()||!!v.package?.story||!!v.package?.screenplay||!!v.package?.shots):(!v.package?.story||v.text!==undefined))
    ctx.addIssue({code:'custom',message:'Supply a manuscript or a structured package containing a story'});
});
export type ImportSource=z.infer<typeof SourceSchema>;
export type Segment={id:string;durationSeconds:number;manuscript:ManuscriptPart[]};

/** Explicit [Name] or Name: labels are parsed only when the creator selects labelled script mode.
 * Unlabelled prose is spoken verbatim; no model is allowed to remove or paraphrase it. */
export function splitManuscript(text:string,labels=false):Segment[]{
  if(!text.trim()||text.length>MAX_SOURCE_LENGTH||/\uFFFD|[\x00-\x08\x0b\x0c\x0e-\x1f]/u.test(text))invalid('Provide readable text within the manuscript limit.');
  const parts:ManuscriptPart[]=[];
  let speaker='narrator';
  for(const line of text.split(/\r?\n/u)){
    if(!line.trim())continue;
    const tag=labels?line.match(/^\s*(?:\[([^\]\n]{1,150})\]\s*:?|([\p{L}][\p{L}\p{M} .'-]{0,79}):)\s*(.*)$/u):null;
    if(tag){const name=(tag[1]??tag[2]).trim();speaker=['narrator','narration','वाचक','कथावाचक','नरेटर'].includes(nameKey(name))?'narrator':name;if(!tag[3].trim())continue;}
    const spoken=(tag?tag[3]:line).trim();
    if(spoken)parts.push({speaker,text:spoken});
  }
  const count=parts.reduce((n,p)=>n+wordCount(p.text),0);
  if(count<16||count>3060)invalid('Use a complete manuscript of 16–3060 spoken words (up to about 30 minutes). Split longer manuscripts into separate episodes.');
  // Divide into bounded contiguous groups, not arbitrary generated summaries. Prefer original line/sentence
  // boundaries where possible. Recombine adjacent fragments from the same speaker inside each segment.
  const tokens=parts.flatMap(p=>p.text.split(/\s+/u).map(text=>({speaker:p.speaker,text})));
  const sceneCount=Math.ceil(count/115);
  const groups:Segment[]=[];let cursor=0;
  for(let i=0;i<sceneCount;i++){
    const remaining=sceneCount-i,ideal=Math.round((tokens.length-cursor)/remaining);
    let end=remaining===1?tokens.length:cursor+ideal;
    if(remaining>1)for(let j=end;j>=Math.max(cursor+20,end-12);j--)if(/[।.!?]["”’']?$/u.test(tokens[j-1].text)){end=j;break}
    const manuscript:ManuscriptPart[]=[];
    for(const token of tokens.slice(cursor,end)){
      const prior=manuscript.at(-1);
      if(prior?.speaker===token.speaker&&prior.text.length+token.text.length+1<=3000)prior.text+=' '+token.text;
      else manuscript.push({...token});
    }
    if(manuscript.length>40||manuscript.some(p=>p.text.length>3000))invalid('Too many dialogue changes or an oversized word in one scene. Use the structured JSON import with explicit scene boundaries.');
    groups.push({id:'SCN'+String(i+1).padStart(3,'0'),durationSeconds:Math.max(sceneCount===1?15:5,Math.round((end-cursor)/1.7)),manuscript});
    cursor=end;
  }
  const duration=groups.reduce((n,s)=>n+s.durationSeconds,0);
  if(duration<15||duration>1800)invalid('Estimated runtime must be between 15 seconds and 30 minutes. Adjust the manuscript or split it into episodes.');
  return groups;
}

/** JSON can be a StorySchema object, a complete ContentSchema object, or supplemental stage objects. */
export function mergePackages(values:unknown[],requireStory=true):Content{
  const merged:Record<string,unknown>={};
  for(const value of values){
    const story=StorySchema.safeParse(value);
    const parsed=ContentSchema.safeParse(value);
    const stages=story.success?{story:story.data}:parsed.success?parsed.data:invalid('JSON must contain a valid story or production-stage object.');
    for(const [key,data] of Object.entries(stages)){
      if(data===undefined)continue;
      if(key in merged)invalid('Multiple JSON files supplied the same stage: '+key);
      merged[key]=data;
    }
  }
  const result=ContentSchema.parse(merged);
  if(requireStory&&!result.story)invalid('A structured production package needs a story containing the original manuscript.');
  return result;
}
export function validatePackage(content:Content,brief:Brief){
  if(!content.story)invalid('A structured package needs a story.');
  validateStage('story',content,brief,true);
  // Validate stages that are already fully specified, without inventing missing dependencies.
  if(content.characters)validateStage('characters',content,brief,false);
  if(content.environments)validateStage('environments',content,brief,true);
  if(content.screenplay&&content.characters&&content.environments)validateStage('screenplay',content,brief,false);
  if(content.shots&&content.screenplay&&content.characters&&content.environments)validateStage('shots',content,brief,false);
}
