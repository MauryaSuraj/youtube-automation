import { selectRenderManifest } from './render-manifest';

describe('frozen preview manifest', () => {
  const scenes = [{ id: 'scene-1', revision: 'rev-1' }];
  const approved = { scriptVersion: 2, sceneRevision: 'rev-1', review: { status: 'APPROVED' } };
  const first = { id: 'video-1', sceneId: 'scene-1', kind: 'SCENE_VIDEO', relativePath: 'first.mp4', metadata: approved };
  const newer = { ...first, id: 'video-2', relativePath: 'new.mp4' };

  it('does not require image or narration for a visual story', () => {
    expect(selectRenderManifest(scenes, [first], 2, 'VISUAL_STORY')).toEqual([
      { sceneId: 'scene-1', revision: 'rev-1', assets: [{ id: 'video-1', kind: 'SCENE_VIDEO' }] },
    ]);
  });
  it('keeps the preview clip even after a newer clip is approved', () => {
    const preview = selectRenderManifest(scenes, [first], 2, 'VISUAL_STORY');
    expect(selectRenderManifest(scenes, [newer, first], 2, 'VISUAL_STORY', preview)).toEqual(preview);
    expect(selectRenderManifest(scenes, [newer, first], 2, 'VISUAL_STORY')).not.toEqual(preview);
    expect(() => selectRenderManifest(scenes, [newer], 2, 'VISUAL_STORY', preview)).toThrow('preview asset');
  });
  it('rejects stale or unapproved preview clips, without silently replacing them', () => {
    const preview = selectRenderManifest(scenes, [first], 2, 'VISUAL_STORY');
    expect(() => selectRenderManifest(scenes, [newer, { ...first, metadata: { ...approved, review: { status: 'PENDING' } } }], 2, 'VISUAL_STORY', preview)).toThrow();
    expect(() => selectRenderManifest([{ id: 'scene-1', revision: 'rev-2' }], [first], 2, 'VISUAL_STORY', preview)).toThrow();
    expect(() => selectRenderManifest(scenes, [first], 3, 'VISUAL_STORY', preview)).toThrow();
  });
  it('keeps the legacy image and voice requirements', () => {
    const image = { ...first, kind: 'SCENE_IMAGE', id: 'image' };
    const voice = { ...first, kind: 'VOICE_AUDIO', id: 'voice' };
    expect(() => selectRenderManifest(scenes, [image], 2)).toThrow('image and voice');
    expect(selectRenderManifest(scenes, [image, voice], 2)[0].assets.map(item => item.kind)).toEqual(['SCENE_IMAGE', 'VOICE_AUDIO']);
  });
});

describe('cinematic episode manifest',()=>{
  const scenes=[{id:'a',revision:'r'}];
  const approved={scriptVersion:1,sceneRevision:'r',review:{status:'APPROVED',reviewerId:'owner'}};
  const image={id:'image-new',sceneId:'a',kind:'SCENE_IMAGE',relativePath:'image.png',metadata:approved};
  const voice={...image,id:'voice',kind:'VOICE_AUDIO',relativePath:'voice.wav'};
  const oldClip={...image,id:'clip-old',kind:'SCENE_VIDEO',relativePath:'old.mp4',metadata:{...approved,referenceImageAssetId:'image-old'}};
  const newClip={...oldClip,id:'clip-new',metadata:{...approved,referenceImageAssetId:image.id}};
  const content={episode:{},scenes:[{id:'a',episodeShot:{id:'SH1',plotSceneId:'S1',engine:'ltx',environmentId:'E1',reference:{path:'reference.png',sha256:'hash',approved:true,mimeType:'image/png'},characterVersionIds:[]}}]};
  it('requires owner review, not automatic technical approval, on guided episodes',()=>{
    const auto={...image,metadata:{...approved,review:{status:'APPROVED',method:'automatic-quality-validation'}}};
    expect(()=>selectRenderManifest(scenes,[auto,voice,newClip],1,'NARRATED_STORY',undefined,content)).toThrow();
    const rejected={...image,metadata:{...approved,review:{status:'REJECTED',reviewerId:'owner'}}};
    expect(()=>selectRenderManifest(scenes,[rejected,voice,newClip],1,'NARRATED_STORY',undefined,content)).toThrow();
  });
  it('requires approved image, voice and a matching clip for an LTX narrated shot',()=>{
    expect(()=>selectRenderManifest(scenes,[image,voice,oldClip],1,'NARRATED_STORY',undefined,content)).toThrow('selected shot image');
    const manifest=selectRenderManifest(scenes,[image,voice,oldClip,newClip],1,'NARRATED_STORY',undefined,content);
    expect(manifest[0].assets.map(a=>a.id)).toEqual(['image-new','voice','clip-new']);
    expect(selectRenderManifest(scenes,[image,voice,newClip],1,'NARRATED_STORY',manifest,content)).toEqual(manifest);
  });
});

describe('layered 2D render requires current voice for mouth animation',()=>{
  const scenes=[{id:'a',revision:'r'}];
  const approved={scriptVersion:1,sceneRevision:'r',review:{status:'APPROVED',reviewerId:'owner'}};
  const image={id:'image',sceneId:'a',kind:'SCENE_IMAGE',relativePath:'image.png',metadata:approved};
  const voice={...image,id:'voice',kind:'VOICE_AUDIO',relativePath:'voice.wav'};
  const stale={...image,id:'clip-old',kind:'SCENE_VIDEO',relativePath:'old.mp4',metadata:{...approved,referenceImageAssetId:image.id,referenceVoiceAssetId:'voice-old'}};
  const fresh={...stale,id:'clip-new',metadata:{...stale.metadata,referenceVoiceAssetId:voice.id}};
  const content={episode:{},scenes:[{id:'a',episodeShot:{id:'SH1',plotSceneId:'S1',engine:'layered-2d',environmentId:'E1',reference:{path:'reference.png',sha256:'hash',approved:true,mimeType:'image/png'},characterVersionIds:[]}}]};
  it('refuses to reuse an old dialogue-synced clip after a new voice is approved',()=>{
    expect(()=>selectRenderManifest(scenes,[image,voice,stale],1,'NARRATED_STORY',undefined,content)).toThrow();
    expect(selectRenderManifest(scenes,[image,voice,stale,fresh],1,'NARRATED_STORY',undefined,content)[0].assets.map(x=>x.id)).toEqual(['image','voice','clip-new']);
  });
});
