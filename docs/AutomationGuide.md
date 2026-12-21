# AI Creator OS: local automation

This is a personal, multi-channel installation. Keep the server bound to localhost.
The default automation is disabled; use a private test channel and Hybrid mode
before enabling unattended production or public scheduling.

## Update the existing installation

Back up PostgreSQL and media volumes before migrating. Stop ongoing GPU jobs and
uploads before deploying (recover uncertain uploads from Publishing instead of
creating another video). Do not delete Docker volumes or overwrite your existing .env.

```powershell
git fetch origin
git switch --track origin/integration/ai-creator-os
docker compose up -d --build
docker compose logs -f backend
```

The backend executes Prisma migrations on startup. Existing channels and projects
are retained. The UI is at http://localhost:4200. Sign in using your existing owner.

## Local model configuration (no paid API credits)

- Select a text model that your PC can run, and test a real script on your
  channel. You may use `docker compose exec ollama ollama pull qwen2.5:7b`
  if memory permits, then set `OLLAMA_SCRIPT_MODEL`, `OLLAMA_RESEARCH_MODEL`
  and `OLLAMA_EDITING_MODEL` as appropriate. A 7B quantized model may require
  CPU offload; do not assume all stages fit in 6 GB VRAM. Reduce concurrency
  and unload the text model before GPU video generation.
- **Visual story:** no narration, actual MP4 clips, final 9:16 video.
  Configure a working local ComfyUI API graph as described in
  [LocalVideoProvider.md](LocalVideoProvider.md), and start
  `docker compose --profile image-generation up -d --build`.
  The code does not bundle a video checkpoint or claim any given model fits
  your hardware. Test a 3-second scene first in the project.
- **Hindi narrated story:** use Piper for neural voice on CPU. Choose an
  authorized Hindi-compatible ONNX voice plus its matching JSON config, review
  the model/dataset licenses (especially monetization), and store files at
  `voices/hindi.onnx` and `voices/hindi.onnx.json`. Candidate voices can be
  found in https://huggingface.co/rhasspy/piper-voices/tree/main/hi/hi_IN .
  For example the Pratham dataset is CC BY-NC-SA; do not assume commercial rights.
  Set `VOICE_PROVIDER=piper`, `PIPER_HTTP_URL=http://piper:5000`,
  `PIPER_MODEL=/voices/hindi.onnx`, then run
  `docker compose --profile neural-voice up -d --build`.
  Piper runs on the private Compose network, with no public ports. It loads the
  voice once, verifies the Hindi locale and synthesizes WAV; the backend measures
  actual audio duration. The existing executable-based Piper option remains.
  eSpeak remains preview-quality and is not silently approved in Automatic mode.
  Review voice pronunciation and real output before publishing.
- The Models & Providers screen reports connectivity and configuration, not
  actual artistic quality. Invalid or missing assets block workflow progress.
  Manual authorized MP4 import remains available when video generation fails.

## YouTube sources and connection

1. Enable YouTube Data API v3 in your Google Cloud project and configure
   `YOUTUBE_API_KEY` for research. Add tracked competitors using their actual
   UC channel IDs in Research & Ideas. Live results are observed API snapshots,
   not real-time growth predictions; AI idea scores are explicitly estimates.
2. Create an OAuth **Web application** client, register the exact redirect URI
   `http://localhost:3000/api/v1/youtube/oauth/callback`, configure the consent
   screen/test users as needed and set `YOUTUBE_CLIENT_ID` and
   `YOUTUBE_CLIENT_SECRET`.
3. Generate and persist a strong encryption key, e.g.
   `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
   Set `YOUTUBE_TOKEN_KEY` in .env and do not rotate/delete it casually.
4. Recreate the backend, open Publishing & SEO, select each channel and connect
   the exact corresponding YouTube account. Tokens and resumable session URLs
   are encrypted in the database. Upload uses YouTube's API, not browser automation.
   API projects may have private-only restrictions until audited; respect
   quotas, OAuth restrictions, YouTube rules, and audience/disclosure settings.

## Run the connected journey

Select a channel in the global selector and open **Channel Automation**.

1. Choose visual or narrated format, research prompt and evidence mode.
2. Choose Hybrid (human script, media and preview approval) or Automatic
   (technical gates; does not guarantee readable Hindi or visual quality).
3. Set next publishing slot, recurrence in hours, and lead time.
4. Save and click **Start next run now** (consumes the next valid slot).
   The app finds original ideas, selects the highest estimated nonduplicate
   topic, creates the calendar entry and video project, generates the script
   and media, renders the MP4, and prepares SEO for the exact final render.
5. Inspect project status, preview and SEO. The Publishing page can queue
   private upload, or explicit scheduled public publication. The Analytics
   page refreshes the real per-video statistics returned by YouTube.
6. When a real sample is approved, optionally enable recurrence and automatic
   upload. Automatic upload requires Automatic mode and explicit audience
   and disclosure selections. Start with Private. Only queue scheduled public
   publishing after checking a real sample and account permissions.

The scheduler persists planned slots and individual runs in PostgreSQL. One open
run per channel is enforced in the database; missed/expired slots are skipped
and the cadence preserved. GPU execution remains fenced. If the PC is off,
jobs cannot run until it is back online. Editing policy affects subsequent
runs; disabling recurrence blocks future automatic-upload decisions, not
already queued uploads or ongoing production. A failed scheduled deadline
requires explicit manual rescheduling. Do not retry an uncertain upload using
a new upload session: resume or reconcile the existing YouTube video ID
in Publishing. Retry a stopped research preparation only after confirming
the original worker is actually stopped.

## Acceptance checklist

1. Test channel has a real, nonrepeated idea and actual evidence (if enabled).
2. Script passes structural checks and, in Hybrid, a fluent Hindi reader.
3. Each scene has correct motion or image and approved voice. Listen to sample.
4. Preview and final MP4 play correctly, 9:16 (visual), no distorted characters.
5. SEO matches story; private upload yields a real video ID; refresh analytics.
6. Switch to Automatic only after the full sample works on the target laptop.
7. Enable recurring production and observe the next scheduled run.
8. Confirm the scheduled video in YouTube Studio before relying on public release.

Tests in this repository exercise workflow validation, upload recovery, schedules,
and provider contracts. They do not substitute for a live GPU, speech sample,
Google OAuth login, or private YouTube upload.
