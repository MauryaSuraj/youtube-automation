import React from 'react';
import {
  AbsoluteFill,
  Audio,
  Img,
  Sequence,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
  interpolate,
} from 'remotion';
import { SceneVideoProps } from './Root';

const Character: React.FC<{ name: string }> = ({ name }) => (
  <div style={{
    position: 'absolute',
    right: '8%',
    bottom: '12%',
    padding: '12px 18px',
    borderRadius: 999,
    background: 'rgba(17,24,39,.78)',
    color: 'white',
    fontSize: 28,
  }}>{name}</div>
);

const Subtitle: React.FC<{ text: string }> = ({ text }) => (
  <div style={{
    position: 'absolute',
    left: '8%',
    right: '8%',
    bottom: '7%',
    textAlign: 'center',
    color: 'white',
    fontSize: 38,
    lineHeight: 1.25,
    textShadow: '0 3px 12px rgba(0,0,0,.95)',
  }}>{text}</div>
);

const SceneTransition: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const opacity = interpolate(frame, [0, fps * 0.25], [0, 1], {
    extrapolateRight: 'clamp',
  });
  return <div style={{ width: '100%', height: '100%', opacity }}>{children}</div>;
};

export const SceneVideo: React.FC<SceneVideoProps> = ({
  title,
  scenes,
}) => {
  const { fps } = useVideoConfig();
  let startFrame = 0;
  return (
    <AbsoluteFill style={{ background: '#0b1020', fontFamily: 'Arial, sans-serif' }}>
      {scenes.map((scene, index) => {
        const from = startFrame;
        const durationInFrames = Math.max(1, scene.durationSeconds * fps);
        startFrame += durationInFrames;
        return (
          <Sequence key={scene.sceneNumber} from={from} durationInFrames={durationInFrames}>
            <SceneTransition>
              <AbsoluteFill>
                {scene.imagePath ? (
                  <Img
                    src={staticFile(scene.imagePath)}
                    style={{
                      width: '100%',
                      height: '100%',
                      objectFit: 'cover',
                    }}
                  />
                ) : (
                  <AbsoluteFill style={{
                    justifyContent: 'center',
                    alignItems: 'center',
                    background: 'linear-gradient(135deg,#1f2937,#312e81)',
                  }}>
                    <div style={{ color: 'white', textAlign: 'center', maxWidth: '80%' }}>
                      <div style={{ fontSize: 34, opacity: 0.75 }}>{title}</div>
                      <div style={{ fontSize: 58, marginTop: 18 }}>{scene.sceneTitle}</div>
                    </div>
                  </AbsoluteFill>
                )}
                {scene.audioPath ? (
                  <Audio src={staticFile(scene.audioPath)} />
                ) : null}
                <Subtitle text={scene.subtitleText ?? scene.narration} />
                {index === 0 ? <Character name={title} /> : null}
              </AbsoluteFill>
            </SceneTransition>
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};
