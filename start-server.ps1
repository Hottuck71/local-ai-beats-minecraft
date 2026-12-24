# Starts the private Minecraft server. Type "stop" in its window to save the world and close it.
# Usage: powershell -ExecutionPolicy Bypass -File start-server.ps1
$ErrorActionPreference = 'Stop'
$server = "$PSScriptRoot\server"

# Refuse to start if anyone but this PC could connect: the server does not check Minecraft accounts.
if (-not (Select-String -Path "$server\server.properties" -Pattern '^server-ip=127\.0\.0\.1\s*$' -Quiet)) {
    Write-Host 'Stopped: server-ip in server\server.properties must be 127.0.0.1.'; exit 1
}

# Minecraft 1.21.11 needs Java 21. The Minecraft launcher already includes it.
$runtimes = "$PSScriptRoot\java", # its own copy: Minecraft cannot update a Java that the server is using
            "$env:LOCALAPPDATA\Packages\Microsoft.4297127D64EC6_8wekyb3d8bbwe\LocalCache\Local\runtime\java-runtime-delta",
            "$env:APPDATA\.minecraft\runtime\java-runtime-delta"
$java = Get-ChildItem $runtimes -Recurse -Filter java.exe -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName
if (-not $java) { Write-Host 'Java 21 was not found. Start Minecraft 1.21.11 once from the launcher, then try again.'; exit 1 }

Push-Location $server
try { & $java -Xms2G -Xmx4G -jar server.jar nogui } finally { Pop-Location }
