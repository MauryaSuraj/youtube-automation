import type { Brief, Content } from './episode.schema';
import type { z } from 'zod';
import type { ShotSchema } from './episode.schema';
type Shot=z.infer<typeof ShotSchema>;
type Character=NonNullable<Content['characters']>[number];
type Environment=NonNullable<Content['environments']>[number];
const framing:Record<Shot['framing'],string>={wide:'wide establishing cinematic shot, wide field of view',medium:'medium shot, waist-up composition', 'close-up':'tight close-up, expressive face or featured subject',detail:'extreme close detail insert, isolate the featured object', 'over-the-shoulder':'over-the-shoulder cinematic composition, rear shoulder in foreground'};
/** Put the specific composition first; a generic reference must not become the shot itself. */
export function buildShotPrompt(brief:Brief,shot:Shot,env:Environment,cast:Character[]){
  const count=cast.length===0?'unoccupied location, no people, no human reflections':cast.length===1?'one visible person only, no other people or duplicate faces':`${cast.length} distinct visible people, separate bodies`;
  return [framing[shot.framing],count,shot.action,shot.imagePrompt,
    ...cast.map(c=>`${c.age}, ${c.appearance}, ${c.clothing}, ${c.hairstyle}, ${c.skinTone}`),
    shot.emotion,env.name,env.description,env.lighting,env.palette,env.timeOfDay,brief.style,shot.continuity,
    'coherent anatomy, cinematic lighting, no embedded text or watermark'].filter(Boolean).join('. ').slice(0,4000);
}
export function shotNegativePrompt(visiblePeople:number){
  return ['blurry, distorted faces, duplicate limbs, deformed hands, extra fingers, fused fingers, duplicate characters, text, watermark, low resolution, low detail',
    visiblePeople===0?'person, human, portrait, face, human silhouette, hands, crowd':visiblePeople===1?'extra person, crowd, twins, multiple faces, extra arms, disembodied hand':'overlapping bodies, fused faces'].join(', ');
}
