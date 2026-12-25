import {decodeTemplateShot,encodeTemplateShot,TemplatePlanSchema} from './template-story';
describe('CPU template shot contract',()=>{
 it('roundtrips only supported scenes and refuses malformed template directions',()=>{
  const shot={setting:'meadow',prop:'apple',action:'help',durationSeconds:3} as const;
  expect(decodeTemplateShot(encodeTemplateShot(shot),3)).toEqual(shot);
  expect(decodeTemplateShot('Free-form AI prompt',3)).toBeNull();
  expect(()=>decodeTemplateShot('template:other:apple:help',3)).toThrow();
 });
 it('requires all six actions in canonical story order',()=>{
  expect(TemplatePlanSchema.safeParse({title:'A little friend',summary:'A kind fox helps a rabbit find an apple.',setting:'meadow',prop:'apple',scenes:['discover','approach','struggle','help','share','celebrate'].map(action=>({action,durationSeconds:3}))}).success).toBe(true);
 });
});
