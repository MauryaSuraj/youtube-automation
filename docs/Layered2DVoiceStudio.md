# Layered 2D & Hindi Voice Studio — local test guide

This branch extends the cinematic episode studio; there is no second application or database. Existing scripts, media, rendered projects, settings and Docker volumes are retained. No schema migration is required. New channel preferences live in the existing `ChannelSettings.aiPromptConfig.productionStudio` JSON; each guided episode and handoff snapshots the creative plan, voice direction, approved references and their SHA-256 hashes.

## Start the application

From the existing repository on Windows (PowerShell or CMD), after committing/stashing local modifications:

```bat
git fetch origin
git switch feature/2d-animation-voice-studio
git pull --ff-only origin feature/2d-animation-voice-studio
docker compose up -d --build backend frontend
```

If the branch is not yet local, use `git switch -c feature/2d-animation-voice-studio --track origin/feature/2d-animation-voice-studio` instead. Do not remove volumes or replace your existing .env.

For generated 2D artwork, keep the existing ComfyUI installation. It is needed only for reference generation, not CPU composition. PNG cutouts and backgrounds can also be uploaded without ComfyUI. Art quality depends on the checkpoint and prompts. A 2D style prompt is not a new image checkpoint.

## Optional local expressive Hindi TTS (first benchmark)

```bat
docker compose --profile expressive-voice up -d --build indic-parler
docker compose logs -f indic-parler
```

The service downloads AI4Bharat Indic Parler-TTS weights into its own persistent model volume, with CPU PyTorch; no paid synthesis API is used. The model may require accepting Hugging Face access terms and setting `HF_TOKEN` in .env if downloads are gated. Model source: https://huggingface.co/ai4bharat/indic-parler-tts . Code is pinned to the official Parler-TTS source commit. The heavy model/service build and inference need validation on your machine; CPU inference may be slow and uses significant system RAM. Do not launch other demanding GPU or CPU jobs during the first voice benchmark on a 16 GB laptop. This profile does not request GPU access. Stop it when not using it with `docker compose stop indic-parler`.

Go to the chosen channel → **Animation & Voice**. Select 2D illustrated cutout mode and Indic Parler; listen to the same Hindi sample in Rohit, Divya, Aman and Rani, and try suspense vs neutral delivery. Save channel defaults only after hearing an acceptable result. Emotion and speed are descriptive model instructions, not deterministic numerical controls. If the model fails, use the existing installed Piper neural voices (without expressive emotion controls) or explicitly use preview eSpeak. No automatic provider substitution occurs.

Pronunciation overrides affect only spoken input, not approved text/subtitles. Each line is `original = spoken replacement`. The actual spoken variant is stored in speaker metadata.

## Guided production

1. Create a new narrated video project and open Guided Episode Studio. Select **2D illustrated cutout animation**. The channel defaults are applied in the brief; changing defaults later doesn't change handed-off episodes.
2. Write/generate and approve story, cast and environments. The prefilled Hindi 45-second test pilot is available in 2D mode as well; its original fictional story is not the complete Platform Number 0 canon.
3. Generate or upload one full-body sprite per character. A transparent PNG is best. For AI-generated sprites request a perfectly flat bright green background, no green clothing, one isolated person, head and feet visible, no shadows outside the silhouette. An alpha/green background check blocks invalid approvals. Generate/upload empty illustrated backgrounds separately. For distinct object inserts, make separate environments (the pilot does this).
4. Optional: approve expression/pose cutouts (fear, anger, profile, back, seated). Generated variants use the approved base reference through the existing fresh IPAdapter workflow; if missing or poor, upload a matching sprite. Replacing the base invalidates derived references.
5. Generate/review screenplay and storyboard. The 2D engine uses up to 3 independently placed character layers per shot. Each layer has normalized horizontal position, foot position, relative height, a selected sprite view, and motion (still, breathe, slide left/right). Camera: static, slow push/pull, pan left/right. Every used background, base and selected variant must be approved. For more variety, write distinct backgrounds and choose character pose/scale deliberately.
6. Optional mouth animation: upload an approved **speaking** sprite matching the base exactly (same pose, dimensions, silhouette; only open-mouth change). Set that character's layer to base + amplitude mouth animation on a shot containing their dialogue. The system requires speaker timing and a reviewed voice asset before video synthesis and toggles between the two sprites using waveform energy during that speaker's dialogue only. This is limited cutout mouth flapping, **not phoneme/viseme sync**, nor automatic skeletal rigging.
7. Select voice models for the cast and shot emotion/pace; approve the shot plan. Hand off to production. The hybrid workflow prepares voice and composed PNG frames; review them in Media, then generate/review 2D clips. For mouth animation, approve the voice first. If a recording exceeds the planned mouth-animation shot, change creative timing in a new guided plan or use a reviewed imported clip.
8. Start/continue the existing preview render, inspect the complete audio, captions, pacing, sound cues and artwork, approve preview/final, then use the existing SEO/publishing controls. The final renderer pins exact approved media and rejects changed reference hashes or stale dialogue-synced clips.

The compositor renders 960×540 or 540×960, 24 fps, 1–30 seconds per shot with CPU Pillow+FFmpeg; final renderer scales to requested delivery format. Multiple layers preserve identity without re-diffusing faces, but are flat cutouts: not full walk cycles, hand gestures, precise mouth phonemes, body rigging, full parallax depth or arbitrary object animation. Use separately approved poses, background variants and imported original clips for shots beyond these constraints. Layouts are editable before handoff; handed-off layer plans are frozen, and corrections require a new guided episode or an approved replacement clip.

When an automated research run uses a narrated channel with layered 2D defaults, it creates a guided episode and waits for creative review/handoff; it does not silently run the legacy image pipeline. After handoff the normal hybrid workflow starts; publishing still obeys the existing channel policy and consent gates. This is not unattended end-to-end AI production.

## Acceptance

- Backend and frontend builds and regression tests.
- CPU compositor test with synthetic approved PNG/green-screen fixtures, decodable H.264 clips, source hash checks, cancellation and mouth animation prerequisites; no actual AI model/voice output is mocked as quality evidence.
- Preview a real Hindi recording on the laptop, review one genuine generated background and cutout, then render a 15–30 second portion or the preloaded 45-second pilot. Confirm stability and acceptable voice before developing/publishing full episodes.
- Docker engine, Hugging Face downloads, Indic Parler real inference and ComfyUI are not exercised by the repository unit tests. Do not claim production-quality output until these are manually accepted.

## Situation-aware background score

Before the preview render, optionally enable **Music & Editing → Automatic — match the scene mood** in the channel workspace. The storyboard supports a music mood per shot and an explicit silence option. See [Adaptive background music](AdaptiveMusic.md) for the local scoring engine, authorized-track mapping, sample preview, automatic dialogue ducking and acceptance tests.
