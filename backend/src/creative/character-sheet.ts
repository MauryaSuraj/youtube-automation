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
  {key:'reference',label:'Identity portrait',prompt:'Head and shoulders, straight-on camera, neutral expression, centered head, clear facial features'},
  {key:'front',label:'Full body front',prompt:'Full-length front view, standing naturally, entire body visible head to shoes, both hands relaxed at sides'},
  {key:'three-quarter',label:'Three-quarter view',prompt:'Three-quarter face and upper-body angle, shoulders gently turned, neutral expression'},
  {key:'profile',label:'Side profile',prompt:'True side-profile view of the same character face and body, looking to camera left, neutral expression'},
  {key:'back',label:'Full body back',prompt:'Full-length rear view, facing away, same haircut, clothing, shoes and accessories, no visible front face'},
  {key:'fear',label:'Fear expression',prompt:'Head and shoulders, subtle frightened facial expression, worried eyes, lips natural, no exaggerated deformation'},
  {key:'anger',label:'Anger expression',prompt:'Head and shoulders, controlled tense expression with furrowed eyebrows, closed mouth, same face'},
  {key:'pose',label:'Seated pose',prompt:'Full body seated naturally on a plain chair, same wardrobe, hands resting naturally, anatomically accurate limbs'},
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
export function characterPrompt(name:string,p:CharacterProfile,view:CharacterView){
  const descriptor=CHARACTER_VIEWS.find(v=>v.key===view)!;
  return [p.visualStyle,'original fictional character, one person, consistent character identity',name,
    p.age,p.gender,p.region,p.height,p.build,p.face,p.skinTone,p.eyes,p.eyebrows,p.hair,p.facialHair,p.identifyingFeatures,p.posture,p.hands,
    p.upperClothing,p.lowerClothing,p.footwear,p.accessories,p.continuity,descriptor.prompt,
    'plain neutral grey studio backdrop, consistent soft diffuse lighting, crisp anatomy, realistic proportions, no labels or watermark'].filter(Boolean).join('. ').slice(0,5000);
}
type SheetAsset={id:string;kind:string;relativePath:string;mimeType:string;metadata:unknown};
export function assetMeta(asset:Pick<SheetAsset,'metadata'>):{sha256?:string;review?:string;sourceReferenceId?:string;sourceViewIds?:string[]}{
  return asset.metadata&&typeof asset.metadata==='object'&&!Array.isArray(asset.metadata)?asset.metadata as ReturnType<typeof assetMeta>:{};
}
export function approvedView(assets:SheetAsset[],kind:string){
  return assets.find(a=>a.kind===kind&&assetMeta(a).review==='APPROVED');
}
export function requireApprovedViews(assets:SheetAsset[]){
  const master=approvedView(assets,'reference');
  if(!master)throw new BadRequestException('Approve the identity portrait first');
  const views=CHARACTER_VIEWS.map(v=>{
    const asset=approvedView(assets,v.key);
    if(!asset||!assetMeta(asset).sha256)throw new BadRequestException('Review and approve '+v.label);
    if(v.key!=='reference'&&assetMeta(asset).sourceReferenceId!==master.id)throw new ConflictException('Reference changed; regenerate '+v.label);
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
export async function requireCompleteSheet(root:string,profile:unknown,assets:SheetAsset[]){
  const missing=missingCharacterFields(parseCharacterProfile(profile));
  if(missing.length)throw new BadRequestException('Complete character profile: '+missing.join(', '));
  const views=requireApprovedViews(assets);
  const sheet=assets.find(a=>a.kind==='sheet');
  if(!sheet||JSON.stringify(assetMeta(sheet).sourceViewIds)!==JSON.stringify(views.map(a=>a.id)))throw new BadRequestException('Compile the complete character sheet from the approved views first');
  await Promise.all([...views,sheet].map(a=>verifyAsset(root,a)));
  return {master:views[0],sheet};
}
