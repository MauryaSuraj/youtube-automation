# Guided cinematic episode studio (acceptance candidate)

Use this studio for original, narrated episodes including Hindi horror. It works within
the existing private multi-channel Docker application. It does not replace the legacy
visual-short, research, editing, rendering, SEO, or publishing pipelines.

## Upgrade your installation

From your clean local checkout (keep your .env and existing data):

```bat
git fetch origin
git switch feature/cinematic-episode-studio
docker compose up -d --build backend frontend
docker compose ps
docker compose logs --tail=60 backend
```

The backend startup automatically applies the additive Prisma migration. Do **not**
delete volumes or run database reset. Keep the existing ComfyUI profile running if
you use image/video generation. Go to http://localhost:4200 (or your configured port).

## Your first pilot

1. Select a channel whose language and aspect ratio match the intended episode.
2. In Video Projects, create a **Narrated animation**, with no existing script.
   Open **Start guided episode** and set a 45–60 second target initially. Use a
   premise or paste an existing story's synopsis. For a longer approved story,
   supply its complete treatment and canonical details as structured story data.
3. Generate or enter the story. Read the Hindi yourself. Correct the ending,
   rules, clues/payoffs, plot beats and durations. Approve and continue.
4. Generate or enter the character bible. Approve the fixed appearance, dress,
   personality and voice description. Generate or upload a clear reference image
   for each recurring character, review it and approve the image itself.
5. Generate the environment bible. Approve locations, props, palette, lighting,
   continuity and reference images.
6. Write screenplay one plot scene at a time, or generate remaining scenes in
   sequence. The screenplay has narration, dialogue, action and continuity.
   Read aloud and correct it before approval. A Hindi script check enforces
   predominantly Devanagari characters; it does not establish naturalness.
7. Storyboard each scene. Choose still motion for most shots and LTX (max 5s) for
   selected moving shots. Review camera, shot duration, characters, location,
   prompts, speech and cues. Shot durations must match the plot duration and the
   plan must preserve the approved spoken words.
8. Approve the remaining step and **Send approved episode to production**. This
   creates real approved Script/ScriptScene records and pins the referenced
   character versions; each shot appears in the existing project and media pages.
9. Back in the project, use **Hybrid** production or generate and review individual
   shot assets. Approve images and voices; for an LTX shot, approve the image first,
   generate the clip (or import a suitable MP4/WebM) and approve the clip.
10. Use the existing render preview and review the **entire** preview before
    finalizing it. Then use the existing SEO and publishing flow. Keep the first
    upload private and watch it in YouTube Studio.

## Example story import

The example [midnight-platform-pilot.json](examples/midnight-platform-pilot.json)
is an **original short test story**, not the final Platform Number 0 canon. Set the
brief duration to 60 seconds; at Story & plot, expand Import structured story or
stage data, paste the file's JSON, load, save and approve only if satisfied. The
same import facility supports characters, environments, screenplay and shots;
manual fields are also available without JSON.

## Guarantees and limits

- EpisodePlan stores one versioned creative plan per video project. EpisodeRevision
  records saved and approved states. Changing an approved step explicitly removes
  its dependent drafts, approvals and outdated references. Concurrent edits are
  rejected. Handoff is transactional and idempotent; the approved plan becomes
  read-only. New episodes can be created independently per channel.
- A shot's image prompt includes its approved environment and cast descriptions.
  Character version IDs are carried into existing image production. Actual image
  conditioning requires a compatible ComfyUI reference workflow; existing plain
  SD 1.5 text-to-image does not guarantee face consistency. The existing
  single-reference workflow uses one reference, not multi-character conditioning.
- LTX shots require a validated image-to-video model and approved source image.
  Still-motion uses camera pans/push/pull. The renderer combines approved narrated
  audio and visuals; imported/generated clips are muted. Narration may extend shot
  duration beyond the creative timing, with a hold on the last clip frame.
- Voice descriptions and dialogue are captured, but current TTS records the spoken
  text with the configured narrator rather than performing separate character
  voices. eSpeak is preview quality; this branch does not install a new neural TTS.
  Simple original cue effects (wind, hum, footstep, clock tick, phone vibration)
  are rendered when selected; other written cues describe editorial intent.
- The existing script-version review applies to post-handoff shot edits; a changed
  script can require regeneration and review of other assets. Regenerating individual
  media without changing the approved script remains available.
- Creative requests run through the configured local Ollama provider. Schema errors
  are bounded/retryable and can be corrected manually. Generated text is not
  guaranteed to be fluent or original merely because structural validation passes.
  No new paid API, model download, or SaaS infrastructure is required.
- This branch needs an actual Docker/provider and final video acceptance test on
  the intended GPU. Start small; do not generate a full 15-minute episode first.

## API

All endpoints are authenticated, channel and project scoped under
`/api/v1/channels/:channelId/video-projects/:projectId/episode`.

| Method | Path suffix | Purpose |
|---|---|---|
| GET | / | Get brief, saved stages, approval progress |
| POST | / | Start with brief |
| POST | /stages/:stage/generate | Generate a validated draft (revision, optional sceneId/instructions) |
| POST | /stages/:stage/save | Save structured draft (revision, data, optional resetLater) |
| POST | /stages/:stage/approve | Validate and approve the current draft |
| POST | /references/:key/generate | Generate reference |
| POST | /references/:key/upload | Multipart PNG/JPEG + revision |
| POST | /references/:key/review | Approve or revoke reference |
| GET | /references/:key/file | View authorized reference |
| POST | /handoff | Atomically create approved production script and shots |

Stages: story, characters, environments, screenplay, shots. References use
`character:ID` or `environment:ID`. Mutations include the latest revision
(except initial creation). Refresh after a conflict.
