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
