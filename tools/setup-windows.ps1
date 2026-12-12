# Windows first-time setup: checks the three host prerequisites, installs what is missing through winget, then
# installs the npm dependencies and builds the Rust core once to prove the toolchain works.
#
#   npm run setup:windows              check, ask, install, build
#   npm run setup:windows -- -Yes      do not ask before installing
#   npm run setup:windows -- -CheckOnly   report what is missing and change nothing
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

function Test-CppBuildTools {
  # The MSVC linker (link.exe) Cargo needs to build the core's build scripts. VS Code does not provide it.
  $vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
  if (-not (Test-Path $vswhere)) { return $false }
  $found = & $vswhere -products '*' -latest -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
  return [bool]$found
}

# Order matters: rustup's installer looks for the C++ tools, so they go first.
$steps = @(
  @{
    Name = 'Visual Studio C++ Build Tools (MSVC linker, several GB)'
    Test = { Test-CppBuildTools }
    Id = 'Microsoft.VisualStudio.2022.BuildTools'
    Extra = @('--override', '--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended')
  },
  @{
    Name = "Node.js $minNode or newer"
    Test = { Test-Node }
    Id = 'OpenJS.NodeJS.LTS'
    Extra = @()
  },
  @{
    Name = 'Rust (rustup)'
    Test = { Test-Rustup }
    Id = 'Rustlang.Rustup'
    Extra = @()
  }
)

$missing = @($steps | Where-Object { -not (& $_.Test) })

foreach ($step in $steps) {
  $state = if ($missing -contains $step) { 'missing' } else { 'ok' }
  Write-Host ("{0,-8} {1}" -f $state, $step.Name)
}

if ($CheckOnly) {
  if ($missing.Count -gt 0) { exit 1 }
  exit 0
}

if ($missing.Count -gt 0) {
  if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
    Write-Host 'winget was not found. Install "App Installer" from the Microsoft Store, or install the missing items by hand (see README.md), then run this again.'
    exit 1
  }
  if (-not $Yes) {
    $answer = Read-Host "Install the $($missing.Count) missing item(s) with winget? Windows may ask for administrator approval. [y/N]"
    if ($answer -notmatch '^(y|yes)$') { Write-Host 'Nothing installed.'; exit 1 }
  }
  foreach ($step in $missing) {
    Write-Host "Installing $($step.Name) ..."
    & winget install --id $step.Id --exact --accept-package-agreements --accept-source-agreements @($step.Extra)
    if ($LASTEXITCODE -ne 0) {
      Write-Host "winget could not install $($step.Id) (exit $LASTEXITCODE). Fix that, then run this again."
      exit 1
    }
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
