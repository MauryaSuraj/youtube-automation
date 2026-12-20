# AI Creator - Docker foundation

This local stack provides the Angular dashboard, NestJS API, PostgreSQL, Redis,
Ollama and optional ComfyUI image generation for a private multi-channel project.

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

App-controlled Ollama and ComfyUI inference share a Redis GPU lock. The lock
has no automatic expiry: after a crash, timeout, or inference error it is
deliberately retained because the external inference may still be running.
Check both providers and all jobs before an operator clears the
`ai-creator:gpu:inference` Redis key. External tools and direct ComfyUI/Ollama
requests do not participate in this lock. Ollama requests use `keep_alive: 0`
to request model unloading after generation.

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
creates a new draft script revision and requires reapproval. Voice audio must fit within the scene's
duration; otherwise rendering fails instead of truncating it. Rendering uses
local Remotion, Chromium and FFmpeg from the backend image, not paid APIs.

The project page reports queue state and errors and links to the MP4, thumbnail
and SRT through authenticated endpoints. The video includes one subtitle per
scene; cues use scene boundaries, not word-level narration timing. Current
renders use one voice track per scene: music, separate dialogue and sound effect
mixing are not yet supported. Review the picture, voice and subtitle timing
manually; the automated checks validate decoding, streams, format and duration,
not artistic quality.

Files are stored in the media volume under
`projects/<project-id>/renders/<job-id>/output/`. Successful rerenders replace
the project's output references; older files remain on disk. A render uses one
worker, and failed jobs can be started again from the dashboard.

Media requests persist jobs before dispatch and retry provider failures, but a
process crash between database commit and queue dispatch can leave a pending
record that requires operator investigation. Worker crashes may also leave
job state requiring reconciliation. The scheduler does not manage GPU usage
by programs outside this application and cannot guarantee exclusion across
Redis data loss. Script generation currently requests an outline in one model
call; it does not yet generate each scene in a separate call. Near-duplicate
warnings are heuristic and require manual review.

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
