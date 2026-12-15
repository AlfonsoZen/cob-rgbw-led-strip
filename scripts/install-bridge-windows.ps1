<#
.SYNOPSIS
  Instala (o desinstala) el puente Alexa/SinricPro → WLED como tarea que arranca al iniciar sesión en Windows.

.DESCRIPTION
  - Copia src/ (sin el ambilight), package.json, package-lock.json y .env a %LOCALAPPDATA%\led-bridge,
    e instala ahí las dependencias de producción con el npm de Windows (no depende de WSL).
  - Genera un lanzador oculto (start.vbs) que corre `node --env-file=.env src/index.ts` y lo
    reinicia a los 5 s si se cae.
  - Registra la tarea programada "LED bridge (Alexa)" (al iniciar sesión) y la arranca.
  Log: %LOCALAPPDATA%\led-bridge\bridge.log (se reinicia al pasar de 5 MB).
  Estado: .pomodoro-session.json y .bridge-intent.json viven en esa misma carpeta.

  Volver a correrlo actualiza el código y el .env y reinicia la tarea. **Tras cambiar src/ o .env
  hay que volver a correrlo.**

.EXAMPLE
  # Desde WSL:
  powershell.exe -ExecutionPolicy Bypass -File "$(wslpath -w scripts/install-bridge-windows.ps1)"
  powershell.exe -ExecutionPolicy Bypass -File "$(wslpath -w scripts/install-bridge-windows.ps1)" -Uninstall
#>
param([switch]$Uninstall)
$ErrorActionPreference = 'Stop'
$TaskName = 'LED bridge (Alexa)'
$dest = Join-Path $env:LOCALAPPDATA 'led-bridge'

function Stop-Bridge {
  Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue | Stop-ScheduledTask -ErrorAction SilentlyContinue
  # El lanzador (wscript) primero, para que no vuelva a levantar node.
  Get-CimInstance Win32_Process -Filter "Name='wscript.exe' OR Name='node.exe'" |
    Where-Object { $_.CommandLine -match 'led-bridge' } |
    Sort-Object { $_.Name -ne 'wscript.exe' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue; "detenido $($_.Name) $($_.ProcessId)" }
}

if ($Uninstall) {
  Stop-Bridge
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
  "Tarea '$TaskName' eliminada. Archivos en $dest (bórralos a mano si quieres; ahí está tu .env)."
  return
}

$node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
if (-not $node) { $node = Join-Path $env:ProgramFiles 'nodejs\node.exe' }  # PATH viejo (p. ej. lanzado desde WSL)
if (-not (Test-Path $node)) { throw "No encuentro node.exe; instala Node LTS: winget install OpenJS.NodeJS.LTS" }
$npm = Join-Path (Split-Path $node) 'npm.cmd'
$repo = Split-Path -Parent $PSScriptRoot
$envFile = Join-Path $repo '.env'
if (-not (Test-Path $envFile)) { throw "Falta $envFile (copia .env.example a .env y rellénalo)" }

Stop-Bridge
New-Item -ItemType Directory -Force $dest | Out-Null
if (Test-Path (Join-Path $dest 'src')) { Remove-Item -Recurse -Force (Join-Path $dest 'src') }
Copy-Item -Recurse (Join-Path $repo 'src') (Join-Path $dest 'src')
Remove-Item -Recurse -Force (Join-Path $dest 'src\ambilight')  # lo instala install-ambilight-windows.ps1
Copy-Item (Join-Path $repo 'package.json'), (Join-Path $repo 'package-lock.json'), $envFile $dest -Force

Push-Location $dest
try {
  & $npm ci --omit=dev --no-audit --no-fund --loglevel=error
  if ($LASTEXITCODE -ne 0) { throw "npm ci falló ($LASTEXITCODE)" }
} finally { Pop-Location }

$log = Join-Path $dest 'bridge.log'
# Linea de comando real: cmd /c ""node" --env-file=.env src\index.ts >> "log" 2>&1"
$cmdLine = 'cmd /c ""{0}" --env-file=.env src\index.ts >> "{1}" 2>&1"' -f $node, $log
$cmd = $cmdLine.Replace('"', '""')  # dentro de un literal de VBScript cada comilla va doble
$vbs = @"
' Generado por scripts/install-bridge-windows.ps1 - no editar a mano.
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
sh.CurrentDirectory = "$dest"
logf = "$log"
Do
  If fso.FileExists(logf) Then
    If fso.GetFile(logf).Size > 5000000 Then fso.DeleteFile logf
  End If
  sh.Run "$cmd", 0, True
  WScript.Sleep 5000
Loop
"@
$vbsPath = Join-Path $dest 'start.vbs'
Set-Content -Path $vbsPath -Value $vbs -Encoding ascii

$action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument "`"$vbsPath`""
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings `
  -Description 'Puente Alexa (SinricPro) -> WLED: leds, efectos, ambilight y Pomodoro. Repo: cob-rgbw-led-strip' -Force | Out-Null
Start-ScheduledTask -TaskName $TaskName

"Instalado en $dest y tarea '$TaskName' iniciada."
"Log: $log"
