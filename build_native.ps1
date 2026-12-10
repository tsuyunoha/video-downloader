
$ErrorActionPreference = "Stop"

$ProjectRoot = $PSScriptRoot
$NativeDir = Join-Path $ProjectRoot "native"

# 確認 host.py 存在
if (-not (Test-Path (Join-Path $NativeDir "host.py"))) {
    throw "找不到 native/host.py"
}

# 停止舊版 host.exe
Write-Host "[1/3] Stopping existing host.exe..." -ForegroundColor Cyan

$Processes = Get-Process host -ErrorAction SilentlyContinue

if ($Processes) {
    $Processes | Stop-Process -Force
    Start-Sleep -Milliseconds 500

    if (Get-Process host -ErrorAction SilentlyContinue) {
        throw "無法停止舊版 host.exe，取消打包！"
    }

    Write-Host "Old host.exe stopped." -ForegroundColor Green
}
else {
    Write-Host "No running host.exe found." -ForegroundColor Yellow
}

# 進入 native 資料夾並打包
Push-Location $NativeDir

try {
    Write-Host "[2/3] Building host.exe..." -ForegroundColor Cyan

    python -m PyInstaller `
        --onefile `
        --console `
        --name host `
        --noconfirm `
        host.py

    if ($LASTEXITCODE -ne 0) {
        throw "PyInstaller build failed!"
    }

    Write-Host "[3/3] Build completed!" -ForegroundColor Green
    Write-Host "Output: native/dist/host.exe" -ForegroundColor Green
}
finally {
    Pop-Location
}
