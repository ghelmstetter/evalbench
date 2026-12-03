@echo off
rem Starts EvalBench and opens it in your browser. Double-click to run.
rem Leave this window open while you use the app; close it (or press Ctrl+C) to stop.
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js isn't installed or isn't on your PATH. Get version 20 or later from https://nodejs.org/
  pause
  exit /b 1
)

if not exist node_modules (
  echo Installing packages, first time only ...
  call npm install
  if errorlevel 1 (
    echo npm install failed. See the messages above.
    pause
    exit /b 1
  )
)

rem Open the browser once the server answers, so the page doesn't load before it's ready.
start "" /b cmd /q /c "for /l %%i in (1,1,60) do (curl -s -o nul http://localhost:3000 && (start "" http://localhost:3000 & exit) || ping -n 2 127.0.0.1 >nul)"

echo Starting EvalBench at http://localhost:3000 ...
call npm run dev
pause
