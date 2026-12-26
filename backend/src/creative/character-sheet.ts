import { BadRequestException, ConflictException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { z } from 'zod';
import { resolveStorageFile } from '../common/storage-path';
import { VoiceModelSchema } from '../episode/speech';

const field=z.string().trim().max(700).default('');
const list=z.array(z.string().trim().min(1).max(250)).max(12).default([]);
export const CharacterProfileSchema=z.object({
  role:field, age:field, gender:field, occupation:field, region:field, height:field, build:field,
  face:field, skinTone:field, eyes:field, eyebrows:field, hair:field, facialHair:field,
  identifyingFeatures:field, posture:field, hands:field,
  upperClothing:field, lowerClothing:field, footwear:field, accessories:field,
  personality:field, backstory:field, emotionalArc:field, voiceDirection:field,
  voiceModel:VoiceModelSchema.default('default'), dialect:field, visualStyle:field,
  expressions:list, poses:list, continuity:field,
}).strict();
export type CharacterProfile=z.infer<typeof CharacterProfileSchema>;

export const CHARACTER_VIEWS=[
  {key:'reference',label:'Identity portrait',prompt:'Straight-on head-and-shoulders reference portrait, centered face, neutral expression, eye-level camera',negative:'full body, side profile, back view, exaggerated expression'},
  {key:'front',label:'Full body front',prompt:'Wide full-length FRONT view, entire standing person visible from crown to soles, shoes fully inside frame, hands at sides, generous space above head and below feet',negative:'close-up, headshot, chest-up, waist-up, cropped body, cropped feet, cropped hands, facing away, side view'},
  {key:'three-quarter',label:'Three-quarter view',prompt:'Three-quarter angle portrait, face turned forty-five degrees toward camera left, both eyes visible with far eye narrower, head and shoulders',negative:'straight-on symmetric frontal portrait, pure side profile, rear view, full body'},
  {key:'profile',label:'Side profile',prompt:'Ninety-degree left-facing side profile, nose and chin silhouette, only one eye visible, head and shoulders perpendicular to camera',negative:'frontal portrait, looking into camera, both eyes visible, three-quarter angle, rear view'},
  {key:'back',label:'Full body back',prompt:'Wide full-length rear view, back of head and jacket facing camera, person faces away, entire body from crown to soles visible with shoes, relaxed arms down',negative:'visible face, front facing, looking at camera, looking over shoulder, close-up, headshot, cropped feet, waist-up'},
  {key:'fear',label:'Fear expression',prompt:'Tight head and shoulders, genuine fear, widened worried eyes, raised inner brows, tense slightly parted lips, natural human expression',negative:'blank neutral face, smile, anger, exaggerated horror face, monster, full body'},
  {key:'anger',label:'Anger expression',prompt:'Tight head and shoulders, controlled anger, narrowed intense eyes, brows drawn down, tight jaw, closed lips, natural expression',negative:'blank neutral face, smiling, fear expression, screaming, exaggerated expression, full body'},
  {key:'pose',label:'Seated pose',prompt:'Wide full-length seated person on a simple chair, hips on seat, knees bent and both shoes visible on floor, hands relaxed on thighs, whole chair and body in frame',negative:'standing, headshot, waist-up, cropped legs, cropped shoes, floating chair, kneeling'},
] as const;
export type CharacterView=typeof CHARACTER_VIEWS[number]['key'];
export const CharacterViewSchema=z.enum(['reference','front','three-quarter','profile','back','fear','anger','pose']);
const requiredFields=['age','gender','region','height','build','face','skinTone','eyes','hair','identifyingFeatures','upperClothing','lowerClothing','footwear','role','personality','voiceDirection','visualStyle'] as const;
export function missingCharacterFields(profile:CharacterProfile):string[]{
  return requiredFields.filter(key=>!profile[key].trim()||/^(not specified|unknown|unspecified)$/i.test(profile[key])).map(String);
}
export function parseCharacterProfile(value:unknown):CharacterProfile {
  const result=CharacterProfileSchema.safeParse(value??{});
  if(!result.success)throw new BadRequestException('Invalid character profile: '+result.error.issues.map(i=>i.path.join('.')+': '+i.message).join('; '));
  return result.data;
}
export function characterFields(profile:CharacterProfile){
  const p=profile;
  const visual=[p.gender,p.region,p.height,p.build,p.face,p.eyes,p.eyebrows,p.facialHair,p.identifyingFeatures,p.posture,p.hands].filter(Boolean).join('; ');
  return {ageDescription:p.age||'Not specified',appearance:visual||'Not specified',clothing:[p.upperClothing,p.lowerClothing,p.footwear,p.accessories].filter(Boolean).join('; ')||'Not specified',
    hairstyle:p.hair||'Not specified',skinTone:p.skinTone||'Not specified',personality:p.personality||'Not specified',
    voiceProfile:{direction:p.voiceDirection,model:p.voiceModel,dialect:p.dialect},expressions:p.expressions,poses:p.poses};
}
export function characterPrompt(_name:string,p:CharacterProfile,view:CharacterView,correction=''){
  const descriptor=CHARACTER_VIEWS.find(v=>v.key===view)!;
  const rear=view==='back',body=['front','back','pose'].includes(view);
  const face=rear?[]:[p.face,p.skinTone,p.eyes,p.eyebrows,p.facialHair,p.identifyingFeatures];
  const wardrobe=body?[p.upperClothing,p.lowerClothing,p.footwear,p.accessories]:[p.upperClothing,p.accessories];
  // Framing and posture go first; never let a portrait or face-description override a rear view.
  const parts=[descriptor.prompt, 'single original fictional character, one person', 'exact same wardrobe and accessories throughout this character sheet; no substitute garments', p.age,p.gender,p.region,
    ...(body?[p.height,p.build,...wardrobe]:[]),p.hair,...face,...(!body?wardrobe:[]),
    ...(body?[p.hands]:[]),p.visualStyle,
    // A specific view takes precedence over generic neutral/standing/face direction.
    ...(correction.trim()?[('Correction note: '+correction.trim()).slice(0,1000)]:[]),
    'plain neutral grey studio backdrop, soft diffuse studio lighting, sharp focus, realistic anatomy, no labels or watermark'];
  return parts.filter(Boolean).join('. ').slice(0,5000);
}
export function characterNegativePrompt(view:CharacterView){
  return CHARACTER_VIEWS.find(v=>v.key===view)!.negative+', two people, duplicate face, collage, distorted face, malformed hands, extra limbs, watermark, text, cropped head, low detail';
}
type SheetAsset={id:string;kind:string;relativePath:string;mimeType:string;metadata:unknown};
export function assetMeta(asset:Pick<SheetAsset,'metadata'>):{sha256?:string;review?:string;sourceReferenceId?:string;sourceWardrobeId?:string;sourceViewIds?:string[]}{
  return asset.metadata&&typeof asset.metadata==='object'&&!Array.isArray(asset.metadata)?asset.metadata as ReturnType<typeof assetMeta>:{};
}
export function approvedView(assets:SheetAsset[],kind:string){
  return assets.find(a=>a.kind===kind&&assetMeta(a).review==='APPROVED');
}
export function requireApprovedViews(assets:SheetAsset[],strictWardrobe=true){
  const master=approvedView(assets,'reference');
  if(!master)throw new BadRequestException('Approve the identity portrait first');
  const wardrobe=approvedView(assets,'front');
  if(strictWardrobe&&!wardrobe)throw new BadRequestException('Approve the full-body wardrobe reference first');
  const views=CHARACTER_VIEWS.map(v=>{
    const asset=approvedView(assets,v.key);
    if(!asset||!assetMeta(asset).sha256)throw new BadRequestException('Review and approve '+v.label);
    if(v.key!=='reference'&&assetMeta(asset).sourceReferenceId!==master.id)throw new ConflictException('Reference changed; regenerate '+v.label);
    if(strictWardrobe&&!["reference","front"].includes(v.key)&&assetMeta(asset).sourceWardrobeId!==wardrobe?.id)throw new ConflictException("Wardrobe reference changed; regenerate "+v.label);
    return asset;
  });
  return views;
}
export async function verifyAsset(root:string,asset:SheetAsset):Promise<string>{
  let filename:string,sha:string;
  try{filename=await resolveStorageFile(root,asset.relativePath);sha=createHash('sha256').update(await fs.readFile(filename)).digest('hex');}
  catch{throw new ConflictException('Character image is missing or inaccessible: '+asset.kind);}
  if(sha!==assetMeta(asset).sha256)throw new ConflictException('Character image is missing or changed: '+asset.kind);
  return filename;
}
export async function requireCompleteSheet(root:string,profile:unknown,assets:SheetAsset[],strictWardrobe=true){
  const missing=missingCharacterFields(parseCharacterProfile(profile));
  if(missing.length)throw new BadRequestException('Complete character profile: '+missing.join(', '));
  const views=requireApprovedViews(assets,strictWardrobe);
  const sheet=assets.find(a=>a.kind==='sheet');
  if(!sheet||JSON.stringify(assetMeta(sheet).sourceViewIds)!==JSON.stringify(views.map(a=>a.id)))throw new BadRequestException('Compile the complete character sheet from the approved views first');
  await Promise.all([...views,sheet].map(a=>verifyAsset(root,a)));
  return {master:views[0],sheet};
}
