import { z } from 'zod';
import type { Content } from './episode.schema';
const text=(max:number)=>z.string().trim().min(1).max(max);
export const ManuscriptSchema=z.array(z.object({speaker:text(150),text:text(3000)}).strict()).min(1).max(40);
const asset=z.object({name:text(150),description:text(300)}).strict();
export const SceneAssetsSchema=z.object({
 characters:z.array(asset).max(12),locations:z.array(asset).min(1).max(6),
 objects:z.array(asset).max(12),entities:z.array(asset).max(8),
}).strict();
export type SceneAssets=z.infer<typeof SceneAssetsSchema>;
export type ManuscriptPart=z.infer<typeof ManuscriptSchema>[number];
export const nameKey=(s:string)=>s.normalize('NFC').trim().toLocaleLowerCase().replace(/\s+/gu,' ');
export const wordCount=(s:string)=>s.trim().split(/\s+/u).filter(Boolean).length;
/** Aggregate references without adding speculative new assets. Names remain editable in the approved story. */
export function storyAssets(story:NonNullable<Content['story']>):SceneAssets{
 const result:SceneAssets={characters:[],locations:[],objects:[],entities:[]};
 for(const scene of story.scenes)if(scene.assets)for(const kind of ['characters','locations','objects','entities'] as const){
   for(const entry of scene.assets[kind])if(!result[kind].some(a=>nameKey(a.name)===nameKey(entry.name)))result[kind].push(entry);
 }
 return result;
}
export function manuscriptSpeech(parts:ManuscriptPart[],characters:NonNullable<Content['characters']>){
 return parts.map(p=>{
   if(nameKey(p.speaker)==='narrator')return {speaker:'narrator',text:p.text};
   const matches=characters.filter(c=>nameKey(c.name)===nameKey(p.speaker));
   if(matches.length!==1)throw new Error('Manuscript speaker "'+p.speaker+'" must match exactly one approved character name. Review the character bible.');
   return {speaker:matches[0].id,text:p.text};
 });
}
export function screenplaySpeech(scene:{narration:string;dialogues:{characterId:string;text:string}[];orderedSpeech?:{speaker:string;text:string}[]}){
 return scene.orderedSpeech??[{speaker:'narrator',text:scene.narration},...scene.dialogues.map(d=>({speaker:d.characterId,text:d.text}))].filter(p=>p.text.trim());
}
export function projectManuscript(parts:{speaker:string;text:string}[]){
 return {narration:parts.filter(p=>p.speaker==='narrator').map(p=>p.text).join(' '),dialogues:parts.filter(p=>p.speaker!=='narrator').map(p=>({characterId:p.speaker,text:p.text})),orderedSpeech:parts};
}
