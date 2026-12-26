import { z } from 'zod';
export const VoiceProviderSchema=z.enum(['espeak-ng','piper','indic-parler']);
export const EmotionSchema=z.enum(['neutral','suspense','fear','anger','sadness','calm','excited']);
export const PaceSchema=z.enum(['slow','normal','fast']);
export const ParlerSpeakers=['parler-rohit','parler-divya','parler-aman','parler-rani'] as const;
export const VoiceDirectionSchema=z.object({emotion:EmotionSchema.optional(),pace:PaceSchema.optional()});
export const StudioVoiceSchema=z.object({
  provider:VoiceProviderSchema, narrator:z.enum(['default','hi_IN-rohan-medium','hi_IN-pratham-medium','hi_IN-priyamvada-medium',...ParlerSpeakers]),
  emotion:EmotionSchema,pace:PaceSchema,
  pronunciations:z.array(z.object({original:z.string().trim().min(1).max(80),spoken:z.string().trim().min(1).max(100)}).strict()).max(30).optional(),
}).strict().refine(v=>v.provider==='indic-parler'?ParlerSpeakers.some(p=>p===v.narrator):v.provider==='piper'? !v.narrator.startsWith('parler-'):v.narrator==='default','Narrator must match provider');
export type StudioVoice=z.infer<typeof StudioVoiceSchema>;
export function pronunciation(text:string,rules:StudioVoice['pronunciations']){
  // Exact literal substitutions; do not interpret regular expressions or recursively replace.
  if(!rules?.length)return text;
  const sorted=[...rules].sort((a,b)=>b.original.length-a.original.length);
  let result='',i=0;
  while(i<text.length){const rule=sorted.find(r=>text.startsWith(r.original,i));if(rule){result+=rule.spoken;i+=rule.original.length}else result+=text[i++]}
  return result;
}
