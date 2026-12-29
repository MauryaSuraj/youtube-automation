<#
Install the pinned SD 1.5 Arthemy Comics checkpoint and existing-compatible
OpenPose model in the persistent ComfyUI volume. No custom nodes or credentials
are installed. Run with ComfyUI idle. If Civitai requires login, download the
official safetensors file in your browser and pass -CheckpointFile.
#>
param(
    [string]$Container = 'ai-creator-comfyui',
    [string]$CheckpointFile,
    [switch]$HuggingFaceMirror
)
$ErrorActionPreference = 'Stop'
$running = docker inspect --format '{{.State.Running}}' $Container
if ($LASTEXITCODE -ne 0 -or "$running".Trim() -ne 'true') {
    throw "Start $Container before installing its persisted models."
}
$root = '/root/ComfyUI/models'
$target = "$root/checkpoints/arthemy-comics-v07baked.safetensors"
$sha = 'a08a577280d669b1c6e08c75db96ab0b0bff4a0518de9d921acf3ed49e5536dd'
$source = 'https://civitai.com/api/download/models/830649?fileId=744785'
if ($HuggingFaceMirror) {
    # Mirror is untrusted until its bytes match the published original checksum.
    $source = 'https://huggingface.co/wsj1995/Checkpoint/resolve/main/54073/830649/arthemyComics_v70Baked.safetensors'
}
if ($CheckpointFile) {
    $local = (Resolve-Path -LiteralPath $CheckpointFile).Path
    if ((Get-FileHash -LiteralPath $local -Algorithm SHA256).Hash.ToLowerInvariant() -ne $sha) {
        throw 'The downloaded file is not the pinned Arthemy Comics v7.0 Baked safetensors. Verify its source and version.'
    }
    $copyCommand = @"
set -eu
mkdir -p '$root/checkpoints'
if test -f '$target'; then
    printf '%s  %s\n' '$sha' '$target' | sha256sum -c -
    exit 0
fi
if test -e '$target.manual.part'; then
    echo 'A previous manual partial file exists; inspect it before removing or retrying.'
    exit 1
fi
"@
    docker exec $Container sh -lc ($copyCommand -replace "`r", "")
    if ($LASTEXITCODE -ne 0) { throw 'Could not prepare a safe manual import.' }
    docker exec $Container test -f $target
    if ($LASTEXITCODE -ne 0) {
        docker cp $local "${Container}:${target}.manual.part"
        if ($LASTEXITCODE -ne 0) { throw 'Copy failed. Inspect the manual partial file before retry.' }
        $verify = "set -eu; printf '%s  %s\n' '$sha' '$target.manual.part' | sha256sum -c -; test ! -e '$target'; mv '$target.manual.part' '$target'"
        docker exec $Container sh -lc $verify
        if ($LASTEXITCODE -ne 0) { throw 'Manual import verification failed.' }
    }
}
$models = @(
    @{Path=$target; Url=$source; Sha=$sha},
    @{
        Path="$root/controlnet/control_v11p_sd15_openpose_fp16.safetensors"
        Url='https://huggingface.co/comfyanonymous/ControlNet-v1-1_fp16_safetensors/resolve/main/control_v11p_sd15_openpose_fp16.safetensors'
        Sha='4003c1da17b0e4ba444e02140e1c0d83bb24b79e4dcfd613c3a554d38f0f89c7'
    }
)
foreach ($model in $models) {
    $file = $model.Path
    $partial = "$file.part"
    $folder = $file.Substring(0, $file.LastIndexOf('/'))
    $checksum = $model.Sha
    $url = $model.Url
    Write-Host "Checking $file"
    $command = @"
set -eu
mkdir -p '$folder'
if test -f '$file'; then
    printf '%s  %s\n' '$checksum' '$file' | sha256sum -c -
    exit 0
fi
if test -f '$partial' && printf '%s  %s\n' '$checksum' '$partial' | sha256sum -c - >/dev/null 2>&1; then
    mv '$partial' '$file'
    exit 0
fi
curl -fL --retry 3 --retry-delay 3 --connect-timeout 30 -C - -o '$partial' '$url'
printf '%s  %s\n' '$checksum' '$partial' | sha256sum -c -
test ! -e '$file'
mv '$partial' '$file'
"@
    docker exec $Container sh -lc ($command -replace "`r", "")
    if ($LASTEXITCODE -ne 0) {
        throw "Download or verification failed for $file. Files are preserved. If Civitai denies access, try the verified mirror switch or download the official file from https://civitai.com/models/54073?modelVersionId=830649 and rerun with -CheckpointFile."
    }
}
Write-Host 'Layered 2D models verified. Credit: Arthemy Comics v7.0 Baked by Arthemy.'
Write-Host 'If .env overrides COMFYUI_LAYERED_2D_CHECKPOINT, set it to arthemy-comics-v07baked.safetensors.'
Write-Host 'When inference is idle, restart ComfyUI, rebuild backend/frontend, then review Models & Providers.'
