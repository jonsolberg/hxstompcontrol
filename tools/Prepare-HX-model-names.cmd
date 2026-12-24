<# : batch part - double-click this file in Windows
@echo off
powershell -NoProfile -ExecutionPolicy Bypass -Command "iex (${%~f0} | Out-String)"
goto :EOF
: PowerShell part #>
# HX Stomp Control - Copyright (C) 2026 Jon Solberg - GPL-3.0-or-later
#
# Collects the model names from your own HX Edit into one zip that the app can import:
# Helix.sym, HelixModelDefs.bin, HelixControls.json and the *.models files.
# Nothing is changed in HX Edit's folder; nothing is sent anywhere.

$ErrorActionPreference = 'Stop'
$wanted = '^(Helix\.sym|HelixModelDefs\.bin|HelixControls\.json|.+\.models)$'

function Test-HXFolder($dir) {
    return $dir -and (Test-Path -LiteralPath $dir) -and
        (Get-ChildItem -LiteralPath $dir -Recurse -File -Filter 'Helix.sym' -ErrorAction SilentlyContinue | Select-Object -First 1)
}

# 1. Where HX Edit usually goes
$candidates = @()
foreach ($pf in @($env:ProgramFiles, $env:ProgramW6432, ${env:ProgramFiles(x86)})) {
    if ($pf) { $candidates += (Join-Path $pf 'Line 6\HX Edit'), (Join-Path $pf 'Line6\HX Edit') }
}
# 2. Where its installer says it went
$keys = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*',
        'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*',
        'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*'
foreach ($k in $keys) {
    Get-ItemProperty $k -ErrorAction SilentlyContinue |
        Where-Object { $_.DisplayName -like '*HX Edit*' -and $_.InstallLocation } |
        ForEach-Object { $candidates += $_.InstallLocation }
}
$hx = $candidates | Where-Object { Test-HXFolder $_ } | Select-Object -First 1

# 3. Otherwise, ask
if (-not $hx) {
    Add-Type -AssemblyName System.Windows.Forms
    $dlg = New-Object System.Windows.Forms.FolderBrowserDialog
    $dlg.Description = 'HX Edit was not found. Pick the folder HX Edit is installed in.'
    if ($dlg.ShowDialog() -ne 'OK' -or -not (Test-HXFolder $dlg.SelectedPath)) {
        Write-Host 'No HX Edit files found there. Is HX Edit installed on this computer?' -ForegroundColor Red
        Read-Host 'Press Enter to close'; exit 1
    }
    $hx = $dlg.SelectedPath
}
Write-Host "HX Edit found in: $hx"

$files = Get-ChildItem -LiteralPath $hx -Recurse -File | Where-Object { $_.Name -match $wanted }
$tmp = Join-Path $env:TEMP ('hx-model-names-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path $tmp | Out-Null
foreach ($f in $files) { Copy-Item -LiteralPath $f.FullName -Destination (Join-Path $tmp $f.Name) -Force }

$zip = Join-Path ([Environment]::GetFolderPath('Desktop')) 'HX Stomp model names.zip'
if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip -Force }
Compress-Archive -Path (Join-Path $tmp '*') -DestinationPath $zip
Remove-Item -LiteralPath $tmp -Recurse -Force

Write-Host ''
Write-Host ("Done: {0} files in" -f $files.Count) -ForegroundColor Green
Write-Host "  $zip"
Write-Host ''
Write-Host 'Next: copy the zip to the phone (USB cable, Google Drive, e-mail ...),'
Write-Host 'then in HX Stomp Control open Editor > On the pedal > Import... and pick the zip.'
Start-Process explorer.exe "/select,`"$zip`""
Read-Host 'Press Enter to close'
