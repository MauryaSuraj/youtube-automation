import { BadRequestException, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Prisma, ScriptScene } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export async function requireApprovedScript(
  prisma: Pick<PrismaService, 'script' | 'approval'>, ownerId: string, channelId: string, scriptId: string,
) {
  const script = await prisma.script.findFirst({ where: { id: scriptId, ownerId, channelId } });
  if (!script) throw new NotFoundException('Script not found');
  const approval = await prisma.approval.findFirst({
    where: { ownerId, entityId: scriptId, entityType: 'SCRIPT', version: script.version, status: 'APPROVED' },
  });
  if (script.status !== 'APPROVED' || !approval) {
    throw new BadRequestException('Approve the current script version before generating production assets');
  }
  return script;
}

export function isApprovedAsset(metadata: Prisma.JsonValue, scriptVersion: number, revision: string): boolean {
  if (!isCurrentAsset(metadata, scriptVersion, revision)) return false;
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return false;
  const review = metadata.review;
  return Boolean(review && typeof review === 'object' && !Array.isArray(review) && review.status === 'APPROVED');
}

export function isCurrentAsset(metadata: Prisma.JsonValue, scriptVersion: number, revision: string): boolean {
  return Boolean(metadata && typeof metadata === 'object' && !Array.isArray(metadata) &&
    metadata.scriptVersion === scriptVersion && metadata.sceneRevision === revision);
}

export function sceneRevision(scene: ScriptScene): string {
  const { id, sceneNumber, sceneTitle, durationSeconds, narration, dialogues, characterIds,
    backgroundDescription, visualDescription, cameraDirection, animationDirection, soundEffects,
    subtitleText, imagePrompt, continuityNotes } = scene;
  return createHash('sha256').update(JSON.stringify({
    id, sceneNumber, sceneTitle, durationSeconds, narration, dialogues, characterIds,
    backgroundDescription, visualDescription, cameraDirection, animationDirection, soundEffects,
    subtitleText, imagePrompt, continuityNotes,
  })).digest('hex');
}
/** A decoded file is not a visual or listening review. Existing owner reviews include reviewerId. */
export function isHumanApprovedAsset(metadata: Prisma.JsonValue,scriptVersion:number,revision:string):boolean{
  if(!isApprovedAsset(metadata,scriptVersion,revision)||!metadata||typeof metadata!=='object'||Array.isArray(metadata))return false;
  const review=metadata.review;
  return !!review&&typeof review==='object'&&!Array.isArray(review)&&typeof review.reviewerId==='string'&&!!review.reviewerId&&review.method!=='automatic-quality-validation';
}
