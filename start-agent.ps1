# Starts the AI agent(s) listed in config\settings.json. Stop with Ctrl+C.
# Usage: powershell -ExecutionPolicy Bypass -File start-agent.ps1
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$settingsText = Get-Content "$root\config\settings.json" -Raw
$settings = $settingsText | ConvertFrom-Json

if ($settings.host -notin '127.0.0.1', 'localhost') { Write-Host 'Stopped: host in config\settings.json must be this PC (127.0.0.1).'; exit 1 }
if ($settings.allow_insecure_coding) { Write-Host 'Stopped: allow_insecure_coding must stay false.'; exit 1 }
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { $env:Path += ";$env:ProgramFiles\nodejs" }
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Write-Host 'Node.js was not found. Open a new PowerShell window and try again.'; exit 1 }
try { Invoke-RestMethod 'http://127.0.0.1:11434/api/version' -TimeoutSec 5 | Out-Null }
catch { Write-Host 'Ollama is not running. Open it from the Start menu, then try again.'; exit 1 }
if (-not (Get-NetTCPConnection -State Listen -LocalPort $settings.port -ErrorAction SilentlyContinue)) {
    Write-Host "No Minecraft server is running on port $($settings.port). Start the server first."; exit 1
}

# CE reads SETTINGS_JSON on top of its own settings.js. Clear overrides that could loosen our settings.
foreach ($name in 'INSECURE_CODING', 'BLOCKED_ACTIONS', 'PROFILES', 'MINDCRAFT_BIND_HOST', 'MINECRAFT_PORT', 'MINDSERVER_PORT') {
    Remove-Item "Env:$name" -ErrorAction SilentlyContinue
}
$env:SETTINGS_JSON = $settingsText
New-Item -ItemType Directory -Force "$root\mindcraft-ce\extra_modules" | Out-Null
Copy-Item "$root\modules\*.js" "$root\mindcraft-ce\extra_modules\" -Force
New-Item -ItemType Directory -Force "$root\logs" | Out-Null
$log = "$root\logs\agent-$(Get-Date -Format 'yyyy-MM-dd_HH-mm-ss').log"
Write-Host "Control page: http://localhost:$($settings.mindserver_port)   Log: $log"
Push-Location "$root\mindcraft-ce"
try { cmd /c 'node main.js 2>&1' | Tee-Object -FilePath $log } finally { Pop-Location }
