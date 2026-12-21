import React from 'react';
import {AbsoluteFill,Audio,Img,Sequence,staticFile,useCurrentFrame,useVideoConfig,interpolate} from 'remotion';
import {SceneInput,SceneVideoProps} from './Root';

const Shot:React.FC<{scene:SceneInput;editing:NonNullable<SceneVideoProps['editing']>}>=({scene,editing})=>{
  const frame=useCurrentFrame(),{fps,width}=useVideoConfig(),seconds=frame/fps;
  const opacity=editing.transition==='fade'?interpolate(frame,[0,Math.max(1,fps*.18)],[0,1],{extrapolateRight:'clamp'}):1;
  const zoom=editing.animateStills?interpolate(frame,[0,Math.max(1,scene.durationSeconds*fps)],[1,1.055],{extrapolateRight:'clamp'}):1;
  const caption=scene.captionCues?scene.captionCues.find(c=>seconds>=c.start&&seconds<c.end)?.text:scene.subtitleText??scene.narration;
  if(!scene.imagePath||!scene.audioPath)throw new Error('Narrated scene requires an image and voice asset');
  return <AbsoluteFill style={{opacity,background:'#172723',fontFamily:'Noto Sans Devanagari,Arial,sans-serif'}}>
    <Img src={staticFile(scene.imagePath)} style={{width:'100%',height:'100%',objectFit:'cover',transform:`scale(${zoom})`}}/>
    <Audio src={staticFile(scene.audioPath)}/>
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
