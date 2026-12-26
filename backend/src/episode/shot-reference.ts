import { ConflictException } from '@nestjs/common';
import { assetMeta, approvedView, CharacterView } from '../creative/character-sheet';
import { EpisodeShotMeta } from './episode-shot';
type Asset = Parameters<typeof approvedView>[0][number];
export function chooseShotView(shot: Pick<EpisodeShotMeta,'characterView'|'framing'|'action'|'emotion'>): CharacterView {
  if(shot.characterView&&shot.characterView!=='auto')return shot.characterView;
  const action=(shot.action??'').toLowerCase(),emotion=(shot.emotion??'').toLowerCase();
  if(/\b(back view|from behind|rear view|walks away|facing away)\b/.test(action)||shot.framing==='over-the-shoulder')return 'back';
  if(/\b(sits|seated|sitting)\b/.test(action))return 'pose';
  if(/\b(side profile|in profile|side view)\b/.test(action))return 'profile';
  if(/three.quarter/.test(action))return 'three-quarter';
  if(shot.framing==='close-up'||shot.framing==='medium'){
    if(/fear|terrified|frightened|panic/.test(emotion))return 'fear';
    if(/anger|angry|rage/.test(emotion))return 'anger';
  }
  return shot.framing==='wide'?'front':'reference';
}
export function selectShotReference(assets:Asset[],shot:Pick<EpisodeShotMeta,'characterView'|'framing'|'action'|'emotion'>) {
  const view=chooseShotView(shot);
  const master=assets.find(a=>a.kind==='reference'&&assetMeta(a).sha256);
  if(!master)throw new ConflictException('Approved identity reference is missing');
  // The caller has already pinned an approved character version. Legacy imported
  // single-reference cast entries did not carry per-view review metadata.
  if(view==='reference')return master;
  const selected=approvedView(assets,view);
  if(selected&&assetMeta(selected).sha256&&assetMeta(selected).sourceReferenceId===master.id){
    const front=approvedView(assets,'front');
    const wardrobe=assetMeta(selected).sourceWardrobeId;
    if(!wardrobe||wardrobe===front?.id)return selected;
  }
  if(shot.characterView&&shot.characterView!=='auto')throw new ConflictException('Approved '+view+' reference is missing or stale; review the character sheet or select auto');
  return master;
}
