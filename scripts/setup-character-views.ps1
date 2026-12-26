<#
Download the local SD1.5 character-view models into the persistent ComfyUI volume.
No custom node code is installed here. First install/verify the compatible
ComfyUI_IPAdapter_plus package via ComfyUI Manager. Run only while the GPU is idle.
#>
param(
    [string]$Container = 'ai-creator-comfyui',
    [switch]$AnglesOnly
)
$ErrorActionPreference = 'Stop'
$running = docker inspect --format '{{.State.Running}}' $Container
if ($LASTEXITCODE -ne 0 -or "$running".Trim() -ne 'true') {
    throw "Start $Container before downloading its persisted models."
}
$root = '/root/ComfyUI/models'
$models = @(
    @{
        Path = "$root/clip_vision/CLIP-ViT-H-14-laion2B-s32B-b79K.safetensors"
        Url = 'https://huggingface.co/h94/IP-Adapter/resolve/main/models/image_encoder/model.safetensors'
        Sha = '6ca9667da1ca9e0b0f75e46bb030f7e011f44f86cbfb8d5a36590fcd7507b030'
    },
    @{
        Path = "$root/ipadapter/ip-adapter-plus-face_sd15.safetensors"
        Url = 'https://huggingface.co/h94/IP-Adapter/resolve/main/models/ip-adapter-plus-face_sd15.safetensors'
        Sha = '1c9edc21af6f737dc1d6e0e734190e976cfacf802d6b024b77aa3be922f7569b'
    },
    @{
        Path = "$root/ipadapter/ip-adapter-plus_sd15.safetensors"
        Url = 'https://huggingface.co/h94/IP-Adapter/resolve/main/models/ip-adapter-plus_sd15.safetensors'
        Sha = 'a1c250be40455cc61a43da1201ec3f1edaea71214865fb47f57927e06cbe4996'
    }
)
if ($AnglesOnly) { Write-Warning 'Angles now also use OpenPose; downloading the pose model if needed.' }
$models += @{
        Path = "$root/controlnet/control_v11p_sd15_openpose_fp16.safetensors"
        Url = 'https://huggingface.co/comfyanonymous/ControlNet-v1-1_fp16_safetensors/resolve/main/control_v11p_sd15_openpose_fp16.safetensors'
        Sha = '4003c1da17b0e4ba444e02140e1c0d83bb24b79e4dcfd613c3a554d38f0f89c7'
}
foreach ($model in $models) {
    $target = $model.Path
    $partial = "$target.part"
    $folder = $target.Substring(0, $target.LastIndexOf('/'))
    $sha = $model.Sha
    $url = $model.Url
    Write-Host "Checking $target"
    # Entire command executes inside the Linux container, not Windows CMD.
    # Existing files are never overwritten on checksum mismatch.
    $command = @"
set -eu
mkdir -p '$folder'
if test -f '$target'; then
    printf '%s  %s\n' '$sha' '$target' | sha256sum -c -
    exit 0
fi
if test -f '$partial' && printf '%s  %s\n' '$sha' '$partial' | sha256sum -c - >/dev/null 2>&1; then
    mv '$partial' '$target'
    exit 0
fi
curl -fL --retry 5 --retry-delay 3 -C - -o '$partial' '$url'
printf '%s  %s\n' '$sha' '$partial' | sha256sum -c -
mv '$partial' '$target'
"@
    $command = $command -replace "`r", ""
    docker exec $Container sh -lc $command
    if ($LASTEXITCODE -ne 0) {
        throw "Download or checksum failed for $target. Existing files and .part are preserved. Resume by rerunning; inspect failed checksum files before deleting them."
    }
}
Write-Host 'Models verified. Restart ComfyUI only after confirming no inference is active.'
Write-Host 'Then refresh Models & Providers > Character angles & expressions / Character full-body & seated views.'
