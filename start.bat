@echo off
rem ALL-NIGHTER booth launcher for Windows: double-click this file.
rem Extra options are passed on, e.g.  start.bat --lan
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed: https://nodejs.org & pause & exit /b 1)
if not exist node_modules (echo Installing packages... & call npm install || (pause & exit /b 1))
call npm run booth -- %*
pause
