import { z } from 'zod';
export const TemplateSetting = z.enum(['meadow','snow','sunset']);
export const TemplateProp = z.enum(['apple','star','gift']);
export const TemplateAction = z.enum(['discover','approach','struggle','help','share','celebrate']);
export const TemplateShotSchema=z.object({setting:TemplateSetting,prop:TemplateProp,action:TemplateAction,durationSeconds:z.number().int().min(3).max(5)}).strict();
export type TemplateShot=z.infer<typeof TemplateShotSchema>;
export const TemplatePlanSchema=z.object({
  title:z.string().trim().min(3).max(200),summary:z.string().trim().min(10).max(1000),
  setting:TemplateSetting,prop:TemplateProp,
  scenes:z.array(z.object({action:TemplateAction,durationSeconds:z.number().int().min(3).max(5)}).strict()).length(6),
}).strict().refine(p=>p.scenes.every((s,i)=>s.action===TemplateAction.options[i]),'Use discover, approach, struggle, help, share, celebrate in order');
export function encodeTemplateShot(shot:TemplateShot){return 'template:'+shot.setting+':'+shot.prop+':'+shot.action;}
export function decodeTemplateShot(text:string|null|undefined,durationSeconds:number):TemplateShot|null{
  if(!text?.startsWith('template:'))return null;
  const [,setting,prop,action,...rest]=text.split(':');
  if(rest.length)throw new Error('Invalid template motion direction');
  return TemplateShotSchema.parse({setting,prop,action,durationSeconds});
}
const actionDescriptions:Record<TemplateShot['action'],string>={
  discover:'The little rabbit notices the object above a low ledge.',
  approach:'The rabbit hops toward the ledge and looks up.',
  struggle:'The rabbit attempts to reach the object but cannot.',
  help:'A fox pushes a small wooden step toward the rabbit.',
  share:'The rabbit rises on the step, retrieves the object and shares it with the fox.',
  celebrate:'Both friends celebrate together with the object.'
};
export function templateDescription(shot:TemplateShot){return actionDescriptions[shot.action]+' Setting: '+shot.setting+'. Object: '+shot.prop+'. Original cream rabbit and amber fox, same design in every shot.';}
