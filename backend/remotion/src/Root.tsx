import React from 'react';
import { Composition } from 'remotion';
import { SceneVideo } from './SceneVideo';

export interface SceneInput {
  sceneNumber: number;
  sceneTitle: string;
  durationSeconds: number;
  narration: string;
  imagePath?: string;
  videoPath?: string;
  cinematicClipDuration?: number;
  cameraDirection?: string|null;
  cues?:Array<{path:string;offsetSeconds:number;duration:number}>;
  audioPath?: string;
  subtitleText?: string;
  captionCues?:Array<{text:string;start:number;end:number}>;
}

export type SceneVideoProps = {
  title: string;
  scenes: SceneInput[];
  width: number;
  height: number;
  fps: number;
  editing?:{captions:boolean;transition:'fade'|'cut';animateStills:boolean};
}

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="AI-Creator-Scene-Video"
      component={SceneVideo}
      durationInFrames={30 * 10}
      fps={30}
      width={1920}
      height={1080}
      defaultProps={{
        title: 'AI Creator',
        scenes: [],
        width: 1920,
        height: 1080,
        fps: 30,
      }}
      calculateMetadata={({ props }) => {
        const sceneFrames = props.scenes.reduce(
          (total, scene) => total + Math.max(1, scene.durationSeconds * props.fps),
          0,
        );
        return {
          props,
          durationInFrames: Math.max(props.fps, sceneFrames),
          fps: props.fps,
          width: props.width,
          height: props.height,
        };
      }}
    />
  );
};
