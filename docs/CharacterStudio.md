# Character Studio: complete character profiles and sheets

The original character page only saved database rows. It could mark a character approved without generating any assets, and it did not let you correct rejected or approved profiles. The replacement treats the character profile, reviewed identity portrait, individual reference views and compiled sheet as distinct artifacts.

## Update the existing Docker app

From `C:\YoutubeAutomation` on the existing feature branch:

```bat
git switch feature/cinematic-episode-studio
git pull --ff-only origin feature/cinematic-episode-studio
docker compose up -d --build backend frontend
docker compose logs --tail=100 backend
curl.exe -s http://localhost:3000/api/v1/health
```

The backend entrypoint deploys the additive Prisma migration. Existing characters, projects and media are preserved. Do not delete volumes, reset Prisma or reinstall ComfyUI. Existing paid-provider credentials are not required. If the app is healthy, open http://localhost:4200/characters and select the relevant channel.

## First acceptance test: Arvind Mishra

1. Select the existing Arvind Mishra from the list. The older version may have a legacy approval but no images. **Edit / new revision** preserves it.
2. Keep the original character description, and click **Generate profile from brief with AI** or enter the data manually. Review the fields; especially check that clothing is not the same text as appearance, age is 32, and the mole is on the right cheekbone. You can use the example in `docs/examples/arvind-mishra-character-profile.json` as a reference; story role, personality and voice direction are example suggestions, not approved story canon.
3. **Save profile & continue**. Required fields must be filled before visual generation. Drafts can be saved even if incomplete. The next screen shows the portrait and seven additional views.
4. **Generate** the identity portrait, or upload a PNG/JPEG. View it at full resolution. Approve only when the face, skin, hairstyle and identifying marks match the profile.
5. **Generate missing views** sequentially, or generate/upload them one by one. The approved identity image is passed into the configured reference-conditioning ComfyUI workflow. Approve each view separately. Use Regenerate or Request changes for incorrect views. Replacing or rejecting the master archives its dependent views.
6. Once all eight views are approved, click **Compile character sheet**. FFmpeg assembles a labeled 1280 × 960 PNG contact sheet; the original full-resolution individual images are retained. Inspect the sheet, then **Approve complete character**. Approval fails if a view is missing, stale, not reviewed, or its file has changed.
7. To correct a rejected or previously approved profile, use **Edit / new revision**. The latest revision is editable; prior approved versions remain available and earlier production pins are unchanged. The new revision receives a new review and starts with an empty sheet.
8. Open Guided Episode Studio, approve the story, draft/save the cast. In the character reference cards, choose the approved library revision and click **Link character sheet**. This copies the reviewed appearance, clothing, voice and portrait into that cast slot and pins the approved library version for production. Downstream creative drafts/approvals are reset when changing an approved cast. Earlier manually uploaded single-reference episode characters remain supported. When the episode is sent to production, linked cast members use the existing character version rather than duplicate records.

## Local image quality and hardware

- Initial images use the configured ComfyUI image workflow at 512 × 768; other views use the approved master as actual reference input. The standard sheet includes identity portrait, full front, three-quarter, side, full back, fear, anger and seated pose.
- The existing SD1.5 image checkpoint can be used. The default reference workflow is img2img; with the relatively low denoise setting, a side/back or full-body shot may remain too close to the portrait pose. This does not guarantee consistent faces or anatomy. The optional IPAdapter workflow from the cinematic quality setup is a better identity-conditioning experiment when its nodes/models are installed. If a required view is wrong, upload an approved external or manually corrected image rather than approving a bad image.
- Character metadata and shot prompts can be more complete than the local model can follow; expressions/poses entered in the profile are creative direction, while the sheet has the fixed eight views above. Scene conditioning currently uses the single master portrait, not the whole contact sheet, and does not support reliable multi-character identity conditioning.
- Generation is synchronous per view, uses the existing GPU scheduler, and the batch button submits one view at a time from the open page, not a durable background pipeline. Each completed image is persisted immediately and can be resumed. A failed inference stops the batch, retains completed views and reports the provider error; do not clear a GPU lock while inference is running.
- The profile draft uses the configured Ollama script model. Review all AI-derived human details rather than assuming correctness. A natural Hindi voice still depends on the configured Piper provider and downloaded voice model; selecting a voice direction on a profile does not generate audio.
- Legacy records with empty assets cannot be used as valid image references. New guided episodes can link a complete sheet; older single-reference episode workflow is preserved for compatibility.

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

The response contains a structured `profile`, optimistic `sheetRevision`, version `review` and actual `assets` with metadata including review status, master provenance, SHA-256 and provider. Generation endpoints take the current `sheetRevision`, not the character version number; refresh after each mutation. The compiled sheet manifest references the eight approved view IDs. Episode link: `POST /api/v1/channels/:channelId/video-projects/:projectId/episode/characters/use-library` with `{revision, characterId, versionId, resetLater?}`.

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
