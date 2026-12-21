# Visual stories: prove the production pipeline without AI credits

This is a separate production mode for original faceless, moving-video Shorts.
It is **not** a text-to-video model. It does not generate the imported clips,
guarantee image quality, improve legacy Hindi TTS, or publish to YouTube. It can
assemble real clips exported by any local or authorized external video generator,
or your own footage, without spending AI credits or loading an AI model.

## Upgrade safely

Review and merge the branch only after local validation. Back up the PostgreSQL
and media volumes, finish/cancel old running jobs, then use:

```powershell
docker compose up -d --build backend frontend
docker compose logs --tail 100 backend
```

The existing entrypoint applies additive Prisma migrations. Do not use
`docker compose down -v` or reset the database. Old narrated scripts keep their
existing production mode. Existing completed workflows are marked export-ready.
Previews created before this update do not have a frozen manifest: cancel the
old workflow and create/review a fresh preview rather than approving an
unverifiable final render.

## First working short (no paid provider required)

1. In **Video Projects**, create a project without an attached script.
2. In its Overview, paste an original visual storyboard and choose **Create
   visual story**. Use the JSON example below. This creates a draft script,
   version and approval, atomically attaches it to the selected project, and
   uses the existing approval system.
3. Open **Review script**, inspect the storyboard in Script Studio, and approve
   the current version.
4. Start the project **Hybrid** workflow. It creates the storyboard scenes and
   stops for media import/review. It intentionally submits no voice or image
   generation jobs for a visual story.
5. Open **Media Library** using the project's link. Import each .mp4 under its
   correct scene, play the video, then approve the clip. Uploads are bounded
   (50 MiB, H.264, max 60 seconds, up to 4K/60 fps; clip must be at least as
   long as planned shot). The backend probes and decodes the clip, stores a
   checksum, and associates it with its exact script and scene revision.
6. After all scenes are approved, the workflow creates a 720×1280, 30 fps
   preview. Watch it in the project overview. Approve it to queue a 1080×1920
   final, with the same approved clips and shot revisions. If a replacement is
   approved after preview, it is not silently selected for final production;
   cancel and restart if you want the new clip in your final.
7. When the final passes technical checks, **Export ready** is terminal.
   Open the MP4 from the project or Render Studio and save it. Publishing and
   SEO remain unavailable; no upload is attempted.

Example original storyboard (edit before use):

```json
{
  "title": "The little bird",
  "summary": "A small bird overcomes hesitation and takes its first flight.",
  "scenes": [
    {
      "sceneTitle": "Hesitation",
      "durationSeconds": 3,
      "visualDescription": "A young bird on a branch, morning light and a distant forest.",
      "motionPrompt": "The bird looks down, then opens its wings slowly."
    },
    {
      "sceneTitle": "Flight",
      "durationSeconds": 3,
      "visualDescription": "The same bird flying above the forest canopy.",
      "motionPrompt": "Side tracking shot, wings flap naturally, then the bird flies away."
    }
  ]
}
```

## Important behavior

- Visual shots are 1–15 seconds, up to 180 seconds total on import/edit.
- Visual stories default to portrait in the managed workflow; FFmpeg preserves
  source framing (letterbox/pillarbox when necessary) and trims to planned
  duration. No narration, subtitles, watermark/title overlays, or audio track.
  Music, SFX, and source-audio mixing are deliberately not implemented yet.
- The original image/voice Remotion path is unchanged for narrated scripts.
- A preview/final workflow freezes asset IDs, the script version, scene
  revisions and aspect ratio. Final rendering cannot select newer clips or
  image/voice assets. Workflow-managed render jobs must be retried from the
  production workflow, not overwritten independently.
- Technical quality checks verify codec, resolution, frame rate, duration and
  decode success. They do not verify animal anatomy, continuity, story quality,
  copyright rights, or human visual appeal; always watch the preview.
- Imports use session + CSRF checks, scoped ownership, size limits and server
  validation. Files are in the existing media volume. Old media is not deleted
  automatically.

## Verification

```bash
npm ci
npm run prisma:generate --workspace=backend
npm run build --workspace=backend
npm run build --workspace=frontend
npm test
```

The FFmpeg regression test requires ffmpeg/ffprobe on PATH (included in backend
Docker image). Test footage is synthetic, generated in a temporary directory.
Run the existing isolated PostgreSQL/Redis integration suite as documented in
the repository, plus the manual workflow above. Do not run integration against
your production database.
