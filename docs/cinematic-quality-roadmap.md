# Cinematic production quality (local-first)

This update extends the channel-scoped studio; it does not replace the existing database or pipeline.

## Recommended journey

1. Import a completed story, or create one using a capable writing provider. Review the actual spoken manuscript. Choose 2D layered mode.
2. Generate or upload references. Reuse an approved channel character revision or copy a compatible background from a previous episode. The copied background must be reviewed again; props listed in that background are context, not separate animatable objects.
3. Storyboard: inspect the duration bars; check action, continuity, camera, dialogue, music mood and atmosphere. Atmospheric direction is suggested deterministically, and `none` disables it. Approve the exact stage.
4. Optional eye blink: upload or generate an eyes-closed sprite matching the base pose, approve it, and select Blink = sprite on a base layer. A speaking sprite and human-approved audio remain mandatory for amplitude-based mouth animation. This is cutout animation, not automatic facial rigging.
5. After handoff, Video projects → Storyboard shows a timing strip and current approvals. Fix a 2D shot's camera, atmosphere or adaptive music mood there. Stop running workflows before revision. Approve the new script version and restart production. Camera/effect edits invalidate only the edited shot's composed frame and clip; voice and unchanged approved assets retain their reviews. Music-only edits retain approved media; preview and final render still require regeneration. This is a shot timeline, not a frame-level NLE; original narration and durations are protected after handoff.
6. Review all images, voices and clips, including pronunciation, anatomy, stable pose and scene continuity; technical checks are not an artistic review. Render Settings supports adaptive music and optional speech ducking for fixed tracks. Confirm rights before using external audio tracks.
7. Watch the final preview before publishing. In Analytics, enable YouTube Analytics API in the same Google Cloud project, reconnect with the new read-only Analytics scope, and fetch the watch report. CTR and YouTube Studio's 30-second intro metric can be manually entered with their date range. Notes can include comment themes; notes are not automatically sent into the AI prompt. Recent date-stamped metrics inform topic research when observed view evidence is available. Retention ratios may exceed 100% from rewatching. Missing data remains unavailable, not zero.

## Local benchmark

Run these inside the backend container, one at a time (Pillow and FFmpeg are already required):

```cmd
docker compose exec backend python3 animation/benchmark.py --duration 60
docker compose exec backend python3 animation/benchmark.py --duration 300
docker compose exec backend python3 animation/benchmark.py --duration 900
```

Add `--portrait` for vertical videos. Reports contain wall time, video duration, dimensions/codec and file size; temporary synthetic assets are cleaned automatically. These timings exclude real image generation, TTS, narration mix, captions, approvals, AI inference and publishing. They are not a measure of audience appeal.

For actual production, first complete a 45–60s pilot, then a 3–5 minute story, then a 10–15 minute episode only after the shorter tests succeed. Record wall time by stage, failed jobs, re-generations, seconds of usable output, and manual approval/quality issues. Review script clarity, character continuity, audio, pronunciation, story payoff and final playback. Do not increase parallel GPU workers on the 6 GB laptop until throughput and memory are measured. Scale only after repeatable quality and actual channel retention justify it; no new cloud service or paid API is required for these features.
