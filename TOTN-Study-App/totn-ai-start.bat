@echo off
setlocal
cd /d "%~dp0"
rem Compatibility shortcut: the Node app now owns the single local model runtime.
echo TOTN Desk manages local models inside the Library.
echo Starting TOTN Desk instead of a separate fixed-model server...
echo.
call "%~dp0Start TOTN.bat" %*
