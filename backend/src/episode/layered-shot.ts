import { z } from 'zod';

export const VisualModeSchema = z.enum(['cinematic','layered-2d']);
export const SpriteViewSchema=z.enum(['base','fear','anger','profile','back','seated','speaking']);
export const spriteReferenceKey=(id:string,view?:string)=>'character:'+id+(view&&view!=='base'?':'+view:'');
export const LayerLayoutSchema = z.object({
  characterId:z.string(), view:SpriteViewSchema.optional(), lipSync:z.enum(['off','amplitude']).optional(), x:z.number().min(0.1).max(0.9), bottom:z.number().min(0.4).max(2.2),
  height:z.number().min(0.15).max(2.2), motion:z.enum(['still','breathe','slide-left','slide-right']),
}).strict();
export const LayerLayoutsSchema = z.array(LayerLayoutSchema).max(3);
const reference = z.object({path:z.string().min(1),sha256:z.string().regex(/^[a-f0-9]{64}$/)});
export const LayeredPlanSchema = z.object({
  background:reference, layers:z.array(LayerLayoutSchema.extend({reference,speakingReference:reference.optional()})).max(3),
  camera:z.enum(['static','slow-push','slow-pull','pan-left','pan-right']),
  width:z.union([z.literal(960),z.literal(540)]),height:z.union([z.literal(540),z.literal(960)]),
  fps:z.literal(24),durationSeconds:z.number().int().min(1).max(30),
}).strict().refine(p=>p.width!==p.height&&p.layers.every(l=>l.lipSync!=='amplitude'||!!l.speakingReference),'Invalid canvas or missing speaking sprite');
export type LayeredPlan = z.infer<typeof LayeredPlanSchema>;
export function defaultLayouts(ids:string[],framing:string):z.infer<typeof LayerLayoutsSchema>{
  return ids.map((characterId,i)=>({characterId,view:'base',lipSync:'off',x:(i+1)/(ids.length+1),bottom:framing==='close-up'?2:framing==='medium'?1.38:0.94,
    height:framing==='close-up'?2:framing==='medium'?1.42:0.64,motion:'breathe'}));
}
export function validateLayouts(ids:string[],layouts:z.infer<typeof LayerLayoutsSchema>){
  if(ids.length>3||layouts.length!==ids.length||new Set(layouts.map(l=>l.characterId)).size!==ids.length||
     layouts.some(l=>!ids.includes(l.characterId)||l.view==='speaking'||(l.lipSync==='amplitude'&&l.view&&l.view!=='base')))throw new Error('2D shots support up to three distinct characters; include exactly one layer for each visible character. Mouth animation uses the base pose plus an approved speaking sprite.');
}

export const LayeredAudioSchema=z.object({path:z.string().min(1),sha256:z.string().regex(/^[a-f0-9]{64}$/),segments:z.array(z.object({speaker:z.string(),durationSeconds:z.number().positive().max(60)})).min(1).max(50)}).strict();
export type LayeredAudio=z.infer<typeof LayeredAudioSchema>;
