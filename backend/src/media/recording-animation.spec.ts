import {MediaService} from './media.service';
import {sceneRevision} from '../common/production-prerequisites';
import {promises as fs} from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync,spawnSync} from 'node:child_process';
import * as path from 'node:path';
import * as os from 'node:os';

describe('approved recording -> queued layered animation',()=>{
  const mediaTest=spawnSync('ffmpeg',['-version']).status===0?it:it.skip;
  mediaTest('uses measured WAV duration, checks voice bytes, and preserves the approved script',async()=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'recording-animation-')),before=process.env;
    process.env={...before,MEDIA_STORAGE_PATH:root};
    try{
      await fs.writeFile(path.join(root,'frame.jpg'),'fixture');
      execFileSync('ffmpeg',['-v','error','-y','-f','lavfi','-i','anullsrc=r=16000:cl=mono','-t','3.2',path.join(root,'speech.wav')]);
      const sha256=createHash('sha256').update(await fs.readFile(path.join(root,'speech.wav'))).digest('hex');
      const scene={id:'scene',sceneNumber:1,durationSeconds:2,characterIds:[],narration:'Hello',animationDirection:'Hold the room',visualDescription:'Quiet room'};
      const revision=sceneRevision(scene as never),approved={scriptVersion:1,sceneRevision:revision,review:{status:'APPROVED',reviewerId:'owner'}};
      const ref={path:'frame.jpg',sha256:'a'.repeat(64)};
      const plan={background:ref,layers:[],camera:'static',width:960,height:540,fps:24,durationSeconds:2};
      const script={version:1,productionMode:'VISUAL_STORY',content:{episode:{brief:{aspectRatio:'16:9'}},scenes:[{id:scene.id,episodeShot:{id:'shot',plotSceneId:'plot',environmentId:'env',engine:'layered-2d',reference:{...ref,approved:true,mimeType:'image/jpeg'},characterVersionIds:[],layeredPlan:plan}}]}};
      const voice={id:'voice',relativePath:'speech.wav',metadata:{...approved,review:{...approved.review},sha256,durationSeconds:1}};
      const findMany=jest.fn().mockImplementation(({where})=>Promise.resolve(where.kind==='SCENE_IMAGE'?[{id:'image',providerName:'layered-2d',relativePath:'frame.jpg',metadata:approved}]:[voice]));
      const dispatchMediaJob=jest.fn().mockImplementation(o=>Promise.resolve(o.payload('queued')));
      const svc=Object.create(MediaService.prototype) as MediaService;
      Object.assign(svc,{ensureScene:jest.fn().mockResolvedValue({scene,script}),prisma:{mediaAsset:{findMany}},dispatchMediaJob});
      const result=await svc.requestSceneVideo('owner','channel','script','scene');
      expect(result).toMatchObject({durationSeconds:4,layeredPlan:{durationSeconds:4},plannedDurationSeconds:2,referenceVoiceAssetId:'voice',referenceVoiceSha256:sha256,referenceImageAssetId:'image'});
      expect(plan.durationSeconds).toBe(2);
      voice.metadata.sha256='b'.repeat(64);
      await expect(svc.requestSceneVideo('owner','channel','script','scene')).rejects.toThrow('Approved voice changed');
      voice.metadata.review.status='PENDING';
      await expect(svc.requestSceneVideo('owner','channel','script','scene')).rejects.toThrow('Approve the voice');
      expect(dispatchMediaJob).toHaveBeenCalledTimes(1);
    }finally{process.env=before;await fs.rm(root,{recursive:true,force:true});}
  },30000);
});
