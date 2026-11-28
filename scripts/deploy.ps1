<#
.SYNOPSIS
  Quote fees, deploy contracts/ascribe.py, and record the address for the frontend.

.EXAMPLE
  ./scripts/deploy.ps1 -Network studionet
#>
[CmdletBinding()]
param(
  [string]$Network = "studionet",
  [switch]$NoEnv
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$cli = (Get-Command genlayer.cmd -ErrorAction SilentlyContinue).Source
if (-not $cli) {
  $cli = (Get-Command genlayer -ErrorAction SilentlyContinue).Source
}
if (-not $cli) {
  throw "GenLayer CLI not found. Install it and make sure 'genlayer' is on PATH (0.40.0+)."
}

$accountList = (& $cli account list 2>&1 | Out-String)
if ($accountList -match "No accounts found") {
  throw "No GenLayer account found. Create one with: genlayer account create --name ascribe"
}

Write-Host "GenLayer CLI: $cli"
Write-Host "Setting network to $Network"
& $cli network set $Network
if ($LASTEXITCODE -ne 0) { throw "Could not switch network." }

Write-Host "Quoting deploy fees..."
$fees = (& $cli estimate-fees --json 2>$null | Out-String).Trim()
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($fees)) {
  Write-Warning "Could not quote fees; letting the CLI estimate at deploy time."
  $fees = ""
}

Write-Host "Deploying contracts/ascribe.py..."
$deployArgs = @("deploy", "--contract", "contracts/ascribe.py")
if ($fees) { $deployArgs += @("--fees", $fees) }
$output = (& $cli @deployArgs 2>&1 | Out-String)
Write-Host $output
if ($LASTEXITCODE -ne 0) { throw "Deploy failed." }

$match = [regex]::Match($output, "0x[a-fA-F0-9]{40}(?![0-9a-fA-F])")
if (-not $match.Success) {
  throw "Deploy finished but no contract address was found in the output. Copy it manually."
}
$address = $match.Value
Write-Host "Contract address: $address"

if (-not $NoEnv) {
  $frontendChain = switch ($Network.ToLowerInvariant()) {
    "studionet" { "studionet" }
    "testnet-bradbury" { "testnetBradbury" }
    "testnetbradbury" { "testnetBradbury" }
    "localnet" { "localnet" }
    default { "studionet" }
  }
  $envPath = Join-Path $root "frontend/.env.local"
  if (Test-Path $envPath) {
    Copy-Item $envPath "$envPath.bak" -Force
    Write-Host "Existing frontend/.env.local backed up to .env.local.bak"
  }
  @(
    "VITE_ASCRIBE_ADDRESS=$address",
    "VITE_CHAIN=$frontendChain"
  ) | Set-Content -Path $envPath -Encoding ascii
  Write-Host "Wrote frontend/.env.local"
}

Write-Host ""
Write-Host "Next: cd frontend; npm install; npm run dev"
