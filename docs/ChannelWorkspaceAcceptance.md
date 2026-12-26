# Channel workspace and cinematic character acceptance

## Update safely

Pull `feature/cinematic-episode-studio` and rebuild only the application containers, not databases, Ollama or ComfyUI:

```bat
git switch feature/cinematic-episode-studio
git pull --ff-only origin feature/cinematic-episode-studio
docker compose up -d --build --no-deps backend frontend
```

Once the GPU reservation and ComfyUI queue are idle, run:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\setup-character-views.ps1
docker restart ai-creator-comfyui
```

Previously verified files are reused. The new adapter is about 98.2 MB; no new diffusion checkpoint or paid service. There is no new database migration.

## Browser acceptance (owner's Docker host)

1. Open http://localhost:4200/channels. Open Hindi Horror Stories and verify Overview, Research, Calendar, Video Projects, Script Studio, Character Studio, Media, Render Studio, editing preferences, approvals, publishing, analytics and automation are inside `/channels/<id>/...`. Models & Providers is intentionally global (shared hardware).
2. Switch to another owned channel. Verify its dashboard starts without the previous project's ID, and data lists only its resources. Navigate backwards/forwards and reload a scoped bookmark. An unrelated channel ID should return you to My Channels. Older bookmarks redirect to the selected channel while preserving query parameters.
3. Check Models & Providers for the wardrobe, dual-reference and cinematic reference workflows; no GPU quality result is inferred from configuration checks.
4. In Character Studio, if Arvind's current revision is already finalized, choose Edit / new revision and save the profile. Use Reuse previous portrait and approve the copied portrait. In a pending revision keep the original good portrait.
5. Generate and approve the full-body front. Check charcoal zip jacket, grey crew-neck sweater, navy jeans, brown shoes, watch and olive backpack against the profile. Reject the image with feedback if wrong. Check that two masters are necessary for derivative generation.
6. Generate profile, fear and back one by one, inspect one visible eye in side profile, believable fear, rear orientation and unchanged outfit. Test request changes and regenerate. Generate the remaining three when the pilot passes. Compile and approve the sheet. A stale derivative may not pass approval; changing either master invalidates its downstream images.
7. Link the new approved sheet to an episode cast slot, approve the creative stages and create a short 30-second set of shots. Choose explicit reference views or auto in shot editor. Review the generated stills in Media Library, verify displayed reference selection, approve, then request LTX animation only where warranted. Render with FFmpeg; inspect identity, transitions and audio manually.

## Shared-repository inspired features

This branch contains native NestJS implementations rather than a separate external SKILL.md execution environment. The automated checks cover competitor/trend evidence, missing API keys and quota failures, current-channel measured feedback, estimated research ideas, honest SEO fallback, encrypted OAuth context, upload offset/resume, publication synchronization, and automation prerequisites. These are deterministic offline fixtures/mock provider tests, not live YouTube or Ollama execution.

On the Docker host:
- Research & Ideas: run original Hindi horror topic research without live evidence using the local model. Verify output ideas, score labels, and project creation. For verified evidence supply your own YouTube Data API key and add a real UC channel ID. Never treat unverified demand scores as measured views.
- Publishing: prepare metadata only after an approved final render. Review the title, description and tags. OAuth/private upload is an optional separate test; do not upload publicly merely to test.
- Analytics: verify unavailable counters are shown as missing. Once your own uploaded videos have comparable measurements, refresh research and check own-channel evidence.
- Run automatic production in manual/hybrid review mode until the entire 30-second pilot passes.

## Automated checks

```bash
npm run build --workspace=backend
npm run build --workspace=frontend
TEST_FFMPEG=1 npm run test --workspace=backend
npm run test:workspace --workspace=frontend
```

The workspace tests invoke the actual Angular guards with injected fixtures (no live browser). Build checks validate Angular templates and TypeScript. Local ComfyUI output, expressive accuracy, real YouTube API/OAuth and the GPU memory footprint of combined adapters remain hardware/account acceptance tests. Failed visual checks should stop production; no geometry sketch, adapter or exact-file duplicate detection guarantees face or garment consistency.
