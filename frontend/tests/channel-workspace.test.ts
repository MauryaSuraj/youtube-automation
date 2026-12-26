import '@angular/compiler';
import { createEnvironmentInjector, runInInjectionContext } from '@angular/core';
import { Router, convertToParamMap } from '@angular/router';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChannelContextService } from '../src/app/channel-context.service';
import { VideoProjectContextService } from '../src/app/video-project-context.service';
import { channelWorkspaceGuard, legacyWorkspaceGuard } from '../src/app/channel-workspace.guard';

const setup=(channels=['a','b'],selected='a')=>{
  let id=selected,clears=0;
  const context={ensureChannels:async()=>{},channels:()=>channels.map(id=>({id})),selectedChannelId:()=>id,selectChannel:(next:string)=>{id=next}};
  const router={createUrlTree:(commands:unknown[],options?:unknown)=>({commands,options})};
  const injector=createEnvironmentInjector([{provide:ChannelContextService,useValue:context},{provide:Router,useValue:router},{provide:VideoProjectContextService,useValue:{clear:()=>clears++}}],null as any);
  return {context,clears:()=>clears,run:(guard:any,route:any)=>runInInjectionContext(injector,()=>guard(route,{})),destroy:()=>injector.destroy()};
}
test('a bookmarked workspace selects its own channel before page activation',async()=>{
  const scope=setup();
  try{assert.equal(await scope.run(channelWorkspaceGuard,{paramMap:convertToParamMap({channelId:'b'})}),true);assert.equal(scope.context.selectedChannelId(),'b');assert.equal(scope.clears(),1);}finally{scope.destroy()}
});
test('a channel outside the owned list redirects without changing selection',async()=>{
  const scope=setup();
  try{assert.deepEqual(await scope.run(channelWorkspaceGuard,{paramMap:convertToParamMap({channelId:'other'})}),{commands:['/channels'],options:undefined});assert.equal(scope.context.selectedChannelId(),'a');assert.equal(scope.clears(),0);}finally{scope.destroy()}
});
test('legacy project bookmarks retain query parameters in the selected channel',async()=>{
  const scope=setup();
  try{assert.deepEqual(await scope.run(legacyWorkspaceGuard,{routeConfig:{path:'video-projects'},queryParams:{projectId:'p'},fragment:null}),{commands:['/channels','a','video-projects'],options:{queryParams:{projectId:'p'},fragment:undefined}});}finally{scope.destroy()}
});
test('no owned channel sends legacy URLs to the channel list',async()=>{
  const scope=setup([], '');
  try{assert.deepEqual(await scope.run(legacyWorkspaceGuard,{routeConfig:{path:'research'},queryParams:{},fragment:null}),{commands:['/channels'],options:undefined});}finally{scope.destroy()}
});
