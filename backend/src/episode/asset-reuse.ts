import { Prisma } from '@prisma/client';
import { isApprovedAsset } from '../common/production-prerequisites';

/** Reuse approved bytes only when the exact old and new scene inputs are identical.
 * Existing preview manifests remain version fenced. Reused review history is retained. */
export function reusedAssetMetadata(metadata:Prisma.JsonValue, oldVersion:number, newVersion:number, oldRevision:string, newRevision:string):Prisma.InputJsonObject|undefined {
  if(oldRevision!==newRevision || !isApprovedAsset(metadata,oldVersion,oldRevision))return;
  const value=metadata as Prisma.JsonObject;
  return {...value,scriptVersion:newVersion,reusedFromScriptVersion:oldVersion} as Prisma.InputJsonObject;
}
