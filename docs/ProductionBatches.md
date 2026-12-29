# Production quality, publishing and reliability batches

These changes extend the existing channel workspace and preserve approved manuscript text. They do not add another paid provider or replace the studio.

## Upgrade
Pull the branch, back up the database and media volume, then rebuild backend and frontend with Docker Compose. The normal backend startup migration adds optional publication metadata, packaging approval time and audience refresh attempt time. Existing approvals and files are not deleted. Existing automation policies do not automatically opt into the new approval or analytics options; review them before enabling uploads.

## 1. Production
- In Guided Episode Studio, approve the writing, references and shot layouts, then hand off. Generate and review the composed shot image and voice before generating its 2D clip. Every new clip is tied to the exact approved image and spoken recording. The measured WAV (not the provider's duration claim) sets the effective shot duration, rounded up, to cover speech without altering words or speeding them up.
- Storyboard shows planned and measured durations. Speech over the 30-second compositor limit requires a reviewed shot split in an episode revision; the software suggests the minimum number of shots but does not automatically rewrite the manuscript. Existing clips may hold their last frame in the final renderer; regenerate them for current audio-driven motion.
- The 2D compositor shares pose anchors across blink/speaking sprites, rejects incompatible canvas/silhouette inputs, uses recording amplitude for mouth movement, and supports subtle lean-in and recoil. This is not a full character rig, phoneme-accurate lip sync, or free full-body animation. Authored still shots are allowed; blank frames remain invalid.
- Long Indic Parler speaker lines are split at sentence/word boundaries within the existing 600-character request limit, then concatenated. Speaker identity, pronunciation text, emotion and pace are preserved. The voice provider must still be available and its performance reviewed.
- Optional local ASR: set `SPEECH_REVIEW_URL=http://speech-review:5001` in the backend environment and run `docker compose --profile speech-review up -d --build speech-review backend`. The first model download needs network access. When recognition exactly matches the approved words, captions use corresponding timestamps and pauses. Otherwise they use measured speaker segments if matched, or a labeled proportional estimate. No recognition output replaces approved speech.
- Render Settings supports previews of the bounded original procedural sound library. Automatic sound-cue mapping recognizes specific English/Hindi cues; unsupported or ambiguous instructions are surfaced rather than silently replaced. Adaptive music still uses the existing score settings; verify your final mix. No arbitrary sound-generation model is introduced.

## 2. Publishing and feedback
- Publishing: preview a landscape thumbnail based on your actual final-render frame. Choose left, right or bottom title placement, an accent color and short text. The exact design and bytes must be approved; changed previews/render inputs invalidate approval. Preview the final video and approve packaging. This is an original frame-based composer, not a separate AI art generator.
- Automation: enable **Require packaging review** before automatic upload. Explicit review of the output and SEO is separate from editing the SEO. A manual upload remains an explicit action. Old policies retain their original behavior until edited.
- Enable **Automatically sync audience reports** per channel if desired. Only published videos on active connected channels are eligible, one per worker scan and at most one attempted refresh per video per day. Enable the YouTube Analytics API and reconnect to grant the appropriate read-only scope. Successful last-known data stays intact on failure, with a separate status. Existing evidence-linked research consumes measured own-channel reports when available, not fabricated competitor analytics.

## 3. Reliability and verification
- Existing approved media remains reviewable. Changed image/voice dependencies cannot silently select a stale new 2D clip. Guided production queues clips only after the base reviews, and does not skip outstanding clip review.
- Expired preparing automation runs with existing projects can return to production inspection rather than create another project. GPU uncertainty and upload reconciliation protections remain in place.
- Backend: `npm run prisma:generate`, `npm run build`, `npm test` inside backend. Frontend: `npm run build`, `npm test` inside frontend. Tests use fixtures, local FFmpeg/Python and mocked providers where appropriate.
- A live Hindi voice, ComfyUI, OAuth/Analytics and private YouTube upload pilot on the actual laptop is still necessary. Test a 45–60-second project first; do not infer cinematic quality or expected views from successful builds.
