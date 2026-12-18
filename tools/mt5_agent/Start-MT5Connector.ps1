# Start in a native Windows desktop session; use a dedicated MT5 terminal.
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$python = Join-Path $PSScriptRoot '.venv\Scripts\python.exe'
if (-not (Test-Path $python)) { throw 'Run Setup-MT5Connector.ps1 first.' }
if (-not (Test-Path 'agent.config.json')) { throw 'Add an account in Delta Research, pair it, and download agent.config.json to this folder.' }
& $python live_sync.py --config agent.config.json --interval 15
exit $LASTEXITCODE
