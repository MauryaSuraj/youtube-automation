import { VisualStoryboardSchema } from './visual-story';

describe('visual storyboard import', () => {
  const story = {
    title: 'Original short',
    summary: 'A bird takes flight into the forest.',
    scenes: [{ sceneTitle: 'Takeoff', durationSeconds: 3, visualDescription: 'A bird rests on a branch.', motionPrompt: 'The bird spreads its wings and takes flight.' }],
  };
  it('accepts narration-free scenes', () => {
    expect(VisualStoryboardSchema.parse(story)).toEqual(story);
  });
  it('rejects empty, overlong and ambiguous storyboards', () => {
    expect(VisualStoryboardSchema.safeParse({ ...story, scenes: [] }).success).toBe(false);
    expect(VisualStoryboardSchema.safeParse({ ...story, scenes: [{ ...story.scenes[0], durationSeconds: 0 }] }).success).toBe(false);
    expect(VisualStoryboardSchema.safeParse({ ...story, scenes: [{ ...story.scenes[0], durationSeconds: 16 }] }).success).toBe(false);
    expect(VisualStoryboardSchema.safeParse({ ...story, scenes: [{ ...story.scenes[0], motionPrompt: '' }] }).success).toBe(false);
    expect(VisualStoryboardSchema.safeParse({ ...story, scenes: [{ ...story.scenes[0], narration: 'Unexpected' }] }).success).toBe(false);
    expect(VisualStoryboardSchema.safeParse({ ...story, scenes: Array(13).fill({ ...story.scenes[0], durationSeconds: 15 }) }).success).toBe(false);
  });
});
