# Starts the local MinIO server used for CMS media storage in development.
# API:     http://localhost:9000  (matches MINIO_ENDPOINT/MINIO_PORT in .env)
# Console: http://localhost:9001  (login with the credentials below)
#
# Usage:  powershell -File scripts/start-minio.ps1
# Data is kept in C:\minio\data between restarts. Stop with Ctrl+C if run
# in the foreground, or `Stop-Process -Name minio` if started detached.

$ErrorActionPreference = "Stop"

$MinioExe = "C:\minio\minio.exe"
$DataDir = "C:\minio\data"

if (-not (Test-Path $MinioExe)) {
    Write-Host "minio.exe not found at $MinioExe. Download it first:"
    Write-Host '  Invoke-WebRequest -Uri "https://dl.min.io/server/minio/release/windows-amd64/minio.exe" -OutFile "C:\minio\minio.exe"'
    exit 1
}

if (-not (Test-Path $DataDir)) {
    New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
}

if (Get-Process minio -ErrorAction SilentlyContinue) {
    Write-Host "MinIO is already running."
    exit 0
}

# Must match MINIO_ACCESS_KEY / MINIO_SECRET_KEY in .env
$env:MINIO_ROOT_USER = "minioadmin"
$env:MINIO_ROOT_PASSWORD = "minioadmin123"

& $MinioExe server $DataDir --console-address ":9001"
