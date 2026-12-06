@echo off
REM DealRadar derleme betigi — tek dosya EXE uretir.
REM Gereksinim: Bun (https://bun.sh)

setlocal
cd /d "%~dp0"

where bun >nul 2>nul
if errorlevel 1 (
  echo [HATA] Bun bulunamadi.
  echo Kurulum: powershell -c "irm bun.sh/install.ps1 ^| iex"
  exit /b 1
)

if not exist dist mkdir dist

echo === Self-test ===
call bun run src/index.js --self-test
if errorlevel 1 (
  echo [HATA] Self-test basarisiz. Derleme iptal.
  exit /b 1
)

echo.
echo === Derleniyor ===
call bun build src/index.js --compile --minify --windows-hide-console --windows-icon=assets/DealRadar.ico --outfile dist/DealRadar.exe
if errorlevel 1 (
  echo [HATA] Derleme basarisiz.
  exit /b 1
)

echo.
echo === Derlenmis EXE self-test ===
dist\DealRadar.exe --self-test
if errorlevel 1 (
  echo [HATA] EXE self-test basarisiz.
  exit /b 1
)

echo.
echo TAMAM: dist\DealRadar.exe
for %%F in (dist\DealRadar.exe) do echo Boyut: %%~zF bayt
exit /b 0
