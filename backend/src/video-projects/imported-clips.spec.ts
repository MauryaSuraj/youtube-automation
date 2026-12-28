import { eligibleImportedClips } from './imported-clips';
const shot=(engine:'layered-2d'|'ltx'|'still-motion')=>({id:'SHOT001',plotSceneId:'SCN001',engine,environmentId:'ENV001',reference:{path:'reference.png',sha256:'hash',approved:true,mimeType:'image/png'},characterVersionIds:[]});
const scenes=[{id:'one',revision:'rev1',characterCount:1},{id:'two',revision:'rev2',characterCount:0}];
const content={episode:{},scenes:[{id:'one',episodeShot:shot('layered-2d')},{id:'two',episodeShot:shot('still-motion')}]};
const assets=scenes.flatMap(s=>['SCENE_IMAGE','VOICE_AUDIO'].map(kind=>({sceneId:s.id,kind,relativePath:'a',metadata:{scriptVersion:1,sceneRevision:s.revision,review:{status:'APPROVED',reviewerId:'owner'}}})));
describe('automatic imported clip requests after owner review',()=>{
 it('selects only a missing clip for a reviewed layered shot',()=>expect(eligibleImportedClips(content,1,scenes,assets,[],false)).toEqual(['one']));
 it('waits for all still images and voices, including genuine human review',()=>{
   expect(eligibleImportedClips(content,1,scenes,assets.slice(0,3),[],true)).toEqual([]);
   const automated=assets.map(a=>({...a,metadata:{...a.metadata,review:{status:'APPROVED',reviewerId:'owner',method:'automatic-quality-validation'}}}));
   expect(eligibleImportedClips(content,1,scenes,automated,[],true)).toEqual([]);
 });
 it('does not replay existing jobs or current clips',()=>{
   expect(eligibleImportedClips(content,1,scenes,assets,[{sceneId:'one'}],true)).toEqual([]);
   expect(eligibleImportedClips(content,1,scenes,[...assets,{...assets[0],kind:'SCENE_VIDEO'}],[],true)).toEqual([]);
 });
 it('does not attempt unsupported multi-character LTX clips',()=>{
   const cinematic={...content,scenes:[{id:'one',episodeShot:shot('ltx')},content.scenes[1]]};
   expect(eligibleImportedClips(cinematic,1,[{...scenes[0],characterCount:2},scenes[1]],assets,[],true)).toEqual([]);
 });
});
