import { z } from 'zod';

export const VisualStoryboardSchema = z.object({
  title: z.string().trim().min(3).max(200),
  summary: z.string().trim().min(10).max(1000),
  characterGuide:z.string().trim().min(10).max(800).optional(),
  scenes: z.array(z.object({
    sceneTitle: z.string().trim().min(2).max(200),
    durationSeconds: z.number().int().min(1).max(15),
    visualDescription: z.string().trim().min(10).max(3000),
    motionPrompt: z.string().trim().min(10).max(3000),
  }).strict()).min(1).max(30),
}).strict().refine(story => story.scenes.reduce((total, scene) => total + scene.durationSeconds, 0) <= 180, {
  message: 'Visual story must be at most 180 seconds',
});

export function requiredMediaKinds(mode?: string, engine?:string): ('SCENE_VIDEO' | 'SCENE_IMAGE' | 'VOICE_AUDIO')[] {
  return mode === 'VISUAL_STORY' ? ['SCENE_VIDEO'] : (engine==='ltx'||engine==='layered-2d')?['SCENE_IMAGE','VOICE_AUDIO','SCENE_VIDEO']:['SCENE_IMAGE', 'VOICE_AUDIO'];
}

export function mediaRequirement(mode?: string): string {
  return mode === 'VISUAL_STORY' ? 'video clip' : 'image and voice';
}
