import { Prisma } from '@prisma/client';
import { episodeShot,isClipEngine } from '../episode/episode-shot';
import { isCurrentAsset,isHumanApprovedAsset } from '../common/production-prerequisites';
type Scene={id:string;revision:string;characterCount:number};
type Asset={sceneId:string|null;kind:string;relativePath:string|null;metadata:Prisma.JsonValue};
/** Only queue once all base assets are human approved; a failed or pending clip remains an explicit retry.
 * This never schedules an unsupported multi-character cinematic clip or auto-approves generated media. */
export function eligibleImportedClips(content:Prisma.JsonValue,version:number,scenes:Scene[],assets:Asset[],jobs:{sceneId:string|null}[],videoConfigured:boolean):string[]{
  const approved=(scene:Scene,kind:string)=>assets.some(a=>a.sceneId===scene.id&&a.kind===kind&&a.relativePath&&isHumanApprovedAsset(a.metadata,version,scene.revision));
  if(!scenes.every(s=>approved(s,'SCENE_IMAGE')&&approved(s,'VOICE_AUDIO')))return [];
  return scenes.filter(s=>{
    const shot=episodeShot(content,s.id);
    return isClipEngine(shot?.engine)&&(shot?.engine==='layered-2d'||(videoConfigured&&s.characterCount<=1))&&
      !jobs.some(j=>j.sceneId===s.id)&&!assets.some(a=>a.sceneId===s.id&&a.kind==='SCENE_VIDEO'&&a.relativePath&&isCurrentAsset(a.metadata,version,s.revision));
  }).map(s=>s.id);
}
