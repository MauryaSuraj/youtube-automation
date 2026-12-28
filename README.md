# AI Creator OS — personal YouTube automation

This local stack provides the Angular dashboard, NestJS API, PostgreSQL, Redis,
Ollama, optional ComfyUI, CPU vector animation and neural narration for a
private multi-channel project. Channel automation connects research, idea
selection, scripting, scene production, approvals, editing, final render,
SEO, YouTube scheduling and measured analytics feedback.

**Integration / manual acceptance candidate:** start with
[AutomationGuide.md](docs/AutomationGuide.md) for installation, local provider
setup, a private test channel and the end-to-end acceptance checklist. The
historical phases below describe how the application was built, not how to
manually operate each module in isolation. A configured provider is not proof
of artistic quality; validate a real video on the target laptop before
unattended or public publishing.

## Guided cinematic episode studio

For narrated stories, start a new narrated project and follow the [Guided cinematic episode studio](docs/CinematicEpisodeStudio.md): story, character and environment bibles, screenplay, shot storyboard, approved references, and connected production. Before starting an episode, follow the [cinematic quality setup](docs/CinematicQualitySetup.md) for Hindi voices and reference conditioning.

## Requirements

- Docker Desktop with the WSL 2 engine enabled
- Ubuntu WSL 2 integration enabled in Docker Desktop
- NVIDIA driver with WSL GPU support for GPU acceleration

## Start

1. Copy `.env.example` to `.env`.
2. Change `POSTGRES_PASSWORD` in `.env` to a strong password.
3. From this directory run:

   ```bash
   docker compose config
   docker compose up -d
   docker compose ps
   ```

The Phase 1 application stack now includes the NestJS API and Angular dashboard.

When the containers are running:

- Dashboard: http://localhost:4200
- API health: http://localhost:3000/api/v1/health
- Swagger: http://localhost:3000/api/docs

## Phase 2 — Owner and channels

The backend provides owner setup/login and channel management:

- `POST /api/v1/auth/setup`
- `POST /api/v1/auth/login`
- `GET /api/v1/auth/me`
- `POST /api/v1/auth/logout`
- `GET /api/v1/channels`
- `POST /api/v1/channels`
- `GET /api/v1/channels/:id`
- `PATCH /api/v1/channels/:id`
- `DELETE /api/v1/channels/:id`

Mutating requests require the `X-CSRF-Token` returned by setup or login.
The session is stored in an HTTP-only secure-configurable cookie.

An owner can also be seeded with environment variables:

```bash
docker compose run --rm -e OWNER_EMAIL=owner@example.com \
  -e OWNER_PASSWORD=change-this-owner-password \
  -e OWNER_NAME='AI Creator Owner' \
  backend sh -c 'npx prisma db seed'
```

## Phase 3 — Local AI scripts

The backend exposes Ollama model discovery and channel-scoped script generation:

- `GET /api/v1/ai/providers`
- `GET /api/v1/ai/models`
- `POST /api/v1/channels/:channelId/scripts/generate`
- `GET /api/v1/channels/:channelId/scripts`

Set `OLLAMA_TEXT_MODEL` to an installed model, or select an installed model in
the dashboard. Optional `OLLAMA_RESEARCH_MODEL`, `OLLAMA_SCRIPT_MODEL`,
`OLLAMA_EDITING_MODEL` and `OLLAMA_VISUAL_PROMPT_MODEL` override the general
default for each task. A channel can override these via
`ChannelSettings.aiPromptConfig.models` using `research`, `script`, `editing`,
and `visualPrompt` keys. An explicit request takes precedence. Unavailable
models are rejected rather than substituted. Discovery does not change the
database default. Script language and scene structure are validated before
storage; near-duplicate narration is flagged for review.

## Phase 4 — Research and content intelligence

The backend provides channel-scoped research and planning APIs:

- `GET /api/v1/channels/:channelId/competitors`
- `POST /api/v1/channels/:channelId/competitors`
- `DELETE /api/v1/channels/:channelId/competitors/:competitorId`
- `POST /api/v1/channels/:channelId/research`
- `GET /api/v1/channels/:channelId/research`
- `GET /api/v1/channels/:channelId/ideas`
- `PATCH /api/v1/ideas/:ideaId`
- `GET /api/v1/channels/:channelId/calendar`
- `POST /api/v1/channels/:channelId/calendar`

Research is stored as auditable runs. Manual sources are marked unverified until
the owner supplies and confirms them. Ollama-generated demand or relevance values
are AI estimates and must not be presented as measured YouTube statistics.

## Phase 6 — Scene image and voice generation

Media generation APIs use BullMQ and Redis:

- `GET /api/v1/media/providers/health`
- `POST /api/v1/channels/:channelId/scripts/:scriptId/scenes/:sceneId/generate-image`
- `POST /api/v1/channels/:channelId/scripts/:scriptId/scenes/:sceneId/generate-voice`
- `GET /api/v1/channels/:channelId/media/jobs`
- `GET /api/v1/channels/:channelId/media/assets`

App-controlled Ollama and ComfyUI inference share a renewable 45-second Redis
GPU lease and an owner-matched PostgreSQL reservation. The worker renews the
lease every 15 seconds. The PostgreSQL reservation does not expire: losing or
expiring the Redis lease alone cannot permit competing app-controlled inference.
Confirmed request rejections release both; uncertain provider outcomes retain
the database reservation. ComfyUI execution errors release the reservation only
after the prompt is absent from both its running and pending queues.
`GPU_WAIT_TIMEOUT_MS` controls how long a request waits for the GPU, from 0 to
3,600,000 milliseconds; the default is 120,000. Startup reports an existing
or stale reservation without releasing it.

The Models & Providers page can request recovery for a tracked ComfyUI prompt
only when the recorded endpoint matches, the worker heartbeat is at least one
minute old, the provider has terminal prompt history, its queue is empty, and
the reservation has not changed during verification. The endpoint must still
refer to the original provider instance; a URL alone cannot prove this after
network reconfiguration. A stale heartbeat alone is not proof of completion.
The image provider records a client-generated prompt ID before submission;
servers that return a different ID are tracked under their returned ID. A lost
response from a server that ignores client IDs can still leave execution
uncertain, so absent history is never treated as proof that no work started.

For an unknown Ollama or ComfyUI reservation, **Recover after verified
shutdown** is an operator-assisted last resort. Independently stop the original
backend worker and provider instance, verify that their GPU work and any
external GPU work have ended, then restart services. The control requires an
exact typed confirmation, an empty configured ComfyUI queue and no models loaded
in Ollama. Database reservations also require a heartbeat at least five minutes
old. Redis-only legacy locks have no heartbeat or provider identity; proceed
only after independently identifying and stopping the original workers and
providers. These checks do not
prove that a stopped or rerouted process is gone; incorrect confirmation can
allow overlapping GPU work. Recovery is audited, refuses ownership or heartbeat
changes, and retains the database fence if verification or audit fails.
Legacy recovery first creates a temporary database fence and checks Redis
ownership; an interrupted recovery may leave this fence for further inspection.
Untracked prompts, old reservations without endpoint information, Ollama
timeouts and other uncertain states require manual investigation. External
tools and direct ComfyUI/Ollama requests do not participate in this scheduler.
Ollama requests use `keep_alive: 0` to request model unloading.
Do not run older backend workers alongside this version: all workers must use
the database fence for the lease-expiry safeguard to work.

ComfyUI:

1. Start the image-generation profile.
2. Set `COMFYUI_ENABLED=true`.
3. Provide a real ComfyUI API workflow JSON through `COMFYUI_WORKFLOW_PATH`.
4. Use `{{prompt}}` and `{{negative_prompt}}` as the text inputs of separate
   CLIP nodes. The provider sets dimensions and seed on parsed nodes.
5. Optionally configure `COMFYUI_CHECKPOINT`, `COMFYUI_SAMPLER`, and
   `COMFYUI_STEPS`. The image API accepts an optional numeric `seed`; otherwise
   each generation uses a new seed. Channel aspect ratios `16:9` and `9:16`
   select landscape and portrait dimensions.

The supplied versioned character and background workflows are starting
text-to-image templates, not reference-conditioning workflows. Character
reference paths are not consumed; metadata reports `referenceConditioning:
false`. No custom nodes are installed. Scene prompts are translated into an
English visual prompt by the configured local model, and the original source
and generated prompt are recorded in asset metadata.

eSpeak NG (CPU TTS):

1. The backend image includes `espeak-ng`.
2. eSpeak is a preview-quality provider. `hi`, `hi-IN`, and `Hindi` map to
   Hindi; unsupported languages are rejected.
3. Optional environment variables:
   `ESPEAK_EXECUTABLE_PATH=espeak-ng`,
   `ESPEAK_WORDS_PER_MINUTE=150`.
4. To select Piper, configure `VOICE_PROVIDER=piper`,
   `PIPER_EXECUTABLE_PATH`, and `PIPER_VOICE_MODEL_PATH`. The model's adjacent
   `.json` file must identify a compatible Hindi voice. The image does not
   install Piper or download voice models. Audio metadata includes measured
   duration and sample rate.

Providers return explicit unavailable or failed states. The system never creates
placeholder images or audio and preserves existing scene assets during
regeneration.

## Phase 7 — Render Studio

Select a channel in the dashboard, open Render Studio, create a project from a
script with a scene breakdown, and start a render. Approve the current script
before generating production assets, then review and approve each image and
voice asset in the Media Library. Each scene needs approved assets for its
current script and scene revision; legacy assets without revision metadata
remain accessible but must be regenerated for production. Editing a scene
creates a new draft script revision and requires reapproval. If voice audio is
longer than its scene, the rendered scene extends to the next whole second to
preserve the audio; the saved storyboard duration is unchanged. Narrated renders
use sequential local FFmpeg shot assembly by default. Remotion/Chromium remains
an optional legacy renderer (`NARRATED_RENDER_ENGINE=remotion`), and visual
stories continue to use verified video clips with FFmpeg. No paid APIs are used
for assembly.

The project page reports queue state and errors and links to the MP4, thumbnail
and SRT through authenticated endpoints. Narrated rendering preserves the approved
media, motion, captions, held final clip frames, narration and timed effects.
The local editing audio library can mix creator-provided licensed tracks. Caption
timings are estimated from narration duration, not speech-aligned word timestamps;
the FFmpeg caption styling differs slightly from the Remotion browser styling.
Review the whole picture, voice and subtitle timing manually; the automated
checks validate decoding, streams, format and duration, not artistic quality.

Files are stored in the media volume under
`projects/<project-id>/renders/<job-id>/output/`. Successful rerenders replace
the project's output references; older files remain on disk. A render uses one
worker, and failed jobs can be started again from the dashboard.

New media and render requests persist a dispatch record in the same database
transaction as the job. A background dispatcher retries Redis failures with
backoff and uses the same BullMQ job ID on replay. A queued response means the
request is saved, not necessarily that Redis has accepted it yet; dispatch
errors appear on the job. Apply Prisma migrations before deploying this change.
Queued media rechecks script approval and scene revision before inference; new
queued renders reject a changed script version.
Never-started media and render jobs can be cancelled from their respective
pages. Cancellation atomically marks the job and its pending asset or render
project; previously approved assets and outputs are not deleted. A cancelled
render project can be queued again. A running ComfyUI image job can also receive
a cancellation request. The worker targets only that prompt and marks the job
cancelled after ComfyUI accepts cancellation and the prompt leaves its queue.
Cancellation is best-effort: a job already finishing may complete normally. If
the provider response or queue state cannot be verified, the job is marked
failed without retry and its GPU reservation is retained when execution is
uncertain. Inspect the provider and reservation before recovery. Running voice
and render jobs cannot be cancelled this way. This requires a ComfyUI version
supporting `POST /api/jobs/{job_id}/cancel` and the media cancellation
migration; unsupported providers fail safely rather than using global interrupt.
Image inference with an uncertain provider outcome is not automatically
retried, even when cancellation was not requested.
A queue entry already dispatched or racing with cancellation may remain in
BullMQ and be retried before it fails; current workers refuse to claim its
cancelled database job. Deploy matching backend workers before relying on this
safeguard.
If a previously dispatched queue entry is missing, never-started eSpeak preview
jobs can be restored. Legacy or already-started jobs with missing, terminal or
inconsistent queue entries are reported for operator review, not restarted
automatically. Existing provider errors are preserved. Outbox and BullMQ job
records are retained indefinitely until a safe archival policy is implemented;
monitor database and Redis disk usage. The scheduler does not manage GPU usage
by external programs.

For an already-started job, use **Recover stopped job** or **Recover stopped
render** only after independently verifying that its worker and all associated
provider or render processes have stopped. The control requires confirmation
and refuses queue entries that are still active, waiting or delayed, or whose
state cannot be checked. It marks the job failed; it does not stop processes,
retry work or release a GPU reservation. Worker database updates are fenced by
attempt, and ready assets and existing render outputs are retained. The
operator must separately investigate any uncertain GPU reservation before
starting more inference; a queue state or stale heartbeat alone is not proof
that external work has stopped.

The authenticated `GET /api/v1/media/providers/health` endpoint and Models &
Providers page separately report ComfyUI connectivity and configuration checks.
They inspect the configured workflow's required nodes and placeholders and
compare its checkpoint and sampler with ComfyUI's installed choices. Use
**Refresh checks** after changing the configuration or installing a checkpoint.
These checks do not submit a workflow or guarantee successful inference,
available GPU memory, or image quality.
The same page reports media-storage write checks and available filesystem
capacity when the operating system can provide it.
The authenticated `GET /api/v1/media/providers/gpu` endpoint and Models &
Providers page show a scheduler snapshot, provider, ComfyUI prompt ID when
available, and last worker heartbeat. A heartbeat does not confirm that an
external provider has stopped or is healthy. Ollama does not expose a tracked
job ID here, and a crash before a ComfyUI prompt ID is saved leaves its state
unknown. Never clear a reservation based only on an old heartbeat.
Script generation currently requests an outline in one model
call; it does not yet generate each scene in a separate call. Near-duplicate
warnings are heuristic and require manual review.

## Video projects

For a narration-free Shorts workflow with imported moving clips, see [Visual Story Workflow](docs/VisualStoryWorkflow.md).

The Video Projects workspace creates a channel-owned project before a script
exists. An existing idea, calendar entry and script can be linked; a calendar
entry supplies its idea automatically. A script or calendar entry can belong to
only one video project, and an attached script cannot be replaced. Existing
scripts, renders and media are not moved or deleted.

Edit a project's title, idea or calendar link from its workspace. The idea is
locked once a script or workflow exists, and a linked calendar entry must match
the selected idea. The storyboard tab can edit scenes and assign channel
characters; saving creates a draft script version requiring approval again.
Existing media may need regeneration. Concurrent scene edits are rejected when
the script version changes.

The workspace derives the next stage from the current script approval, scenes
and approved image/voice revisions. It can create scenes and request media
through the existing APIs, and links to script review, script-scoped media and
Render Studio. Asset approval metadata is checked, but file existence, audio
validity and render freshness are still checked separately during production.
Generate a script from the project workspace to prefill the topic, use the
linked idea as context and attach the resulting draft automatically. If the
project changes during generation, the transaction is rejected and the draft
is not saved. Recent media jobs and the latest job for each render project show
their progress and errors in the workspace.

The production workflow can coordinate script, storyboard, media, preview and
final-render stages. Script and media approval and explicit preview review are
still required. Publishing, timeline editing and analytics are not implemented.

Back up the database and wait for active jobs to finish before upgrading the
shared stack. Apply Prisma migrations, including
`20261220220000_video_project_context_version`, before starting this version;
the Compose backend entrypoint runs `prisma migrate deploy` at startup. Existing
render projects are not automatically converted to video projects; attach their
script to a new video project to view associated renders.

## Where generated data is stored

PostgreSQL stores structured records:

- Scripts and script versions: `scripts`, `script_versions`
- Scene breakdowns: `script_scenes`
- Characters and versions: `characters`, `character_versions`
- Jobs and progress: `media_jobs`
- Asset metadata: `media_assets`
- BullMQ queue state: Redis

Generated image/audio binary files are stored in the Docker volume
`ai-creator_media_storage` at `/data/storage` inside the backend container.
Relative examples:

```text
channels/shared/images/<uuid>.png
channels/shared/audio/<uuid>.wav
```

Assets are available only to authenticated owner sessions:

```text
GET /api/v1/channels/:channelId/media/assets/:assetId/file
```

Inspect the Docker volume on the host with:

```bash
docker volume inspect ai-creator_media_storage
```

The database, Redis, and Ollama ports are bound to `127.0.0.1`, so they are not exposed
on your LAN by default.

## Verify GPU passthrough

Run this separately in PowerShell:

```powershell
docker run --rm --gpus all nvidia/cuda:12.8.1-base-ubuntu24.04 nvidia-smi
```

If the GPU test fails, first remove `gpus: all` from the `ollama` service and start Ollama
on CPU. Do not install a separate CUDA toolkit just because the container test fails.

## Download a small model

After Ollama is healthy:

```bash
docker exec -it ai-creator-ollama ollama pull qwen2.5:3b
```

Model names and availability can change; this is a modest starting model to benchmark,
not a final model choice. Your laptop has 16 GB system RAM and 6 GB VRAM, so avoid running
Ollama and image generation concurrently until memory use has been measured.

## Optional ComfyUI

After GPU passthrough is verified, start the optional community ComfyUI image:

```bash
docker compose --profile image-generation up -d comfyui
```

Open http://localhost:8188. This image is community-maintained, not an official ComfyUI
image. If it fails or its image tag changes, disable this service and we can pin a tested
image/build in a later setup step.

## Useful commands

```bash
docker compose logs -f

docker compose logs -f ollama

docker compose down                 # keeps named volumes/data

docker compose down -v              # DELETES database, Redis, model and ComfyUI data
```

## Connection values for future NestJS app

- PostgreSQL host inside Compose: `postgres`, port `5432`
- Redis host inside Compose: `redis`, port `6379`
- Ollama host inside Compose: `ollama`, port `11434`
- Ollama base URL: `http://ollama:11434`

Do not use `localhost` as the hostname from another container; use the Compose service name.

### Channel workspace and dual-reference cinematic character testing

Open **My Channels**, choose a workspace, then use the channel-specific tools.
See [Channel workspace acceptance](docs/ChannelWorkspaceAcceptance.md) and
[Character Studio](docs/CharacterStudio.md) for the safe Docker update, model
setup, automated checks and the first 30-second pilot.

### Layered 2D animation & expressive Hindi voice
See [Layered 2D & Voice Studio](docs/Layered2DVoiceStudio.md) for channel-level setup, the optional local Indic Parler model, reviewable cutout composition and pilot testing. The existing cinematic pipeline remains available.

### Situation-aware music
See [Adaptive background music](docs/AdaptiveMusic.md) for an opt-in local score that follows the storyboard mood, supports registered authorized music files, previews each mood and ducks during dialogue.

### Import an externally written story
Upload an original manuscript (TXT, Markdown, DOCX, PDF or text screenshot) or an episode JSON package in the channel's narrated video project. Background preparation preserves source speech, saves completed creative units and hands off to the existing production workflow after reference review. See [Story-to-video import](docs/StoryImport.md) for supported formats, limits, recovery and the retained visual/audio review gates.
