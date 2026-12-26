import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { ChannelContextService } from './channel-context.service';
import { VideoProjectContextService } from './video-project-context.service';

export const channelWorkspaceGuard:CanActivateFn=async(route)=>{
  const context=inject(ChannelContextService),router=inject(Router),project=inject(VideoProjectContextService);
  try{await context.ensureChannels();}catch{return router.createUrlTree(['/channels']);}
  const id=route.paramMap.get('channelId')??'';
  if(!context.channels().some(c=>c.id===id))return router.createUrlTree(['/channels']);
  if(context.selectedChannelId()!==id){project.clear();context.selectChannel(id);}
  return true;
};
export const legacyWorkspaceGuard:CanActivateFn=async(route)=>{
  const context=inject(ChannelContextService),router=inject(Router);
  try{await context.ensureChannels();}catch{return router.createUrlTree(['/channels']);}
  const id=context.selectedChannelId();
  return id?router.createUrlTree(['/channels',id,route.routeConfig?.path??'dashboard'],{queryParams:route.queryParams,fragment:route.fragment??undefined}):router.createUrlTree(['/channels']);
};
