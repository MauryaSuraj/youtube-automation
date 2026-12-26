# Character Studio: complete character profiles and sheets

The original character page only saved database rows. It could mark a character approved without generating any assets, and it did not let you correct rejected or approved profiles. The replacement treats the character profile, reviewed identity portrait, individual reference views and compiled sheet as distinct artifacts.

## Update the existing Docker app

From `C:\YoutubeAutomation` on the existing feature branch:

```bat
git switch feature/cinematic-episode-studio
git pull --ff-only origin feature/cinematic-episode-studio
docker compose up -d --build --no-deps backend frontend
docker compose logs --tail=100 backend
curl.exe -s http://localhost:3000/api/v1/health
```

The backend entrypoint deploys the additive Prisma migration. Existing characters, projects and media are preserved. Do not delete volumes, reset Prisma or reinstall ComfyUI. Existing paid-provider credentials are not required. If the app is healthy, open http://localhost:4200/channels, open the relevant workspace and choose Character Studio.

## First acceptance test: Arvind Mishra

1. Select the existing Arvind Mishra from the list. The older version may have a legacy approval but no images. **Edit / new revision** preserves it.
2. Keep the original character description, and click **Generate profile from brief with AI** or enter the data manually. Review the fields; especially check that clothing is not the same text as appearance, age is 32, and the mole is on the right cheekbone. You can use the example in `docs/examples/arvind-mishra-character-profile.json` as a reference; story role, personality and voice direction are example suggestions, not approved story canon.
3. **Save profile & continue**. Required fields must be filled before visual generation. Drafts can be saved even if incomplete. The next screen shows the portrait and seven additional views.
4. **Generate** the identity portrait, or upload a PNG/JPEG. View it at full resolution. Approve only when the face, skin, hairstyle and identifying marks match the profile.
5. **Generate full body front**, check the exact wardrobe, accessories, body framing and face, and approve it as the wardrobe master. Then generate missing views sequentially or one-by-one. The remaining six views use the approved face and wardrobe images plus distinct pose maps. Approve each view separately. Use Request changes with specific feedback. Replacing or rejecting either master archives only its dependent views and the compiled sheet.
6. Once all eight views are approved, click **Compile character sheet**. FFmpeg assembles a labeled 1280 × 960 PNG contact sheet; the original full-resolution individual images are retained. Inspect the sheet, then **Approve complete character**. Approval fails if a view is missing, stale, not reviewed, or its file has changed.
7. To correct a rejected or previously approved profile, use **Edit / new revision**. The latest revision is editable; prior approved versions remain available and earlier production pins are unchanged. The new revision receives a new review and starts with an empty sheet. Use **Reuse previous portrait** to copy the last approved identity image into the new revision, then review it again.
8. Open Guided Episode Studio, approve the story, draft/save the cast. In the character reference cards, choose the approved library revision and click **Link character sheet**. This copies the reviewed appearance, clothing, voice and portrait into that cast slot and pins the approved library version for production. Downstream creative drafts/approvals are reset when changing an approved cast. Earlier manually uploaded single-reference episode characters remain supported. When the episode is sent to production, linked cast members use the existing character version rather than duplicate records.

## Local image quality and hardware

- Initial images use the configured ComfyUI image workflow at 512 × 768. Derived views use their own fresh-latent graph and the approved master as an identity embedding, not the starting latent. Body views use 448 × 672 and OpenPose guidance to reduce memory pressure. The standard sheet includes identity portrait, full front, three-quarter, side, full back, fear, anger and seated pose.
- The existing SD1.5 checkpoint can be used, but character sheet regeneration now requires the face-IPAdapter and body-pose models below. Episode scene generation remains separately configured. This does not guarantee consistent faces or correct anatomy. If a required view is wrong, upload an approved external or manually corrected image rather than approving a bad image.
- Character metadata and shot prompts can be more complete than the local model can follow; expressions/poses entered in the profile are creative direction, while the sheet has the fixed eight views above. Guided cinematic shots select the correct reviewed view via the shot editor (auto or explicit reference view) from the pinned character version. Character-containing shots use fresh generic IPAdapter conditioning rather than studio-portrait img2img; the location is described in the image prompt. Empty shots still use their location image. Multi-character identity conditioning is not supported.
- Generation is synchronous per view, uses the existing GPU scheduler, and the batch button submits one view at a time from the open page, not a durable background pipeline. Each completed image is persisted immediately and can be resumed. A failed inference stops the batch, retains completed views and reports the provider error; do not clear a GPU lock while inference is running.
- The profile draft uses the configured Ollama script model. Review all AI-derived human details rather than assuming correctness. A natural Hindi voice still depends on the configured Piper provider and downloaded voice model; selecting a voice direction on a profile does not generate audio.
- Legacy records with empty assets cannot be used as valid image references. New guided episodes can link a complete dual-reference sheet; already-pinned historical versions and older single-reference episode workflow remain supported for compatibility.

## Correcting portrait-like derivative views

The old shared episode img2img graph used denoise 0.38: the source portrait was
encoded to the starting latent, so a new seed or prompt could still produce a
slightly altered headshot. The new character-only graphs select fresh latents
with denoise 1, a face-focused SD1.5 IPAdapter embedding at view-specific
weights and a separate negative prompt for each angle or expression. All derived views receive original schematic OpenPose maps through ControlNet. The full-body front is the wardrobe anchor; the other six views chain the face and general IPAdapters using the same vision encoder. Head angle and expression guides are schematic and may need corrections. The rear map omits face keypoints and the rear prompt
excludes face details; the front and seated maps guide complete body framing.
The backend verifies that the graphs actually connect these inputs to the
sampler; no silent img2img or text-only fallback is allowed.

1. Ensure the current generation queue is empty and the existing scheduler
   reservation is idle. Pull the updated branch and rebuild backend/frontend.
   When using your Ollama CPU override, include it or use `--no-deps` so it is not
   recreated.
2. In ComfyUI Manager install the compatible
   [ComfyUI_IPAdapter_plus](https://github.com/cubiq/ComfyUI_IPAdapter_plus)
   custom node package if it is not already available. The upstream package is
   maintenance-only; check compatibility with your installed ComfyUI.
3. Run from the repository on the Windows Docker host:

   ```powershell
   powershell -ExecutionPolicy Bypass -File .\scripts\setup-character-views.ps1
   docker restart ai-creator-comfyui
   ```

   The script downloads and checks SHA-256 for the following models directly in
   persisted container storage, skipping already-verified files and resuming
   incomplete downloads. It does not install custom node code or overwrite an
   existing file with a mismatched hash.

   | Model | Folder | Approximate size |
   |---|---|---:|
   | [CLIP ViT-H](https://huggingface.co/h94/IP-Adapter/blob/main/models/image_encoder/model.safetensors) | clip_vision | 2.53 GB |
   | [IPAdapter Plus Face SD1.5](https://huggingface.co/h94/IP-Adapter/blob/main/models/ip-adapter-plus-face_sd15.safetensors) | ipadapter | 98 MB |
   | [IPAdapter Plus SD1.5](https://huggingface.co/h94/IP-Adapter/blob/main/models/ip-adapter-plus_sd15.safetensors) | ipadapter | 98.2 MB |
   | [OpenPose SD1.5 FP16](https://huggingface.co/comfyanonymous/ControlNet-v1-1_fp16_safetensors/blob/main/control_v11p_sd15_openpose_fp16.safetensors) | controlnet | 723 MB |

   Roughly 3.45 GB in total if none are present, or only the 98.2 MB general adapter if the previous three files are present. All views now use pose guidance; the old `-AnglesOnly` flag is retained for command compatibility but also verifies the pose model. No new diffusion checkpoint or paid provider is required.
   Verify the licensed model terms before publication.
4. Refresh **Models & Providers**. The wardrobe master, dual-reference angles/expressions, dual-reference back/seated and cinematic shot reference checks must pass. These checks inspect graphs and required node/model names,
   not GPU inference. The old episode img2img check is separate.
5. Keep a good approved master portrait. Regenerate **Full body front** first.
   Confirm that the result includes the whole head, both shoes and hands with the exact approved wardrobe, then approve it.
   Then test **Side profile** (one visible eye) and **Full body back** (no face
   facing the camera). Use Request changes with specific feedback and then
   Regenerate any wrong existing view; the feedback is included in the prompt.
   Use **Regenerate stale views** to replace derivatives lacking current wardrobe provenance in a batch only after the pilot views look correct. A pending revision can regenerate individual assets without
   replacing the master. For an immutable fully approved character revision,
   create a new revision and use Reuse previous portrait or upload the accepted master.
6. After the first test views are acceptable, generate/review the remaining
   views and compile. Existing images are not automatically replaced or
   assumed defective.

The graphs use SD1.5 and the named compatible adapter and ControlNet. Setting
an SDXL or incompatible global checkpoint requires a compatible separate
workflow; the setup checks cannot infer checkpoint architecture from filenames.
The front master graph can be customized with `COMFYUI_CHARACTER_POSE_WORKFLOW_PATH`. Dual reference views use the packaged `character-dual-pose.json`; the cinematic shot adapter uses the packaged `episode-reference-ipadapter.json`. Both must be compatible with the configured checkpoint. The full-body guide constrains body
landmarks, not the direction of the visible surface: rear/side orientation,
face identity, wardrobe, expressions and fingers still require human review.
A 6 GB GPU may need model offloading; actual runtime/quality is not verified.
If the new graph cannot fit, upload approved images rather than silently
switching to the incorrect portrait-based graph.

## API endpoints

Base: `/api/v1/channels/:channelId/characters`. Session authentication and CSRF apply to mutations. The UI uses these endpoints; do not attach arbitrary server storage filenames.

| Method | Path | Request |
|---|---|---|
| GET | base | List characters, versions, reviews and live assets |
| POST | base | `{name, description, profile}` |
| POST | `/draft-profile` | `{name, brief, existing?}` |
| POST | `/:id/versions` | `{name, description, profile, expectedVersion}` |
| POST | `/:id/versions/:version/views/:view/generate` | `{revision}` |
| POST | `/:id/versions/:version/views/:view/upload` | multipart PNG/JPEG file + revision |
| POST | `/:id/versions/:version/views/:view/review` | `{revision, assetId, approved, comments?}` |
| POST | `/:id/versions/:version/compile-sheet` | `{revision}` |
| GET | `/:id/assets/:assetId/file` | View or download authorized image |
| POST | `/api/v1/approvals/:approvalId/review` | `{status, comments?}` (full sheet required for APPROVED) |

The response contains a structured `profile`, optimistic `sheetRevision`, version `review` and actual `assets` with metadata including review status, identity and wardrobe provenance, SHA-256 and provider. Generation endpoints take the current `sheetRevision`, not the character version number; refresh after each mutation. The compiled sheet manifest references the eight approved view IDs. Episode link: `POST /api/v1/channels/:channelId/video-projects/:projectId/episode/characters/use-library` with `{revision, characterId, versionId, resetLater?}`.

## Test results and limits

Run `npm run build --workspace=backend`, `npm run build --workspace=frontend` and `npm run test --workspace=backend`. On systems with FFmpeg and FFprobe: `TEST_FFMPEG=1 npm run test --workspace=backend -- character-sheet.spec.ts` (Bash syntax). This exercises actual image decode, PNG persistence, sheet assembly and integrity verification using test images and a mocked image provider, not actual neural inference. Test GPU quality separately on the laptop before generating a full episode.

## Portrait generation timeout / GPU reservation recovery

A timeout in the character portrait endpoint may come from a slow ComfyUI
API response, not necessarily a failed render. The provider now gives the prompt
submission 90 seconds and history/queue monitoring GET requests 30 seconds each,
with up to three attempts on transient transport errors. It keeps the same prompt
ID and reservation; it never automatically repeats an ambiguous POST. Overall
image monitoring defaults to 10 minutes, video monitoring to 30 minutes. Explicit
HTTP errors or exhausted transport retries retain the reservation until terminal
execution can be verified. The error identifies the relevant operation and prompt.

The defaults can be overridden in the local .env via
`COMFYUI_SUBMIT_TIMEOUT_MS`, `COMFYUI_MONITOR_REQUEST_TIMEOUT_MS`,
`COMFYUI_IMAGE_GENERATION_TIMEOUT_MS`, and
`COMFYUI_VIDEO_GENERATION_TIMEOUT_MS`. They are monitoring limits, not extra
VRAM or a fix for a hung GPU driver.

From Windows CMD, gather the following before restarting or clearing anything:

```bat
docker logs --since 10m --tail 160 ai-creator-backend
docker logs --since 10m --tail 200 ai-creator-comfyui
curl.exe --max-time 30 -sS http://localhost:8188/queue
nvidia-smi
docker stats --no-stream ai-creator-comfyui ai-creator-ollama ai-creator-backend
```

Use the ComfyUI prompt ID from AI Models > GPU reservation or the backend log,
not the character or application job UUID, to check
`http://localhost:8188/history/<prompt-id>`. If the prompt is still running,
wait; don't submit again. For a terminal job and an empty queue, use
**Recover completed ComfyUI job**. That releases the reservation but does not
automatically import a previous failed request's result; if available, download
the correct image from ComfyUI and upload it in Character Studio. If there is no
terminal history, use the verified shutdown recovery procedure only after
independently stopping all original workers and relevant provider processes.
Never delete the Redis lock by hand.
