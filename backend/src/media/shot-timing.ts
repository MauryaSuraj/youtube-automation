/** Narration remains unmodified. Layered clips may be extended to the actual
 * recording within the existing 30-second compositor limit. */
export function shotTiming(plannedSeconds:number,audioSeconds:number,engine?:string){
  if(!Number.isInteger(plannedSeconds)||plannedSeconds<1||!Number.isFinite(audioSeconds)||audioSeconds<=0)throw new Error('Invalid shot or recording duration');
  const effectiveSeconds=Math.max(plannedSeconds,Math.ceil(audioSeconds));
  const extensionSeconds=effectiveSeconds-plannedSeconds;
  const splitRequired=engine==='layered-2d'&&effectiveSeconds>30;
  return {plannedSeconds,audioSeconds,effectiveSeconds,extensionSeconds,splitRequired,suggestedShotCount:splitRequired?Math.ceil(effectiveSeconds/30):1,
    message:splitRequired?'Recording exceeds the 30-second 2D shot limit. Split the approved dialogue into at least '+Math.ceil(effectiveSeconds/30)+' shorter shots in an episode revision.':extensionSeconds?(engine==='layered-2d'?'2D animation will cover the complete recording.':engine==='ltx'?'The approved clip may hold its final frame; consider shorter dialogue or a reviewed longer clip.':'The timeline will extend to cover the complete recording.'):'Recording fits the planned shot.'};
}
