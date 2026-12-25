import { z } from 'zod';
import { SpeechSchema } from './speech';
const Meta = z.object({
  id:z.string(),plotSceneId:z.string(),engine:z.enum(['still-motion','ltx']),
  environmentId:z.string(),reference:z.object({path:z.string(),sha256:z.string(),approved:z.boolean(),mimeType:z.string()}),
  characterVersionIds:z.array(z.string().uuid()),
  speech:SpeechSchema.optional(),
});
export type EpisodeShotMeta=z.infer<typeof Meta>;
/** Only metadata written by the approved episode handoff is consumed. */
export function episodeShot(content:unknown, sceneId:string):EpisodeShotMeta|undefined{
  if(!content||typeof content!=='object'||!('episode' in content)||!('scenes' in content)||!Array.isArray(content.scenes))return;
  const row=content.scenes.find((s:unknown)=>s&&typeof s==='object'&&'id' in s&&s.id===sceneId);
  const result=Meta.safeParse(row?.episodeShot);
  return result.success?result.data:undefined;
}
export function hasEpisodeVideo(content:unknown):boolean{
  if(!content||typeof content!=='object'||!('scenes' in content)||!Array.isArray(content.scenes))return false;
  return content.scenes.some((s:{id?:string})=>typeof s?.id==='string'&&episodeShot(content,s.id)?.engine==='ltx');
}
