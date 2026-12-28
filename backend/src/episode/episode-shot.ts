import { z } from 'zod';
import { MusicMoodSchema } from '../render/adaptive-music';
import { LayeredPlanSchema } from './layered-shot';
import { StudioVoiceSchema } from './voice-direction';
import { SpeechSchema } from './speech';
const Meta = z.object({
  id:z.string(),plotSceneId:z.string(),engine:z.enum(['still-motion','ltx','layered-2d']),
  environmentId:z.string(),reference:z.object({path:z.string(),sha256:z.string(),approved:z.boolean(),mimeType:z.string()}),
  characterVersionIds:z.array(z.string().uuid()),
  speech:SpeechSchema.optional(),layeredPlan:LayeredPlanSchema.optional(),voice:StudioVoiceSchema.optional(),
  characterView:z.enum(['auto','reference','front','three-quarter','profile','back','fear','anger','pose']).optional(),
  framing:z.enum(['wide','medium','close-up','detail','over-the-shoulder']).optional(),
  action:z.string().optional(), emotion:z.string().optional(),musicMood:MusicMoodSchema.optional(),
});
export type EpisodeShotMeta=z.infer<typeof Meta>;
/** Only metadata written by the approved episode handoff is consumed. */
export function episodeShot(content:unknown, sceneId:string):EpisodeShotMeta|undefined{
  if(!content||typeof content!=='object'||!('episode' in content)||!('scenes' in content)||!Array.isArray(content.scenes))return;
  const row=content.scenes.find((s:unknown)=>s&&typeof s==='object'&&'id' in s&&s.id===sceneId);
  const result=Meta.safeParse(row?.episodeShot);
  if(!result.success)return undefined;
  // Older handoffs preserved the creative shot in the episode snapshot but did
  // not copy framing/action into per-scene metadata. Recover only stored fields.
  const episode=content.episode;
  if(!result.data.framing&&episode&&typeof episode==='object'&&'shots' in episode&&Array.isArray(episode.shots)){
    for(const group of episode.shots){
      const shot=Array.isArray(group?.shots)?group.shots.find((s:unknown)=>s&&typeof s==='object'&&'id' in s&&s.id===result.data.id):undefined;
      if(shot){
        const enriched=Meta.safeParse({...result.data,framing:shot.framing,action:shot.action,emotion:shot.emotion,characterView:shot.characterView,musicMood:result.data.musicMood??shot.musicMood});
        if(enriched.success)return enriched.data;
      }
    }
  }
  return result.data;
}
export function hasEpisodeVideo(content:unknown):boolean{
  if(!content||typeof content!=='object'||!('scenes' in content)||!Array.isArray(content.scenes))return false;
  return content.scenes.some((s:{id?:string})=>typeof s?.id==='string'&&isClipEngine(episodeShot(content,s.id)?.engine));
}

/** Identify guided episodes even when no shot uses LTX. */
export function isGuidedEpisode(content:unknown):boolean{
  return !!content&&typeof content==='object'&&'episode' in content&&!!content.episode;
}

export const isClipEngine=(engine?:string)=>engine==='ltx'||engine==='layered-2d';
