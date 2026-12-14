@echo off
rem wow-tribes LAN server + Cloudflare Quick Tunnel (public URL for players outside your Wi-Fi)
cd /d "%~dp0"

if not exist "cloudflared.exe" (
  echo.
  echo [tunnel] cloudflared.exe not found in this folder.
  echo.
  echo   1. Download "cloudflared-windows-amd64.exe" from:
  echo      https://github.com/cloudflare/cloudflared/releases/latest
  echo   2. Rename it to cloudflared.exe
  echo   3. Put it in this same folder, then run this file again.
  echo.
  echo   Opening the download page in your browser...
  start "" "https://github.com/cloudflare/cloudflared/releases/latest"
  echo.
  pause
  goto :eof
)

where node >nul 2>nul
if %errorlevel%==0 (
  node server.js --tunnel %*
  goto :eof
)
set NODE_EXE=%USERPROFILE%\.workbuddy\binaries\node\versions\22.23.4-6\node.exe
if exist "%NODE_EXE%" (
  "%NODE_EXE%" server.js --tunnel %*
  goto :eof
)
echo [ERROR] node not found. Install Node.js or add node.exe to PATH.
pause
