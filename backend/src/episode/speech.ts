import { z } from 'zod';
import { ParlerSpeakers,EmotionSchema,PaceSchema } from './voice-direction';
export const VoiceModelSchema=z.enum(['default','hi_IN-rohan-medium','hi_IN-pratham-medium','hi_IN-priyamvada-medium',...ParlerSpeakers]);
export const SpeechSchema=z.array(z.object({speaker:z.string().min(1),text:z.string().min(1),voiceModel:VoiceModelSchema.optional(),emotion:EmotionSchema.optional(),pace:PaceSchema.optional(),spokenText:z.string().max(5000).optional()})).max(50);
export type SpeechPart=z.infer<typeof SpeechSchema>[number];
export type VoiceModel=z.infer<typeof VoiceModelSchema>;
const words=(text:string)=>text.normalize('NFC').trim().split(/\s+/u).filter(Boolean);
/** Preserve each approved spoken word and its speaker while splitting at shot boundaries. */
export function assignSpeech(parts:SpeechPart[],shotTexts:string[]):SpeechPart[][]{
  const stream=parts.flatMap((part,i)=>words(part.text).map(word=>({word,part,i})));
  let cursor=0;
  return shotTexts.map((text,index)=>{
    const target=words(text), slice=stream.slice(cursor,cursor+target.length);
    if(slice.map(s=>s.word).join(' ')!==target.join(' '))throw new Error('Shot text must preserve approved narration and dialogue word boundaries');
    cursor+=target.length;
    if(index===shotTexts.length-1&&cursor!==stream.length)throw new Error('Shot text does not contain the complete approved dialogue');
    const segments:Array<SpeechPart&{index:number}>=[];
    for(const token of slice){
      const previous=segments[segments.length-1];
      if(previous?.index===token.i)previous.text+=' '+token.word;
      else segments.push({...token.part,text:token.word,index:token.i});
    }
    return segments.map(({index:_i,...s})=>s);
  });
}
