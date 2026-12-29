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
// Conservative exact-name guard, not a semantic classifier. An explicitly
// named speaker is never silently removed, even in a supernatural story.
const sceneryNames=new Set(['door','doors','wall','walls','window','windows','floor','ceiling','roof','stairs','staircase','corridor','hallway','room','house','building','station','platform','road','gate','fence','mirror','clock','table','chair','bed','lamp','दरवाजा','दरवाज़ा','द्वार','दीवार','दीवारें','खिड़की','खिडकी','फर्श','छत','सीढ़ी','सीढ़ियाँ','गलियारा','कमरा','मकान','दरपन','दर्पण','आईना','घड़ी','कुर्सी','मेज','बिस्तर']);
const objectNameKey=(name:string)=>nameKey(name).replace(/^(?:the|a|an) /u,'');
const isSceneryName=(name:string)=>sceneryNames.has(objectNameKey(name));
const speakersOf=(parts:ManuscriptPart[])=>new Set(parts.map(p=>nameKey(p.speaker)).filter(n=>n!=='narrator'));
/** Move confidently misclassified inanimate assets to props; preserve the
 * original name, description, and all approved spoken text. */
export function classifySceneAssets(assets:SceneAssets,parts:ManuscriptPart[]=[],knownSpeakers?:Set<string>):SceneAssets{
 const speakers=knownSpeakers??speakersOf(parts);
 const result:SceneAssets={characters:[],locations:[...assets.locations],objects:[...assets.objects],entities:[]};
 const locations=new Set(assets.locations.map(a=>nameKey(a.name)));
 const objects=new Set(assets.objects.map(a=>nameKey(a.name)));
 for(const kind of ['characters','entities'] as const)for(const entry of assets[kind]){
   const key=nameKey(entry.name);
   if(!speakers.has(key)&&(isSceneryName(entry.name)||locations.has(key)||objects.has(key))){
     if(!locations.has(key)&&!objects.has(key)){result.objects.push(entry);objects.add(key);}
   }else result[kind].push(entry);
 }
 return result;
}
/** Aggregate typed references without adding speculative new assets. Also
 * normalize legacy inventories that already misclassified doors/walls. */
export function storyAssets(story:NonNullable<Content['story']>):SceneAssets{
 const result:SceneAssets={characters:[],locations:[],objects:[],entities:[]};
 const speakers=speakersOf(story.scenes.flatMap(s=>s.manuscript??[]));
 for(const scene of story.scenes)if(scene.assets){
   const assets=classifySceneAssets(scene.assets,scene.manuscript,speakers);
   for(const kind of ['characters','locations','objects','entities'] as const)for(const entry of assets[kind])
    if(!result[kind].some(a=>nameKey(a.name)===nameKey(entry.name)))result[kind].push(entry);
 }
 return classifySceneAssets(result,[],speakers);
}
/** Existing approved cast entries are not automatically deleted: the editor
 * must let the author remove them and review dependent screenplay/shots. */
export function characterAssetIssue(name:string,story?:Content['story']):string|undefined{
 const key=nameKey(name);
 if(story?.scenes.some(s=>s.manuscript?.some(p=>nameKey(p.speaker)===key&&key!=='narrator')))return;
 const inventory=story?storyAssets(story):undefined;
 if(isSceneryName(name)||inventory?.objects.some(a=>nameKey(a.name)===key)||inventory?.locations.some(a=>nameKey(a.name)===key))
   return '“'+name+'” is an object or location, not a character sprite. Remove it from Characters and include it in the relevant location props or object shot. If intentionally speaking, identify it explicitly in the story manuscript.';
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
