# Windows first-time setup: checks the host prerequisites, installs or repairs what is missing through winget
# and the Visual Studio Installer, then installs the npm dependencies and builds the Rust core once to prove the
# toolchain works. It does not start the game; run npm run dev afterward.
#
# Run it directly, because a machine without Node cannot run npm scripts (that is what this installs):
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\setup-windows.ps1
#   ... -Yes          do not ask before installing
#   ... -CheckOnly    report what is missing and change nothing (exit 1 when something is)
#
# `npm run setup:windows` is the same script, for anyone who already has npm.
#
# Safe to run again: each step is skipped when already satisfied. Keep this file ASCII: Windows PowerShell 5.1
# reads a file without a byte-order mark as the system code page. The prerequisites are listed in README.md.
param(
  [switch]$Yes,
  [switch]$CheckOnly
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$minNode = [version]'24.15.0'
$installerDir = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer'
$vswhere = Join-Path $installerDir 'vswhere.exe'
# What Cargo's host link needs: the MSVC x64 toolset (link.exe) and a Windows SDK (kernel32.lib and the rest).
# Components, not a workload: the workload's ID differs by product (VCTools for Build Tools, NativeDesktop for
# Community), and the component IDs are the same in all of them.
$vsAdd = @('--add', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '--add', 'Microsoft.VisualStudio.Component.Windows11SDK.22621')

function Update-SessionPath {
  # A fresh install edits the registry's PATH, not this process's copy.
  $machine = [Environment]::GetEnvironmentVariable('Path', 'Machine')
  $user = [Environment]::GetEnvironmentVariable('Path', 'User')
  $env:Path = "$machine;$user"
}

function Test-Node {
  $node = Get-Command node -ErrorAction SilentlyContinue
  if (-not $node) { return $false }
  $text = (& node --version).TrimStart('v')
  return ([version]$text) -ge $minNode
}

function Test-Rustup {
  return [bool](Get-Command rustup -ErrorAction SilentlyContinue)
}

function Get-VsInstallPath {
  # Any registered Visual Studio or Build Tools instance, with or without the C++ parts; $null when none.
  if (-not (Test-Path $vswhere)) { return $null }
  $path = & $vswhere -products '*' -latest -property installationPath
  if ($path) { return @($path)[0] }
  return $null
}

function Test-Msvc {
  # The MSVC linker (link.exe) Cargo needs to build the core's build scripts. VS Code does not provide it.
  if (-not (Test-Path $vswhere)) { return $false }
  return [bool](& $vswhere -products '*' -latest -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath)
}

function Test-WindowsSdk {
  # The import libraries the linker reads. Checking the file itself also covers an SDK that was not installed by Visual Studio.
  $lib = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10\Lib'
  if (-not (Test-Path $lib)) { return $false }
  return [bool](Get-ChildItem $lib -Directory | Where-Object { Test-Path (Join-Path $_.FullName 'um\x64\kernel32.lib') } | Select-Object -First 1)
}

function Test-Winget {
  return [bool](Get-Command winget -ErrorAction SilentlyContinue)
}

function Invoke-Winget([string]$id, [string[]]$more = @()) {
  if (-not (Test-Winget)) {
    Write-Host 'winget was not found. Install "App Installer" from the Microsoft Store, or install the missing items by hand (see README.md), then run this again.'
    exit 1
  }
  & winget install --id $id --exact --accept-package-agreements --accept-source-agreements @more
  if ($LASTEXITCODE -ne 0) {
    Write-Host "winget could not install $id (exit $LASTEXITCODE). Fix that, then run this again."
    exit 1
  }
}

function Install-NativeBuildTools {
  $existing = Get-VsInstallPath
  if ($existing) {
    # A registered installation lacks the pieces: winget would be asked to install a product that is already
    # there and may do nothing. Add the pieces to that instance through the Visual Studio Installer instead.
    Write-Host "Adding the MSVC toolset and Windows SDK to the Visual Studio installation at $existing ..."
    $setup = Join-Path $installerDir 'setup.exe'
    $arguments = @('modify', '--installPath', "`"$existing`"") + $vsAdd + @('--passive', '--norestart')
    $process = Start-Process -FilePath $setup -ArgumentList $arguments -Verb RunAs -Wait -PassThru
    # 3010 means success with a restart pending.
    if ($process.ExitCode -ne 0 -and $process.ExitCode -ne 3010) {
      Write-Host "The Visual Studio Installer exited with $($process.ExitCode)."
      Write-Host 'Open Visual Studio Installer, choose Modify on that installation, tick "Desktop development with C++" (it includes both), install, then run this again.'
      exit 1
    }
  } else {
    Invoke-Winget 'Microsoft.VisualStudio.2022.BuildTools' @('--override', ((@('--wait', '--passive') + $vsAdd) -join ' '))
  }
}

# Order matters: rustup's installer looks for the C++ tools, so they go first.
$steps = @(
  @{
    Name = 'Visual Studio C++ Build Tools and Windows SDK (several GB)'
    Detail = {
      $parts = @()
      if (-not (Test-Msvc)) { $parts += 'MSVC C++ toolset (link.exe)' }
      if (-not (Test-WindowsSdk)) { $parts += 'Windows SDK' }
      $parts -join ', '
    }
    Test = { (Test-Msvc) -and (Test-WindowsSdk) }
    Install = { Install-NativeBuildTools }
    # Only a machine with no Visual Studio at all goes through winget; an existing one is modified directly.
    NeedsWinget = { -not (Get-VsInstallPath) }
  },
  @{
    Name = "Node.js $minNode or newer"
    Test = { Test-Node }
    Install = { Invoke-Winget 'OpenJS.NodeJS.LTS' }
    NeedsWinget = { $true }
  },
  @{
    Name = 'Rust (rustup)'
    Test = { Test-Rustup }
    Install = { Invoke-Winget 'Rustlang.Rustup' }
    NeedsWinget = { $true }
  }
)

$missing = @($steps | Where-Object { -not (& $_.Test) })

foreach ($step in $steps) {
  if ($missing -contains $step) {
    $detail = if ($step.Detail) { ' (lacks: ' + (& $step.Detail) + ')' } else { '' }
    Write-Host ("{0,-8} {1}{2}" -f 'missing', $step.Name, $detail)
  } else {
    Write-Host ("{0,-8} {1}" -f 'ok', $step.Name)
  }
}

if ($CheckOnly) {
  if ($missing.Count -gt 0) { exit 1 }
  exit 0
}

if ($missing.Count -gt 0) {
  # Fail before asking or installing anything when a step that needs winget cannot have it.
  if (-not (Test-Winget) -and @($missing | Where-Object { & $_.NeedsWinget }).Count -gt 0) {
    Write-Host 'winget was not found. Install "App Installer" from the Microsoft Store, or install the missing items by hand (see README.md), then run this again.'
    exit 1
  }
  if (-not $Yes) {
    $answer = Read-Host "Install or repair the $($missing.Count) missing item(s)? Windows may ask for administrator approval. [y/N]"
    if ($answer -notmatch '^(y|yes)$') { Write-Host 'Nothing installed.'; exit 1 }
  }
  foreach ($step in $missing) {
    Write-Host "Installing $($step.Name) ..."
    & $step.Install
  }
  Update-SessionPath
  $still = @($missing | Where-Object { -not (& $_.Test) })
  if ($still.Count -gt 0) {
    Write-Host 'Installed, but this terminal cannot see:'
    $still | ForEach-Object { Write-Host "  $($_.Name)" }
    Write-Host 'Open a new terminal and run this script again; it skips whatever is already installed.'
    exit 1
  }
}

Set-Location $root
Write-Host 'Installing npm dependencies ...'
& npm ci
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
& npm --prefix map/macro ci
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

# The first cargo run also installs the toolchain rust/rust-toolchain.toml pins, so this is the real proof.
Write-Host 'Building the Rust core (the first run downloads the pinned toolchain and compiles dependencies) ...'
& npm run core:build
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host 'Setup complete. Start the game with: npm run dev'
