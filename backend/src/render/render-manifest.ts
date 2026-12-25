import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { isApprovedAsset } from '../common/production-prerequisites';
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
  mode?: string, preview?: RenderManifest,
): RenderManifest {
  const kinds = requiredMediaKinds(mode);
  if (preview && (preview.length !== scenes.length || preview.some((row, index) =>
    row.sceneId !== scenes[index].id || row.revision !== scenes[index].revision || row.assets.length !== kinds.length))) {
    throw new ConflictException('Preview scene inputs changed; restart the workflow and review a new preview');
  }
  return scenes.map((scene, index) => ({
    sceneId: scene.id,
    revision: scene.revision,
    assets: kinds.map(kind => {
      const previewId = preview?.[index].assets.find(asset => asset.kind === kind)?.id;
      const asset = assets.find(candidate =>
        (!preview || (previewId !== undefined && candidate.id === previewId)) &&
        candidate.sceneId === scene.id && candidate.kind === kind && Boolean(candidate.relativePath) &&
        isApprovedAsset(candidate.metadata, scriptVersion, scene.revision));
      if (!asset) throw new ConflictException(preview
        ? 'A preview asset is unavailable or no longer approved; restart and review a new preview'
        : 'Approve the current ' + mediaRequirement(mode) + ' for every scene before rendering');
      return { id: asset.id, kind };
    }),
  }));
}
