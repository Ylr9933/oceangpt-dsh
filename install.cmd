@echo off
setlocal
pushd "%~dp0" || exit /b 1
where node >nul 2>&1
if errorlevel 1 (
  echo Install Node.js 24.22.3 or newer supported LTS from https://nodejs.org and retry.
  set "result=1"
) else (
  node scripts\install.mjs
  call set "result=%%errorlevel%%"
)
popd
if not defined OCEANGPT_NO_PAUSE pause
exit /b %result%
