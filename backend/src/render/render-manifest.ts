import { episodeShot, isGuidedEpisode,isClipEngine } from '../episode/episode-shot';
import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { isApprovedAsset,isHumanApprovedAsset } from '../common/production-prerequisites';
import { requiredMediaKinds, mediaRequirement } from '../common/visual-story';

export const RenderManifestSchema = z.array(z.object({
  sceneId: z.string().uuid(),
  revision: z.string().min(1),
  assets: z.array(z.object({ id: z.string().uuid(), kind: z.enum(['SCENE_IMAGE', 'VOICE_AUDIO', 'SCENE_VIDEO']) })).min(1),
})).min(1);
export type RenderManifest = z.infer<typeof RenderManifestSchema>;

type Asset = { id: string; sceneId: string | null; kind: string; relativePath: string | null; metadata: Prisma.JsonValue };

/** Assets must be in newest-first order for new previews. A final must use the exact approved preview assets. */
export function selectRenderManifest(
  scenes: Array<{ id: string; revision: string }>, assets: Asset[], scriptVersion: number,
  mode?: string, preview?: RenderManifest, content?:unknown,
): RenderManifest {
  const kindsFor = (id:string)=>requiredMediaKinds(mode,episodeShot(content,id)?.engine);
  if (preview && (preview.length !== scenes.length || preview.some((row, index) =>
    row.sceneId !== scenes[index].id || row.revision !== scenes[index].revision || row.assets.length !== kindsFor(row.sceneId).length))) {
    throw new ConflictException('Preview scene inputs changed; restart the workflow and review a new preview');
  }
  return scenes.map((scene, index) => {
    let selectedImageId: string | undefined,selectedVoiceId:string|undefined;
    const cinematic = isClipEngine(episodeShot(content,scene.id)?.engine);
    return ({
    sceneId: scene.id,
    revision: scene.revision,
    assets: kindsFor(scene.id).map(kind => {
      const previewId = preview?.[index].assets.find(asset => asset.kind === kind)?.id;
      const asset = assets.find(candidate =>
        (!preview || (previewId !== undefined && candidate.id === previewId)) &&
        candidate.sceneId === scene.id && candidate.kind === kind && Boolean(candidate.relativePath) &&
        (isGuidedEpisode(content)?isHumanApprovedAsset:isApprovedAsset)(candidate.metadata, scriptVersion, scene.revision) &&
        (!cinematic || kind !== "SCENE_VIDEO" || !candidate.metadata || typeof candidate.metadata !== "object" || Array.isArray(candidate.metadata) ||
          !candidate.metadata.referenceImageAssetId || candidate.metadata.referenceImageAssetId === selectedImageId)&&
        (!cinematic||kind!=='SCENE_VIDEO'||!candidate.metadata||typeof candidate.metadata!=='object'||Array.isArray(candidate.metadata)||!candidate.metadata.referenceVoiceAssetId||candidate.metadata.referenceVoiceAssetId===selectedVoiceId));
      if (!asset) throw new ConflictException(preview
        ? 'A preview asset is unavailable or no longer approved; restart and review a new preview'
        : cinematic && kind === 'SCENE_VIDEO' ? 'Approve a video clip generated from the selected shot image (or import an approved clip)' : 'Approve the current ' + mediaRequirement(mode) + ' for every scene before rendering');
      if(kind === 'SCENE_IMAGE') selectedImageId = asset.id;
      if(kind === 'VOICE_AUDIO') selectedVoiceId=asset.id;
      return { id: asset.id, kind };
    }),
  }); });
}
