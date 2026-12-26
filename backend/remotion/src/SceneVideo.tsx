import React from 'react';
import {AbsoluteFill,Audio,Img,OffthreadVideo,Freeze,Sequence,staticFile,useCurrentFrame,useVideoConfig,interpolate} from 'remotion';
import {SceneInput,SceneVideoProps} from './Root';

const Shot:React.FC<{scene:SceneInput;editing:NonNullable<SceneVideoProps['editing']>}>=({scene,editing})=>{
  const frame=useCurrentFrame(),{fps,width}=useVideoConfig(),seconds=frame/fps;
  const opacity=editing.transition==='fade'?interpolate(frame,[0,Math.max(1,fps*.18)],[0,1],{extrapolateRight:'clamp'}):1;
  const progress=interpolate(frame,[0,Math.max(1,scene.durationSeconds*fps)],[0,1],{extrapolateRight:'clamp'});
  const motion=editing.animateStills?(scene.cameraDirection??'slow-push'):'static';
  const zoom=motion==='slow-push'?1+progress*.09:motion==='slow-pull'?1.09-progress*.09:motion.startsWith('pan-')?1.12:1;
  const x=motion==='pan-left'?3.5-progress*7:motion==='pan-right'?-3.5+progress*7:0;
  const clipFrames=Math.max(1,Math.round((scene.cinematicClipDuration??scene.durationSeconds)*fps));
  const caption=scene.captionCues?scene.captionCues.find(c=>seconds>=c.start&&seconds<c.end)?.text:scene.subtitleText??scene.narration;
  if(!scene.imagePath||!scene.audioPath)throw new Error('Narrated scene requires an image and voice asset');
  return <AbsoluteFill style={{opacity,background:'#172723',fontFamily:'Noto Sans Devanagari,Arial,sans-serif'}}>
    <AbsoluteFill style={{overflow:'hidden'}}>
      {scene.videoPath?
        <Freeze frame={clipFrames-1} active={frame>=clipFrames}><OffthreadVideo muted src={staticFile(scene.videoPath)} style={{width:'100%',height:'100%',objectFit:'cover'}}/></Freeze>
      :<Img src={staticFile(scene.imagePath)} style={{width:'100%',height:'100%',objectFit:'cover',transform:`translateX(${x}%) scale(${zoom})`}}/>}
    </AbsoluteFill>
    <Audio src={staticFile(scene.audioPath)}/>
    {scene.cues?.map((cue,index)=><Sequence key={index} from={Math.round(cue.offsetSeconds*fps)} durationInFrames={Math.max(1,Math.round(cue.duration*fps))}><Audio volume={.35} src={staticFile(cue.path)}/></Sequence>)}
    {editing.captions&&caption?<div style={{position:'absolute',left:'8%',right:'8%',bottom:'9%',textAlign:'center',fontSize:Math.round(width*.042),lineHeight:1.35,color:'#fff',fontWeight:700,textShadow:'0 2px 8px #000',padding:'10px 16px',borderRadius:10,background:'rgba(10,20,20,.66)'}}>{caption}</div>:null}
  </AbsoluteFill>;
};
export const SceneVideo:React.FC<SceneVideoProps>=({scenes,editing={captions:true,transition:'fade',animateStills:true}})=>{
  const {fps}=useVideoConfig();let start=0;
  return <AbsoluteFill style={{background:'#172723'}}>{scenes.map(scene=>{
    const from=start,durationInFrames=Math.max(1,scene.durationSeconds*fps);start+=durationInFrames;
    return <Sequence key={scene.sceneNumber} from={from} durationInFrames={durationInFrames}><Shot scene={scene} editing={editing}/></Sequence>;
  })}</AbsoluteFill>;
};
