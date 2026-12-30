@echo off
setlocal
cd /d "%~dp0"

set "NODE=%~dp0node\node.exe"
if not exist "%NODE%" (
  echo TOTN could not find its bundled Node runtime:
  echo     %NODE%
  echo Restore node.exe from the verified Node v20.20.2 Windows x64 distribution.
  pause
  exit /b 1
)
if not exist "%~dp0llama.cpp\llama-server.exe" (
  echo TOTN could not find llama.cpp\llama-server.exe and its required DLLs.
  echo Restore the verified llama.cpp b13728 Windows CPU x64 runtime folder.
  pause
  exit /b 1
)

echo ============================================================
echo  TOTN DESK - LOCAL MODELS, INK, AND READING GUIDES
echo  app    : http://127.0.0.1:4317/study
echo  runtime: llama.cpp b13728 / Node v20.20.2
echo ============================================================
echo.
echo One window manages TOTN and the selected local model.
echo Open Library to load, download, import, switch, or remove GGUF files.
echo Inference stays on this computer. Internet is used only when you explicitly
echo search the Library catalog or download a model. No remote inference fallback.

echo.
echo The first context choice is 16384 tokens. If it is too slow or heavy,
echo close TOTN, record the result, and restart after setting:
echo     set TOTN_CTX_SIZE=8192
echo Real Windows speed, accuracy, compatibility, and peak RAM are unmeasured.
echo.
"%NODE%" server.mjs --open
if errorlevel 1 (
  echo.
  echo TOTN stopped with a problem. Read the messages above.
  echo Check the runtime, available RAM, and whether port 4317 or 4318 is in use.
  pause
)
