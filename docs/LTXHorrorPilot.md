# Local LTX horror pilot (30 seconds)
This is a private acceptance test, not a publishing job.

## Enable the production presets
Use the existing working ComfyUI container and models. Update your existing .env (do not overwrite your secrets):
```dotenv
COMFYUI_ENABLED=true
VISUAL_VIDEO_PROVIDER=comfyui
COMFYUI_VIDEO_PRESET=fast
```
Restart/rebuild application containers without removing volumes:
```cmd
docker compose --profile image-generation up -d --build backend frontend
```
Check Models & Providers. A passed check confirms node and model names, not performance or visual quality.
If the existing image provider is enabled but its image model produces poor references, manually generate a scene image, review it, and improve it before animation. The animation preset does not replace the image model.

## Presets
- Fast: the direct A graph, 448x800, 16 fps, Euler 8 steps, CFG 1.
- Quality: the refined B2 graph, 320x576 → 640x1152, same initial sampler plus 3 refinement steps, reinsert original first frame, tiled decode. B1's output is removed.
- Existing custom workflow: leave COMFYUI_VIDEO_PRESET blank with a configured COMFYUI_VIDEO_WORKFLOW_PATH, or explicitly set custom.
- Both presets bind per-scene prompts, a seed, and length (3-second scene = 49 frames). Shots up to 5 seconds are allowed but only 3 seconds have passed the user's manual test. Longer shots may exceed VRAM.
- The queued video job records the selected mode. The current GPU scheduler remains the exclusive app-controlled inference gate. Do not run an unrelated manual ComfyUI GPU task at the same time.
- Native SaveWEBM VP9 output is converted to H.264 MP4 and decoded/validated; the stored checksum is of the actual final MP4.
- The UI offers configured, fast, and quality buttons. Approve a current scene image before running LTX if you want it to reuse that reference; otherwise LTX generates a fresh local reference.
- Automatic workflow uses the configured preset. A GPU failure is not silently replaced with a different mode.
- Source image quality, close-up character animation and real GPU execution via the app still need acceptance.

## Run the 30-second pilot
1. Use a private 9:16 Hindi horror channel, and create a new **Visual short (no narration)** project named आधी रात का दरवाज़ा.
2. Copy **docs/examples/horror-midnight-storyboard.json** into the project's manual Visual storyboard JSON box and create the storyboard. Approve the resulting draft script, then create scenes.
3. On scene 1, import the already successful **horror-B2-refined-640x1152_00001_.webm** in Media. It is accepted and converted to MP4; approve the resulting clip. This avoids generating the same test again.
4. For the other shots, generate and review a reference image first if possible. Approve it, then choose LTX fast or quality. Keep FAST as the configured default until the quality generation time is known; use quality mode for important shots. Queue sequentially via the app and review every generated clip.
5. After all ten clips are current and approved, render a private vertical 30-second visual preview. Review the actual visual quality, cuts, and pacing before adding a voice track.

## Narration and completion boundary
The narration sample is in docs/examples/horror-midnight-narration.txt. It is 68 spoken words (estimated 29.2 seconds at 150 words/minute including 2 seconds of pauses). This is a fictional story, not a claimed true incident. The final runtime must be checked using actual voice audio.
The existing application has separate production styles: VISUAL_STORY assembles moving clips without narration; NARRATED_STORY assembles still scene images plus narration. This change does not merge those production styles. Until narrated-motion rendering is implemented and tested, the following manual local proof-of-concept uses your own recorded or locally generated Hindi voiceover WAV. It does not use or add music.
Place the preview and your narration.wav in a local folder, verify the audio duration, and then:
```cmd
ffmpeg -i preview.mp4 -i narration.wav -map 0:v:0 -map 1:a:0 -c:v copy -af apad -c:a aac -b:a 160k -t 30 -movflags +faststart horror-pilot.mp4
```
Only use the command if all narration fits within 30 seconds; otherwise adjust scene/narration timing rather than truncating speech. This is a manual pilot output, not a completed automatic narrated publishing flow. Keep it private for review. Do not authorize publishing.
