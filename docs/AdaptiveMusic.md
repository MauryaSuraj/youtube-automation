# Situation-aware background music (local)

The existing renderer now supports an opt-in **automatic mood score** for narrated 2D, cinematic, still-image and visual-story projects. All mixing uses local FFmpeg/CPU; no paid AI music service, GPU memory, new Docker container or database migration is needed. Existing fixed/silent settings are unchanged until you enable automatic scoring.

## Enable it once per channel

1. Update the branch with `git pull --ff-only` and rebuild `docker compose up -d --build backend frontend`. Do not remove database/model/media volumes.
2. Choose the channel → **Music & Editing** → **Automatic — match the scene mood**.
3. By default the application creates its own simple ambient synthesizer textures for calm, mystery, suspense, fear, chase, sadness and hope. Select any mood and use **Generate music sample** after saving to listen to an eight-second solo sample. This isn't a paid-model cinematic orchestra.
4. For better production quality, place original or appropriately licensed WAV, MP3, OGG or M4A files in the existing repository's `editing-audio/` folder (mounted read-only inside the backend). Reload the page, assign individual tracks to the moods and confirm rights to every selected file. A missing mapping uses the original synth, not an internet search. A selected file that is missing or changed fails explicitly rather than being replaced without review.
5. Start with the default or adjust music volume (0–30% of source amplitude). The sample is heard before the mix gain and speech ducking. Preview the actual narrated video to evaluate balance.
6. Existing optional scene-cut sound cues and guided shot sound effects remain separate from the music bed.

## How automatic scoring works

The guided storyboard can propose a `musicMood` for each shot. Review it in the storyboard editor; **Auto** uses the approved emotion and a small English/Hindi context heuristic (action, scene title, description and narration). Select a specific mood to override that heuristic, or **silence** to remove the music without silencing dialogue or other effects. Older/non-guided projects can use the heuristic without schema changes. This classification isn't a guarantee of emotional accuracy; listen and correct before handoff.

At preview creation, the current channel editing config, adaptive engine version and SHA-256 hashes of all selected tracks are frozen in the same workflow render snapshot already used for the final render. Handoff preserves the optional music mood; the actual render timeline uses the longer of narration and planned shot duration, so music never cuts the approved voice short. Consecutive shots with the same mood form one block. Each block fades in/out at boundaries, with a quiet/silent block where requested. These are short fades, not an overlapping crossfade.

The score is assembled sequentially as exact-length PCM (stereo 48 kHz) to keep memory bounded, then FFmpeg sidechain compression attenuates score during narration/SFX; it recovers after speech. A final peak limiter prevents clipping without automatic gain boost in adaptive mode. The video stream is copied, not re-encoded by the mixing step. View the actual mood/source for each rendered shot under **Background music plan** in Render Studio. The final reuses the preview's frozen config and verified files. Changing preferences or a library file requires a new preview and review to affect a managed final.

## API

The existing authenticated channel endpoint is used:
- GET/POST `/api/v1/channels/:channelId/render-settings`
- GET `/api/v1/channels/:channelId/render-settings/music-preview/:mood` returns an eight-second audio/wav solo preview of the saved mapping.

Example settings body (without a licensed track):

```json
{
  "musicMode": "adaptive",
  "music": null,
  "musicVolume": 0.12,
  "moodTracks": {},
  "cue": null,
  "cueVolume": 0.12,
  "licensed": false,
  "captions": true,
  "transition": "cut",
  "animateStills": true
}
```

A mood mapping such as `{"mystery":"my-original-mystery.wav"}` requires `licensed:true` and the file must exist locally. No online music is scraped or bundled.

## First acceptance test

- Generate samples for mystery, suspense, fear and chase. Try original/licensed library tracks if the provided synth is too simple.
- Use a short video with at least three moods and a quiet or silent shot, preferably with Hindi narration. Check that music adapts at the shot boundary and is quieter during the spoken parts. Confirm silence removes only music.
- Confirm consecutive same-mood shots do not restart the music. Open the rendered score plan and compare with the storyboard.
- Approve the completed preview only when the balance, pacing and creative quality are acceptable. Render the final and check the same soundtrack and timings.
- Tests use real FFmpeg synthetic tone/video fixtures to verify actual ducking, recovery, silence, exact duration, audio stream, original offline sample generation, hashes and changes to licensed tracks. They cannot certify subjective musical or voice quality or validate the user's Docker runtime.
