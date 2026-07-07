@echo off
setlocal
cd /d "%~dp0"

REM Optional: set your Baidu JS API browser AK here.
REM set BAIDU_MAP_AK=your_baidu_map_ak
REM Optional: set your Baidu Web API route AK here. If omitted, BAIDU_MAP_AK will be reused.
REM set BAIDU_ROUTE_AK=your_baidu_route_ak

set "BUNDLED_NODE=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
if exist "%BUNDLED_NODE%" (
  "%BUNDLED_NODE%" server.js
) else (
  node server.js
)

pause
