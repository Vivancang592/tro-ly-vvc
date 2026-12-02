@echo off
setlocal
set "VS=C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat"
if not exist "%VS%" (
  echo Khong tim thay Visual Studio Build Tools.
  echo Hay cai "Desktop development with C++" trong Visual Studio Installer.
  exit /b 1
)
call "%VS%" >nul
if errorlevel 1 exit /b 1
set "PATH=%USERPROFILE%\.cargo\bin;%PATH%"
set "CARGO_HTTP_PROXY="
cd /d "%~dp0src-tauri"
cargo check