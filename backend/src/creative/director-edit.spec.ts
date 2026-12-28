import {CreativeService} from './creative.service';
import {sceneRevision} from '../common/production-prerequisites';
import {LayeredPlanSchema} from '../episode/layered-shot';
const ref={path:'approved.png',sha256:'a'.repeat(64)};
const scene=(id:string)=>({id,sceneNumber:1,sceneTitle:'Shot',durationSeconds:5,narration:'Narration',dialogues:[],characterIds:[],backgroundDescription:null,visualDescription:'Empty platform',cameraDirection:null,animationDirection:null,soundEffects:[],subtitleText:null,imagePrompt:null,continuityNotes:null});
function fixture(){
 const first=scene('first'),second=scene('second');
 const plan=LayeredPlanSchema.parse({background:ref,layers:[],camera:'static',width:960,height:540,fps:24,durationSeconds:5});
 const shot={id:'SH01',plotSceneId:'SC01',engine:'layered-2d',environmentId:'ENV01',reference:{...ref,approved:true,mimeType:'image/png'},characterVersionIds:[],layeredPlan:plan,framing:'wide'};
 const script={id:'script',version:1,content:{episode:{},scenes:[{id:first.id,episodeShot:shot},{id:second.id,episodeShot:{...shot,id:'SH02'}}]}};
 const assets=[first,second].flatMap(s=>['SCENE_IMAGE','VOICE_AUDIO','SCENE_VIDEO'].map(kind=>({id:s.id+kind,sceneId:s.id,kind,relativePath:'file',metadata:{scriptVersion:1,sceneRevision:sceneRevision(s as never),review:{status:'APPROVED',reviewerId:'owner'}}})));
 const tx={script:{findFirst:jest.fn().mockResolvedValue(script),update:jest.fn()},scriptScene:{findFirst:jest.fn().mockResolvedValue(first),findMany:jest.fn().mockResolvedValue([first,second]),update:jest.fn().mockResolvedValue(first)},productionWorkflow:{findFirst:jest.fn().mockResolvedValue(null)},mediaAsset:{findMany:jest.fn().mockResolvedValue(assets),update:jest.fn()},scriptVersion:{create:jest.fn()},approval:{create:jest.fn()}};
 const prisma={script:{findFirst:jest.fn().mockResolvedValue(script)},scriptScene:{findFirst:jest.fn().mockResolvedValue(first)},$transaction:jest.fn(async(cb:(t:typeof tx)=>unknown)=>cb(tx))};
 return {service:new CreativeService(prisma as never),tx};
}
describe('guided timeline direction revisions',()=>{
 it('reuses voice and other shot assets, invalidates changed shot frame and clip',async()=>{
   const {service,tx}=fixture();
   await service.updateScene('owner','channel','script','first',{expectedScriptVersion:1,layeredCamera:'slow-push',layeredAtmosphere:'rain'});
   expect(tx.mediaAsset.update.mock.calls.map(([arg])=>arg.where.id)).toEqual(['firstVOICE_AUDIO','secondSCENE_IMAGE','secondVOICE_AUDIO','secondSCENE_VIDEO']);
   const snapshot=tx.script.update.mock.calls[0][0].data.content;
   expect(snapshot.scenes[0].episodeShot.layeredPlan).toMatchObject({camera:'slow-push',atmosphere:'rain'});
   expect(snapshot.scenes[1].episodeShot.layeredPlan.camera).toBe('static');
   expect(tx.script.update.mock.calls[0][0].data).toMatchObject({version:2,status:'DRAFT'});
 });
 it('retains approved images and clips for music-only change, rejects concurrent production',async()=>{
   const {service,tx}=fixture();
   await service.updateScene('owner','channel','script','first',{expectedScriptVersion:1,musicMood:'silence'});
   expect(tx.mediaAsset.update).toHaveBeenCalledTimes(6);
   tx.productionWorkflow.findFirst.mockResolvedValue({id:'active'} as never);
   await expect(service.updateScene('owner','channel','script','first',{expectedScriptVersion:1,layeredCamera:'pan-left'})).rejects.toThrow('Stop the production workflow');
 });
});
