$ErrorActionPreference = "Stop"
Set-Location -LiteralPath $PSScriptRoot

# Optional: uncomment and fill your Baidu JS API browser AK.
# $env:BAIDU_MAP_AK = "your_baidu_map_ak"
# Optional: uncomment and fill your Baidu Web API route AK. If omitted, BAIDU_MAP_AK will be reused.
# $env:BAIDU_ROUTE_AK = "your_baidu_route_ak"

$bundledNode = Join-Path $env:USERPROFILE ".cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
if (Test-Path -LiteralPath $bundledNode) {
  & $bundledNode server.js
} else {
  & node server.js
}
