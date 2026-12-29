import { test } from 'node:test';
import assert from 'node:assert/strict';
import { episodeHandoffReadiness } from '../src/app/episode-handoff-readiness';

const plan=()=>({
  approvedStages:['story','characters','environments','screenplay','shots'],
  handoffScriptId:null as string|null,
  references:{'environment:ENV001':{approved:false},'character:CHAR001':{approved:true}} as Record<string,{approved:boolean}>,
  content:{characters:[{id:'CHAR001',name:'Arvind'},{id:'CHAR002',name:'Unused'}],environments:[{id:'ENV001',name:'Platform'},{id:'ENV002',name:'Exit'}],
    shots:[{shots:[{environmentId:'ENV001',characterIds:['CHAR001']},{environmentId:'ENV001',characterIds:['CHAR001']},{environmentId:'ENV002',characterIds:[]}]}]}
});
test('handoff readiness names and deduplicates all missing and unreviewed storyboard references',()=>{
  const result=episodeHandoffReadiness(plan());
  assert.equal(result.canHandoff,false);
  assert.equal(result.approvedCount,1);
  assert.deepEqual(result.missing.map(r=>[r.key,r.name,r.status,r.stage]),[
    ['environment:ENV001','Platform','review','environments'],['environment:ENV002','Exit','missing','environments']]);
  assert.equal(result.references.length,3);
});
test('readiness unlocks immediately after approvals and ignores unused cast',()=>{
  const p=plan();p.references['environment:ENV001'].approved=true;p.references['environment:ENV002']={approved:true};
  assert.equal(episodeHandoffReadiness(p).canHandoff,true);
  p.references['character:CHAR001'].approved=false;
  assert.equal(episodeHandoffReadiness(p).canHandoff,false);
});
test('missing creative approval, missing storyboard, or completed handoff cannot be sent',()=>{
  const p=plan();p.references['environment:ENV001'].approved=true;p.references['environment:ENV002']={approved:true};
  p.approvedStages.pop();assert.equal(episodeHandoffReadiness(p).canHandoff,false);
  p.approvedStages.push('shots');p.handoffScriptId='script';assert.equal(episodeHandoffReadiness(p).canHandoff,false);
  p.handoffScriptId=null;p.content.shots=[];assert.equal(episodeHandoffReadiness(p).canHandoff,false);
  assert.equal(episodeHandoffReadiness(null).canHandoff,false);
});
test('2D variant and speaking cutout approval are required before handoff',()=>{
  const p=plan();
  p.references['environment:ENV001'].approved=true;p.references['environment:ENV002']={approved:true};
  Object.assign(p.content.shots[0].shots[0],{engine:'layered-2d',layers:[{characterId:'CHAR001',view:'base',lipSync:'amplitude'}]});
  Object.assign(p.content.shots[0].shots[1],{engine:'layered-2d',layers:[{characterId:'CHAR001',view:'fear'}]});
  const missing=episodeHandoffReadiness(p).missing.map(r=>r.key);
  assert.deepEqual(missing,['character:CHAR001:speaking','character:CHAR001:fear']);
  p.references['character:CHAR001:speaking']={approved:true};p.references['character:CHAR001:fear']={approved:true};
  assert.equal(episodeHandoffReadiness(p).canHandoff,true);
});
