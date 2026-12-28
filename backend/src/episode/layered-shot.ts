import { z } from 'zod';

export const VisualModeSchema = z.enum(['cinematic','layered-2d']);
export const AtmosphereSchema=z.enum(['none','fog','rain','dust','uneasy-light','night']);
export type Atmosphere=z.infer<typeof AtmosphereSchema>;
/** Conservative, deterministic direction; an editor can explicitly select none. */
export function directAtmosphere(text:string):Atmosphere {
  if (/rain|storm|downpour|बारिश|बरसात/i.test(text)) return 'rain';
  if (/fog|mist|धुंध|कोहरा/i.test(text)) return 'fog';
  if (/dust|abandoned|ruin|धूल|खंडहर/i.test(text)) return 'dust';
  if (/flicker|electric|suspense|fear|horror|डर|भय/i.test(text)) return 'uneasy-light';
  if (/night|dark|रात|अंधेरा/i.test(text)) return 'night';
  return 'none';
}
export const SpriteViewSchema=z.enum(['base','fear','anger','profile','back','seated','speaking','blink']);
export const spriteReferenceKey=(id:string,view?:string)=>'character:'+id+(view&&view!=='base'?':'+view:'');
export const LayerLayoutSchema = z.object({
  characterId:z.string(), view:SpriteViewSchema.optional(), lipSync:z.enum(['off','amplitude']).optional(), blink:z.enum(['off','sprite']).optional(), x:z.number().min(0.1).max(0.9), bottom:z.number().min(0.4).max(2.2),
  height:z.number().min(0.15).max(2.2), motion:z.enum(['still','breathe','slide-left','slide-right','lean-in','recoil']),
}).strict();
export const LayerLayoutsSchema = z.array(LayerLayoutSchema).max(3);
const reference = z.object({path:z.string().min(1),sha256:z.string().regex(/^[a-f0-9]{64}$/)});
export const LayeredPlanSchema = z.object({
  background:reference, layers:z.array(LayerLayoutSchema.extend({reference,speakingReference:reference.optional(),blinkingReference:reference.optional()})).max(3),
  atmosphere:AtmosphereSchema.optional(),
  camera:z.enum(['static','slow-push','slow-pull','pan-left','pan-right']),
  width:z.union([z.literal(960),z.literal(540)]),height:z.union([z.literal(540),z.literal(960)]),
  fps:z.literal(24),durationSeconds:z.number().int().min(1).max(30),
}).strict().refine(p=>p.width!==p.height&&p.layers.every(l=>(l.lipSync!=='amplitude'||!!l.speakingReference)&&(l.blink!=='sprite'||!!l.blinkingReference)),'Invalid canvas or missing speaking sprite');
export type LayeredPlan = z.infer<typeof LayeredPlanSchema>;
export function defaultLayouts(ids:string[],framing:string):z.infer<typeof LayerLayoutsSchema>{
  return ids.map((characterId,i)=>({characterId,view:'base',lipSync:'off',x:(i+1)/(ids.length+1),bottom:framing==='close-up'?2:framing==='medium'?1.38:0.94,
    height:framing==='close-up'?2:framing==='medium'?1.42:0.64,motion:'breathe'}));
}
export function validateLayouts(ids:string[],layouts:z.infer<typeof LayerLayoutsSchema>){
  if(ids.length>3||layouts.length!==ids.length||new Set(layouts.map(l=>l.characterId)).size!==ids.length||
     layouts.some(l=>!ids.includes(l.characterId)||['speaking','blink'].includes(l.view??'')||((l.lipSync==='amplitude'||l.blink==='sprite')&&l.view&&l.view!=='base')))throw new Error('2D shots support up to three distinct characters; include exactly one layer for each visible character. Mouth animation and blinking require the base pose plus matching approved variant sprites.');
}

export const LayeredAudioSchema=z.object({path:z.string().min(1),sha256:z.string().regex(/^[a-f0-9]{64}$/),segments:z.array(z.object({speaker:z.string(),durationSeconds:z.number().positive().max(60)})).min(1).max(50)}).strict();
export type LayeredAudio=z.infer<typeof LayeredAudioSchema>;
