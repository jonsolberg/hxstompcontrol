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

# Put the zip straight on the phone, if it is plugged in by USB for file transfer (MTP): into its Download folder.
function Find-Phone {
    $shell = New-Object -ComObject Shell.Application
    $pc = $shell.NameSpace(17)   # This PC
    foreach ($dev in @($pc.Items())) {
        if (-not $dev.IsFolder -or $dev.Path -notmatch 'usb#') { continue }   # phones and other MTP devices only
        foreach ($store in @($dev.GetFolder.Items())) {
            if (-not $store.IsFolder) { continue }
            $dl = @($store.GetFolder.Items()) | Where-Object { $_.IsFolder -and $_.Name -eq 'Download' } | Select-Object -First 1
            if ($dl) { return @{ Name = $dev.Name; Folder = $dl.GetFolder } }
        }
    }
    return $null
}
$phone = Find-Phone
while (-not $phone) {
    Write-Host 'No phone found. To put the zip straight on it: plug the phone in with a USB cable, unlock it'
    Write-Host 'and choose "File transfer" in the USB notification.'
    $a = Read-Host 'Press Enter to look again, or type S to skip'
    if ($a -match '^[sS]') { break }
    $phone = Find-Phone
}
$copied = $false
if ($phone) {
    Write-Host ("Copying to {0} > Download ..." -f $phone.Name)
    $phone.Folder.CopyHere($zip, 4 + 16 + 1024)
    # MTP copies run in the background: wait until the file shows up
    for ($i = 0; $i -lt 60 -and -not $copied; $i++) {
        Start-Sleep -Milliseconds 500
        $copied = [bool](@($phone.Folder.Items()) | Where-Object { $_.Name -like 'HX Stomp model names*' })
    }
    if ($copied) { Write-Host 'The zip is in the phone''s Download folder.' -ForegroundColor Green }
    else { Write-Host 'Could not see the zip on the phone. Copy it there yourself.' -ForegroundColor Yellow }
}
Write-Host ''
if ($copied) {
    Write-Host 'Next: in HX Stomp Control, tap Import the zip... (in the Model names guide, or Help > How to import them)'
    Write-Host 'and pick "HX Stomp model names.zip" in Download.'
} else {
    Write-Host 'Next: copy the zip to the phone (USB cable, Google Drive, e-mail ...),'
    Write-Host 'then in HX Stomp Control tap Import the zip... and pick it.'
    Start-Process explorer.exe "/select,`"$zip`""
}
Read-Host 'Press Enter to close'
