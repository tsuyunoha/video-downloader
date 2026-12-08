@echo off
setlocal

set "NATIVE_DIR=%~dp0development\native"
set "HOST_EXE=%NATIVE_DIR%\host.exe"
set "HOST_MANIFEST=%NATIVE_DIR%\host.json"

if not exist "%HOST_EXE%" (
    echo [ERROR] host.exe not found.
    pause
    exit /b 1
)

powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference = 'Stop'; try { $manifest = [ordered]@{ name = 'com.video_downloader.host'; description = 'Video Downloader Native Host'; path = $env:HOST_EXE; type = 'stdio'; allowed_origins = @('chrome-extension://lhmhfekinphgfamgpbdnbidjfjfockig/') }; $json = $manifest | ConvertTo-Json -Depth 3; [System.IO.File]::WriteAllText($env:HOST_MANIFEST, $json, [System.Text.UTF8Encoding]::new($false)); $registry = 'HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.video_downloader.host'; New-Item -Path $registry -Force | Out-Null; Set-Item -Path $registry -Value $env:HOST_MANIFEST; Write-Host 'Native Host registered successfully!'; exit 0 } catch { Write-Error $_; exit 1 }"

if errorlevel 1 (
    echo [ERROR] Native Host registration failed.
    pause
    exit /b 1
)

echo.
echo Setup completed!
pause
