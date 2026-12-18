# Run from the native Windows user session, with the official broker MT5 terminal installed.
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$python = Join-Path $PSScriptRoot '.venv\Scripts\python.exe'
if (-not (Test-Path $python)) {
    if (-not (Get-Command py.exe -ErrorAction SilentlyContinue)) {
        throw 'Install official Windows x64 Python 3.12 from python.org, including the Python launcher, then rerun this script.'
    }
    & py.exe -3.12 -m venv .venv
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the native Windows Python environment.' }
}
& $python -m pip install -r requirements.txt
if ($LASTEXITCODE -ne 0) { throw 'Connector dependency installation failed.' }
Write-Host 'Connector Python environment prepared. Save the downloaded pairing configuration as agent.config.json.'
