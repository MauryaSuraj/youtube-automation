# Cinematic quality hardening — before the first episode

The application now has three real reference/voice/animation controls; they do not
guarantee production-quality visual output on a particular GPU. No paid provider
is required. Start on the same `feature/cinematic-episode-studio` branch.

## 1. Local Hindi neural voices (CPU)

From your repository in Windows PowerShell:

```powershell
git pull
powershell -ExecutionPolicy Bypass -File .\scripts\setup-hindi-voices.ps1 -Configure
docker compose --profile neural-voice up -d --build piper backend frontend
docker compose ps
```

The helper downloads the three Hindi medium ONNX models and their configuration
files from [Piper Voices](https://huggingface.co/rhasspy/piper-voices/tree/main/hi/hi_IN).
They total approximately 191 MB; interrupted downloads resume. `-Configure`
changes only three Piper keys in your existing .env: VOICE_PROVIDER, PIPER_HTTP_URL
and PIPER_MODEL. Review each original voice's model card/license before publication.
The default narrator is Rohan; choose Pratham, Priyamvada or Rohan for cast members
on the Characters step. Three voices can be shared among larger casts; the app
does not clone voices. The server loads one model at a time on CPU and validates
the model list. It never silently falls back to eSpeak for a production episode.
(Explicit development override: EPISODE_ALLOW_PREVIEW_VOICE=true.)

Go to AI Models → Voice → Generate voice sample. Listen to each installed voice
before generating a full episode. Hindi naturalness, expressiveness and timing
must still be judged by listening; neural speech does not guarantee acting quality.
Dialogue lines keep their speaker assignment even when split across shots.
FFmpeg combines separate recordings into the shot WAV. Only the existing TTS
engine is used for legacy projects.

## 2. Real reference image conditioning

**Default (no extra AI model download):** `episode-reference-img2img.json`
uses the existing SD 1.5 checkpoint and approved image as input: LoadImage →
ImageScale → VAEEncode → KSampler (0.38 denoise) → VAEDecode → SaveImage. It
preserves the source composition reasonably well; large changes of pose or camera
angle may be difficult. Use clean, centered character portraits and approved
location references. A single-character shot uses the pinned character reference;
an empty location shot uses that location's image. The code checks image hashes
before and after queuing, checks node availability and verifies that reference links
actually reach the sampler. It will not silently switch to text-only generation.
The base scene-image.json is retained for inventing new reference images.

**Optional stronger composition/identity control:** `episode-reference-ipadapter.json`
uses a CLIP vision encoder and IP-Adapter Plus SD1.5 image embeddings. This is
an optional advanced workflow (not the default). It needs about 2.63 GB of
additional model files and the compatible ComfyUI_IPAdapter_plus custom node
package. RTX 3060 6 GB may offload to RAM; start at 432×768 or 768×432. There is
no requirement for that additional download to use the default workflow.

1. Install the compatible [ComfyUI_IPAdapter_plus](https://github.com/cubiq/ComfyUI_IPAdapter_plus)
   package through ComfyUI Manager; inspect the repository first. The upstream
   project is maintenance-only, so verify its compatibility with your installed
   ComfyUI version. Do not automatically install random custom nodes.
2. Download [CLIP Vision H](https://huggingface.co/h94/IP-Adapter/resolve/main/models/image_encoder/model.safetensors)
   (2.53 GB) as `CLIP-ViT-H-14-laion2B-s32B-b79K.safetensors` into
   `ComfyUI/models/clip_vision/`, and [IP-Adapter Plus SD1.5](https://huggingface.co/h94/IP-Adapter/resolve/main/models/ip-adapter-plus_sd15.safetensors)
   (98.2 MB) into `ComfyUI/models/ipadapter/`. These are the upstream recommended
   filenames. For Docker use the persisted models folder, not an ephemeral layer.
3. Restart ComfyUI; set UI backend .env:
   `COMFYUI_EPISODE_REFERENCE_WORKFLOW_PATH=/data/comfyui/workflows/episode-reference-ipadapter.json`.
   Recreate backend: `docker compose up -d backend`.
4. In AI Models, refresh and confirm **Episode identity workflow: checks passed**.
   This checks nodes and model filenames, not actual inference quality.

For several visible characters in one frame, automatic generation is now
intentionally blocked rather than silently conditioning the first face. Prefer
shot/reverse-shot, or import an authorized PNG/JPEG for group shots in Media.
The upload remains pending human approval; LTX cannot bypass its review.

Character Studio now uses separate fresh-latent face-conditioning and OpenPose guides for its multi-view sheets. See [Character Studio setup](CharacterStudio.md#correcting-portrait-like-derivative-views); these models are required for generated derived views, while episode references keep the separately configured workflow.

## 3. Stable animation and selective regeneration

- Guided LTX generation uses restrained atmospheric/camera motion and the
  exact approved image, with no requested complex body or hand actions.
  For group shots use imported media or still-motion.
- If LTX distorts geometry, choose **Use stable camera motion instead** on
  the project shot. The renderer uses the approved still and camera movement,
  preserving anatomy. Imported authorized video clips can still be used if
  a genuine movement is essential. This is not unrestricted skeletal animation.
- Editing a shot creates a new script approval version. A transaction carries
  approved media for every other shot whose exact inputs are unchanged into the
  new version. The edited shot's stale assets cannot be used. A pure LTX-to-still
  downgrade also retains the unchanged approved image and voice for that shot.
  Old render manifests remain version-fenced. Stop/restart any older workflow
  after reapproving the revised script. Dialogue speaker assignments remain
  locked after handoff to avoid accidentally turning dialogue into narration.
- The guided studio now includes the same CSRF header as other authenticated
  dashboard operations.

## 4. Platform Number 0

The recovered V2 source outline is [platform-number-0-recovered-outline.json](examples/platform-number-0-recovered-outline.json).
It contains the actual known sequence of 13 scenes, 870 seconds (14:30), the five
known character identities and the psychological/supernatural premise retrieved
from the earlier conversation. The exact 10 rules, 17 clue/payoff entries,
full text and final character/environment bible were not retrieved. They are not
invented; the rules and clues arrays are intentionally empty. Scene titles are
working Hindi labels, not claimed as original exact titles. This is **not an
approved complete canon**. Import it with target duration 870 seconds, expand
the narrative and verify against the original before approving. Keep the short
60-second example for a separate pilot.

## Technical checks vs. visual acceptance

The TypeScript builds and unit/integration regression tests include connected
reference graphs, speaker-preserving segmentation, FFmpeg WAV assembly and
approved-media reuse. ComfyUI/Piper inference and final cinematic appearance on
your laptop are still acceptance tests. Avoid changing your existing GPU
scheduler reservation or deleting Docker volumes.
