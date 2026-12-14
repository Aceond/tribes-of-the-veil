@echo off
rem wow-tribes LAN server launcher
cd /d "%~dp0"
where node >nul 2>nul
if %errorlevel%==0 (
  node server.js %*
  goto :eof
)
rem fallback: node bundled with WorkBuddy
set NODE_EXE=%USERPROFILE%\.workbuddy\binaries\node\versions\22.23.4-6\node.exe
if exist "%NODE_EXE%" (
  "%NODE_EXE%" server.js %*
  goto :eof
)
echo [ERROR] node not found. Install Node.js or add node.exe to PATH.
pause
