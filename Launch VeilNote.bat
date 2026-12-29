@echo off
set "APP_DIR=%~dp0"
if not exist "%APP_DIR%package.json" (
  set "APP_DIR=C:\Users\KorinCorin\.gemini\antigravity\scratch\veilnote\"
)
cd /d "%APP_DIR%"
if not exist "dist\index.html" (
  echo Building VeilNote...
  call npm run build
)
if exist "node_modules\electron\dist\electron.exe" (
  start "" "node_modules\electron\dist\electron.exe" .
) else (
  call npm start
)

