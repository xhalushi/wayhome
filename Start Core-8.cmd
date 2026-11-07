@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo Set up the Python environment using the Core-8 section in README.md.
  pause
  exit /b 1
)
".venv\Scripts\python.exe" "headset\core8.py" %*
if errorlevel 1 (
  echo Check that the amplifier is on, Bluetooth is enabled, and other EEG apps are closed.
  pause
)
