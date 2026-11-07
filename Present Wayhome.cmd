@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo Set up the Core-8 reader as described in README.md.
  pause
  exit /b 1
)
if not exist "dist\index.html" (
  call npm.cmd run build
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
".venv\Scripts\python.exe" "headset\core8.py" --present %*
if errorlevel 1 (
  echo Check that the headset is powered and close any standalone EEG recorder.
  pause
)
