@echo off
setlocal
cd /d "%~dp0"

echo Running focused test suite...
if not exist ".test-output" mkdir ".test-output"
node\node.exe --test ai-only-ui.test.mjs studio-browser.test.mjs study-ai.test.mjs server.test.mjs general-chat.test.mjs model-runtime.test.mjs error-log.test.mjs ui.test.mjs sw-takeover.test.mjs > ".test-output\release-test-report.txt" 2>&1
set "TEST_RESULT=%errorlevel%"
type ".test-output\release-test-report.txt"
if not "%TEST_RESULT%"=="0" (
  echo Tests failed. Fix before releasing.
  pause
  exit /b 1
)

set "ISCC=C:\Program Files (x86)\Inno Setup 6\ISCC.exe"
if not exist "%ISCC%" set "ISCC=C:\Program Files\Inno Setup 6\ISCC.exe"
if not exist "%ISCC%" (
  echo Inno Setup 6 is not installed.
  echo Install it from https://jrsoftware.org/isdl.php then rerun this script.
  echo Installer scripts are TOTN-Desk.iss and TOTN-Desk-AppOnly.iss
  pause
  exit /b 1
)

echo Building app-only installer...
"%ISCC%" TOTN-Desk-AppOnly.iss
if errorlevel 1 (
  echo App-only installer build failed.
  pause
  exit /b 1
)

echo Updating installer size and SHA-256 in README.md and RELEASE-NOTES.md...
node\node.exe update-release-hashes.mjs
if errorlevel 1 (
  echo Release hash update failed.
  pause
  exit /b 1
)

echo Building full installer...
"%ISCC%" TOTN-Desk.iss
if errorlevel 1 (
  echo Full installer build failed.
  pause
  exit /b 1
)

echo Release build complete. App-only installer is in release-apponly; full installer is in release.
echo Test report: .test-output\release-test-report.txt
pause
