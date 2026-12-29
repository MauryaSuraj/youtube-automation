import '@angular/compiler';
import { createEnvironmentInjector, runInInjectionContext, signal, ɵEffectScheduler, ɵChangeDetectionScheduler } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { of } from 'rxjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChannelContextService } from '../src/app/channel-context.service';
import { VoiceStudioPageComponent, defaultStudio } from '../src/app/pages/voice-studio-page.component';

const setup=()=>{
  // Run actual Angular signals/effects without a DOM, flushing the scheduled
  // root effect just as change detection would flush the channel effect.
  type Handle={run():void};
  const pending=new Set<Handle>();
  const scheduler={add:(h:Handle)=>pending.add(h),schedule:(h:Handle)=>pending.add(h),remove:(h:Handle)=>pending.delete(h)};
  const channel=signal('horror');
  const reads:string[]=[];
  const wav=new Uint8Array(46);
  wav.set(new TextEncoder().encode('RIFF'));wav.set(new TextEncoder().encode('WAVE'),8);
  const context={selectedChannelId:channel,csrfToken:signal('test')};
  const http={get:(url:string)=>{reads.push(url);return of({preferences:defaultStudio(),providers:[]})},post:()=>of(new Blob([wav],{type:'audio/wav'}))};
  const injector=createEnvironmentInjector([
    {provide:ChannelContextService,useValue:context},{provide:HttpClient,useValue:http},
    {provide:ɵEffectScheduler,useValue:scheduler},{provide:ɵChangeDetectionScheduler,useValue:{notify:()=>{}}},
  ],null as any);
  const page=runInInjectionContext(injector,()=>new VoiceStudioPageComponent());
  const flush=async()=>{
    for(let i=0;i<10;i++){
      for(const handle of [...pending]){pending.delete(handle);handle.run();}
      await Promise.resolve();
      if(!pending.size){await Promise.resolve();return;}
    }
    throw new Error('Unexpected effect loop');
  };
  return {page,channel,reads,http,flush,destroy:()=>injector.destroy()};
};

test('successful voice preview stays available without reloading the channel',async()=>{
  const f=setup();
  try{
    await f.flush();
    f.page.form.voice.narrator='parler-divya';
    await f.page.preview();
    const url=f.page.audio();
    assert.ok(url.startsWith('blob:'));
    await f.flush();
    assert.equal(f.page.audio(),url,'a successful recording must remain playable');
    assert.equal(f.page.form.voice.narrator,'parler-divya');
    assert.equal(f.reads.length,1,'recording must not reload channel preferences');
    assert.equal((await fetch(url)).status,200);
    f.channel.set('other');
    await f.flush();
    assert.equal(f.page.audio(),'','a real channel change must remove the previous preview');
    assert.equal(f.reads.length,2);
    await assert.rejects(fetch(url));
  }finally{f.destroy();}
});

test('a successful HTTP response without WAV bytes shows a useful error instead of a broken player',async()=>{
  const f=setup();
  try{
    await f.flush();
    f.http.post=()=>of(new Blob(['{"status":"ok"}'],{type:'application/json'}));
    await f.page.preview();
    await f.flush();
    assert.equal(f.page.audio(),'');
    assert.match(f.page.previewError(),/not a WAV recording/);
    assert.equal(f.page.busy(),false);
  }finally{f.destroy();}
});
