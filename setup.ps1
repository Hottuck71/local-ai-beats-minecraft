# Gets everything this project needs that is not in this repository, each part from its official source.
# Usage: powershell -ExecutionPolicy Bypass -File setup.ps1      It can be run again: finished parts are skipped.
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$commit = 'e669219bca6e9067d66e0fd7a6b775f8c36ad708' # the Mindcraft CE version this was built and tested with
$jarSha1 = '64bb6d763bed0a9f1d632ec347938594144943ed' # Minecraft server 1.21.11, from Mojang's own version list
$jarUrl = "https://piston-data.mojang.com/v1/objects/$jarSha1/server.jar"
function Stop-Setup($text) { Write-Host "Stopped: $text" -ForegroundColor Red; exit 1 }
function Test-Exit($what) { if ($LASTEXITCODE -ne 0) { Stop-Setup "$what failed. Read the message above, then run setup.ps1 again." } }

Write-Host '1/6 Checking programs'
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { $env:Path += ";$env:ProgramFiles\nodejs" }
if (-not (Get-Command ollama -ErrorAction SilentlyContinue)) { $env:Path += ";$env:LOCALAPPDATA\Programs\Ollama" }
foreach ($need in @('git', 'Git.Git'), @('node', 'OpenJS.NodeJS.22'), @('ollama', 'Ollama.Ollama')) {
    if (-not (Get-Command $need[0] -ErrorAction SilentlyContinue)) { Stop-Setup "$($need[0]) was not found. Install it with: winget install --id $($need[1]) -e   Then open a new PowerShell window." }
}
if ([version]((node --version).TrimStart('v')) -lt [version]'22.13.0') { Stop-Setup 'Node.js 22.13 or newer is needed.' }

Write-Host '2/6 Mindcraft CE'
$ce = "$root\mindcraft-ce"
if (-not (Test-Path "$ce\package.json")) {
    git init -q $ce; Test-Exit 'git init'
    git -C $ce fetch -q --depth 1 https://github.com/mindcraft-ce/mindcraft-ce.git $commit; Test-Exit 'The download of Mindcraft CE'
    git -C $ce checkout -q --detach $commit; Test-Exit 'git checkout'
}
if (-not (Test-Path "$ce\node_modules\mineflayer")) {
    Push-Location $ce
    try { cmd /c 'npm ci --omit=optional --no-fund --no-audit' } finally { Pop-Location }
    Test-Exit 'npm ci'
}

Write-Host '3/6 Java 21'
if (-not (Test-Path "$root\java\bin\java.exe")) { # its own copy, so that Minecraft can update the original while the server runs
    $places = "$env:LOCALAPPDATA\Packages\Microsoft.4297127D64EC6_8wekyb3d8bbwe\LocalCache\Local\runtime\java-runtime-delta", "$env:APPDATA\.minecraft\runtime\java-runtime-delta"
    $java = Get-ChildItem $places -Recurse -Filter java.exe -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $java) { Stop-Setup 'Java 21 was not found. Start Minecraft Java Edition 1.21.11 once from the launcher (it brings Java along), then run setup.ps1 again.' }
    Copy-Item $java.Directory.Parent.FullName "$root\java" -Recurse
}

Write-Host '4/6 Minecraft server 1.21.11'
New-Item -ItemType Directory -Force "$root\server" | Out-Null
$jar = "$root\server\server.jar"
if (-not (Test-Path $jar)) { $ProgressPreference = 'SilentlyContinue'; Invoke-WebRequest $jarUrl -OutFile $jar -UseBasicParsing }
if ((Get-FileHash $jar -Algorithm SHA1).Hash -ne $jarSha1) { Stop-Setup 'server.jar is not the official file. Delete server\server.jar and run setup.ps1 again.' }
if (-not (Test-Path "$root\server\server.properties")) { Copy-Item "$root\config\server.properties" "$root\server\server.properties" }

Write-Host '5/6 Names, skins and the camera'
Push-Location $root
try { node tools/setup-look.mjs } finally { Pop-Location }
Test-Exit 'tools/setup-look.mjs'

Write-Host '6/6 The AI model (about 8 GB the first time)'
$model = (Get-Content "$root\config\atlas.json" -Raw | ConvertFrom-Json).model.model
ollama pull $model; Test-Exit "The download of $model"

Write-Host 'Done. Next: README.md, "Start it".' -ForegroundColor Green
