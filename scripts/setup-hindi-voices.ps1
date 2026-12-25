# Run from PowerShell. No paid API and no GPU.
param([switch]$Configure)
Set-Location (Split-Path -Parent $PSScriptRoot)
$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force voices | Out-Null
foreach ($voice in @("rohan", "pratham", "priyamvada")) {
    $base = "hi_IN-$voice-medium.onnx"
    foreach ($name in @($base, "$base.json")) {
        $dest = Join-Path voices $name
        if (Test-Path $dest) { Write-Host "Already exists: $dest"; continue }
        $url = "https://huggingface.co/rhasspy/piper-voices/resolve/main/hi/hi_IN/$voice/medium/$name"
        curl.exe -fL --retry 5 --retry-delay 2 -C - -o "$dest.part" "$url"
        if ($LASTEXITCODE -ne 0) { throw "Download failed: $url. Retry this script to resume." }
        Move-Item "$dest.part" $dest
    }
}
Write-Host "Hindi models downloaded. Review each model card/license before publishing."
Write-Host "Set VOICE_PROVIDER=piper, PIPER_HTTP_URL=http://piper:5000, PIPER_MODEL=/voices/hi_IN-rohan-medium.onnx in .env."
Write-Host "Then run docker compose --profile neural-voice up -d --build piper backend frontend."

if ($Configure) {
    if (-not (Test-Path .env)) { throw "Existing .env not found. Create it from .env.example first." }
    $settings = @{VOICE_PROVIDER="piper"; PIPER_HTTP_URL="http://piper:5000"; PIPER_MODEL="/voices/hi_IN-rohan-medium.onnx"}
    $lines = [System.Collections.Generic.List[string]]::new()
    foreach ($line in [System.IO.File]::ReadAllLines((Resolve-Path .env).Path)) {
        if ($line -match '^\s*(VOICE_PROVIDER|PIPER_HTTP_URL|PIPER_MODEL)\s*=') { continue }
        $lines.Add($line)
    }
    foreach ($key in $settings.Keys) { $lines.Add("$key=$($settings[$key])") }
    [System.IO.File]::WriteAllLines((Resolve-Path .env).Path, $lines, [System.Text.UTF8Encoding]::new($false))
    Write-Host "Updated only the three Piper settings in .env. Other settings were preserved."
}
