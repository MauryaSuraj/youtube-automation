# Local motion generation

Visual project mode uses a validated Ollama-generated storyboard (3–9 distinct
3–5 second shots) and a configurable ComfyUI API workflow. No paid model/API
is selected automatically. Choose a local model and an API-format graph which
you have successfully run on your GPU. This repository cannot guarantee that
a particular checkpoint or workflow fits 6 GiB VRAM.

## Tested LTX presets (RTX 3060 laptop)
Start with [LTXHorrorPilot.md](LTXHorrorPilot.md). The bundled API-format graphs
under `comfyui-workflows/` are adapted from the prompt metadata of the successful
local A and B2 tests. They use your existing checkpoint, encoder and prepared
spatial upscaler; no model downloads are initiated by the application.
Set `COMFYUI_VIDEO_PRESET=fast` or `quality` in .env, with
`COMFYUI_ENABLED=true` and `VISUAL_VIDEO_PROVIDER=comfyui`.
The built-in presets fix resolution, frame rate and frame alignment; environment
width/height/fps overrides apply only to custom workflow mode. The project UI
supports per-scene explicit fast/quality selection as well as the configured
default. The existing manual MP4 import and local custom graph remain supported.
For a 6 GB GPU start with 3-second shots. Model presence checks do not prove
the full app's runtime quality or VRAM capacity.

## Configure a custom workflow
Export the *API* workflow from ComfyUI, not the UI/workflow-layout JSON. Save it
as `comfyui-workflows/local-video.json`. Configure:

```dotenv
COMFYUI_ENABLED=true
COMFYUI_VIDEO_PRESET=custom
COMFYUI_VIDEO_WORKFLOW_PATH=/data/comfyui/workflows/local-video.json
COMFYUI_VIDEO_WIDTH=384
COMFYUI_VIDEO_HEIGHT=640
COMFYUI_VIDEO_FPS=16
COMFYUI_VIDEO_FRAME_MULTIPLE=8
```

Replace individual API node **input values** with exact placeholders: 
`{{prompt}}`, `{{negative_prompt}}`, `{{seed}}`, `{{width}}`, `{{height}}`,
`{{fps}}`, `{{frames}}`, `{{duration_seconds}}`. The graph must contain
prompt, seed, and either frames or duration. Set the output node to H.264 MP4 or native SaveWEBM VP9/AV1
(output saved via ComfyUI's output/history API). WebM is converted and validated as H.264 MP4. Frame count is rounded up to a
configurable alignment plus one. Set the same frame rate in the export node.

For I2V, put `{{image}}` in the LoadImage node's image input. The provider
automatically generates a starting image using the configured local image
workflow, uploads it to ComfyUI, and passes the returned filename to the video
graph. For text-to-video, omit the image placeholder. A graph can also generate
its reference image internally. Use an original licensed model and source art.
A successful structural check in provider health does not prove the model
weights, GPU memory, cinematic motion or character consistency.

The video job is durable, GPU-fenced, and validates the actual MP4 (duration,
codec, complete decode and SHA-256) before making it available. An uncertain
provider execution retains the existing GPU lock. On failure, retry explicitly
or import your own MP4. The application never substitutes a still image as a
moving clip.

## Hybrid versus automatic

Hybrid asks for script/media/preview approvals. Automatic opts into technical
acceptance of generated drafts, current assets and a valid preview; this is not
human quality review. A generated script with quality warnings, stale revisions,
missing video configuration, or a failed job blocks production. Manual remains
operator-driven. Publishing consent is separate from production mode.
