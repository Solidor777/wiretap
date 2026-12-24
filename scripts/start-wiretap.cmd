@echo off
REM Wiretap sidecar - double-click to start the local terminal bridge. Close this window to stop it.
cd /d "%~dp0.."
where node >nul 2>nul || (echo Node.js is required but was not found on PATH. & pause & exit /b 1)
node scripts\check-node.mjs || (pause & exit /b 1)
node scripts\check-install.mjs
if errorlevel 1 (
   echo Installing dependencies...
   call npm ci --omit=dev || (pause & exit /b 1)
)
echo Starting Wiretap sidecar...  ^(close this window to stop^)
call npm run server:start
pause
