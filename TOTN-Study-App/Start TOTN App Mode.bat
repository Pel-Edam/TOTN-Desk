@echo off
setlocal
cd /d "%~dp0"
rem TOTN now always opens in its own Edge app window. This shortcut keeps the old name.
call "%~dp0Start TOTN.bat" %*
