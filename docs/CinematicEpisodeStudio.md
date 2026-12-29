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

See [Cinematic quality setup](CinematicQualitySetup.md) for the new reference-conditioned workflow, CPU neural voices, safer animation, image imports and selective regeneration. Complete that setup before generating production media.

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
- Episode single-character and empty-location shots now require actual connected
  reference image conditioning. Multi-character shots require an imported image;
  use separate shots for reliable automatic generation. The optional IP-Adapter
  graph can offer broader composition variation than the built-in img2img graph.
- LTX uses restrained motion from an approved source image; switch to stable
  camera motion if the generated clip deforms the subject. The renderer combines
  approved visuals and voice, muting original clip audio. Narration may extend
  shot duration with a held last frame.
- Hindi Piper models provide local neural narrator and character voices.
  Each speaker segment is recorded separately and concatenated without changing
  words. eSpeak is disabled for guided production by default; it remains a legacy
  or explicitly opted-in preview provider. Timed cue effects are supported.
- Approved media for unchanged episode shots is carried into the next script
  version after a shot edit; reapprove the script and regenerate changed assets.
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
| POST | /pilot | Seed a new 45-second original Hindi pilot (drafts only, no AI/media calls) |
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

## Recovery from incomplete local story JSON

Story development no longer requests an entire long episode as one response.
The API first drafts the premise and ending, world rules, and clues (separately
for longer episodes), then a compact ordered plot outline and up to four
detailed plot scenes at a time. The backend assigns stable scene IDs and exact
runtime (retaining already-correct proposed timings). The full reviewable
story is committed atomically at the original episode revision; no partial
results replace existing drafts. A completed invalid batch is retried with a
bounded larger budget and, when needed, two smaller scene groups. Transport
timeouts and uncertain GPU reservations are not retried automatically.

Hindi drafts must primarily use Devanagari. This is a structural check, not a
guarantee of fluent language, story quality or fidelity to an externally
approved canon. Review the result before approval. Existing story editor
imports and manual edits are unchanged. Large episodes on a CPU may require
several minutes per pass; keep the page open. The interface identifies the
failed substep if the model cannot complete it. If a scheduler timeout occurs,
check provider state rather than clearing the reservation blindly.

Storyboard generation also uses bounded requests: first a concise visual outline
for the selected screenplay scene, then at most three detailed shots per model
call. It uses only approved scene character/location IDs, exact backend timing,
and the original narration/dialogue partitioned across shots. A completed invalid
batch is retried and subdivided if necessary. The full scene is saved only after
validation; other saved scenes and references remain intact. A model's
`num_predict` is a per-request output cap, not a paid token balance. The local
context window (`num_ctx`) limits available input/output memory; do not remove
generation bounds to work around long JSON responses on a small GPU.

Before handoff, the production-readiness panel lists the required visual
references used by the storyboard (locations and visible characters), including
each missing image and pending review. Use Add image or Review image to open the
relevant reference card; approving an image is separate from approving the
character/location text, and does not reset the screenplay or storyboard. The
handoff button remains disabled until all required references and creative steps
are approved. The backend independently checks approvals and file integrity.

## Local narrated render assembly

The default narrated render engine is FFmpeg, processing one shot at a time.
It does not launch Chromium or Remotion's native compositor, avoiding the
observed compositor SIGSEGV path. Approved cinematic clips are decoded and
cropped to the output aspect ratio, then hold their last frame if narration
extends them. Still shots retain static/pan/push/pull animation, cuts/fades,
Hindi-capable libass captions and original approved voice/cues. Shot video
segments are joined with exact durations; PCM audio is concatenated before a
single AAC encode. Progress advances during assembly, and an individual shot
failure reports its title. The normal final decode and metadata quality checks
remain mandatory. Caption styling may differ from the old browser renderer.

Set `NARRATED_RENDER_ENGINE=remotion` only if intentionally using the legacy
renderer; FFmpeg is the default. Restart production from the video project after
a failed managed render; unchanged approved assets are reused. For a manual
render, retry its failed render project. Confirm any previously running render
has actually stopped before recovering a stale job. No database reset, model
download or media regeneration is required for this change.

## Creative quality acceptance and 45-second pilot

The guided studio now runs conservative deterministic checks on saved drafts and
shows blockers and warnings beside the corresponding creative step. Corrupted
words (e.g. Hindi and Latin letters fused together), repetitive scene events or
spoken sentences, excessively dense narration (>2.6 words/sec) and repetitive
shot prompts/framing block the respective approval and handoff. Short narration
and long shot holds are warnings, since intentional silence is valid. These
checks do not prove grammatical or semantic quality. A separate bounded local
AI editorial pass evaluates newly generated story and screenplay; failed drafts
are not saved. Screenplay generation can rewrite once with the review feedback.
Set OLLAMA_SCRIPT_REVIEW_MODEL only if a suitable alternative reviewer is already
installed; otherwise the configured writing model performs the second pass. A
small model may still approve bad prose or reject good prose. Always read it.
Manual/imported drafts can be corrected and approved without another model call.

**Test without generating another full episode:**

1. In a Hindi channel, create a new narrated video project without a script.
2. Open Guided episode studio and select **Load cinematic test pilot**. It seeds
   unapproved story, character, environment, screenplay and eight shots at 45
   planned seconds, with one optional LTX headlight shot and timed local sound cues.
   This is an original test, not the full Platform Number 0 story. No provider
   calls or paid credits are used by the load action.
3. Read and approve all five creative steps; approve images for the character
   and location using Generate image or Upload image. For this preloaded pilot,
   upload a matching portrait rather than linking a different character revision:
   changing or regenerating an upstream step invalidates its dependent drafts.
   The UI warns before doing so.
4. In AI Models verify the local neural voice (listen to its Hindi sample) and
   Fresh cinematic character & location shots. Then send to production and start
   the Hybrid workflow.
5. Inspect the images and listen to the audio for each shot. Media has explicit
   Review & approve and Reject actions. A rejected asset cannot render; generate
   a replacement in the video project or import your own authorized image/clip.
   If LTX distorts the headlight or train, use stable camera motion instead.
6. Review the generated preview before requesting final production. Technical
   FFmpeg checks never substitute for creator review: guided episodes require
   human approvals even if Automatic is selected, including the final-preview
   checkpoint. Subtitle cues favor sentence and clause boundaries; timing is
   estimated, not speech aligned. Clean cuts are the default for new editing
   settings; existing explicitly saved fades are preserved.

Confirm coherent Hindi, consistent face/wardrobe, good hand anatomy, distinct
visual beats, readable captions and acceptable voice before starting a long
episode. Existing handed-off projects and media are retained; these changes
will not rewrite old stories or repair already-generated pictures. No new DB
migration, paid API, or mandatory model download is introduced beyond the
existing IPAdapter/Piper setup. The actual cinematic result must be tested on
your local providers.
