<#
.SYNOPSIS
  Instala (o desinstala) el intermediario del ambilight como tarea que arranca al iniciar sesión en Windows.

.DESCRIPTION
  - Copia src/ambilight/*.ts a %LOCALAPPDATA%\ambilight (así no depende de que WSL esté corriendo).
  - Genera un lanzador oculto (start.vbs) que corre el intermediario con el Node de Windows y
    lo reinicia a los 5 s si se cae (p. ej. si el ESP32 no está conectado al arrancar).
  - Registra la tarea programada "Ambilight proxy" (al iniciar sesión) y la arranca.
  Log: %LOCALAPPDATA%\ambilight\ambilight.log (se reinicia al pasar de 5 MB).

  Volver a correrlo actualiza los archivos y reinicia la tarea (p. ej. tras cambiar la geometría).

.EXAMPLE
  # Desde WSL:
  powershell.exe -ExecutionPolicy Bypass -File "$(wslpath -w scripts/install-ambilight-windows.ps1)"
  powershell.exe -ExecutionPolicy Bypass -File "$(wslpath -w scripts/install-ambilight-windows.ps1)" -Uninstall
#>
param(
  [string]$Com = 'auto',     # auto = busca en qué puerto contesta WLED
  [int]$Baud = 115200,      # más alto traba el lector serial de WLED en este ESP32
  [int]$Udp = 19446,        # debe coincidir con el device `udpraw` de HyperHDR
  [int]$HaloTop = 10,
  [double]$Curve = 2,
  [int]$Min = 6,
  [string]$Wled = '192.168.0.248',  # vigilante: reinicia el ESP32 si WLED se traba ('' = desactivado)
  [switch]$Uninstall
)
$ErrorActionPreference = 'Stop'
$TaskName = 'Ambilight proxy'
$dest = Join-Path $env:LOCALAPPDATA 'ambilight'

function Stop-Ambilight {
  Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue | Stop-ScheduledTask -ErrorAction SilentlyContinue
  # El lanzador (wscript) primero, para que no vuelva a levantar node.
  Get-CimInstance Win32_Process -Filter "Name='wscript.exe' OR Name='node.exe'" |
    Where-Object { $_.CommandLine -match 'ambilight' } |
    Sort-Object { $_.Name -ne 'wscript.exe' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue; "detenido $($_.Name) $($_.ProcessId)" }
}

if ($Uninstall) {
  Stop-Ambilight
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
  "Tarea '$TaskName' eliminada. Archivos en $dest (bórralos a mano si quieres)."
  return
}

$node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
if (-not $node) { $node = Join-Path $env:ProgramFiles 'nodejs\node.exe' }  # PATH viejo (p. ej. lanzado desde WSL)
if (-not (Test-Path $node)) { throw "No encuentro node.exe; instala Node LTS: winget install OpenJS.NodeJS.LTS" }
$repo = Split-Path -Parent $PSScriptRoot

Stop-Ambilight
New-Item -ItemType Directory -Force $dest | Out-Null
Copy-Item (Join-Path $repo 'src\ambilight\proxy.ts'), (Join-Path $repo 'src\ambilight\geometry.ts') $dest -Force
Set-Content -Path (Join-Path $dest 'package.json') -Value '{ "type": "module", "private": true }' -Encoding ascii

$proxy = Join-Path $dest 'proxy.ts'
$log = Join-Path $dest 'ambilight.log'
$proxyArgs = "--com=$Com --baud=$Baud --udp=$Udp --halo-top=$HaloTop --curve=$Curve --min=$Min --wled=$Wled"
# Linea de comando real: cmd /c ""node" "proxy" args >> "log" 2>&1"
$cmdLine = 'cmd /c ""{0}" "{1}" {2} >> "{3}" 2>&1"' -f $node, $proxy, $proxyArgs, $log
# Dentro de un literal de VBScript cada comilla va doble.
$cmd = $cmdLine.Replace('"', '""')
$vbs = @"
' Generado por scripts/install-ambilight-windows.ps1 - no editar a mano.
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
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
  -Description 'Intermediario HyperHDR -> WLED (desvanecido de halos). Repo: cob-rgbw-led-strip' -Force | Out-Null
Start-ScheduledTask -TaskName $TaskName

"Instalado en $dest y tarea '$TaskName' iniciada ($proxyArgs)."
"Log: $log"
