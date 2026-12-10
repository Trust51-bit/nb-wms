@echo off
rem Piano B per Windows: avvia NB WMS con Node.js 26.15 o successivo.
rem Doppio clic su questo file.
chcp 65001 >nul
cd /d "%~dp0.."

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo ERRORE: Node.js non e' installato. Scaricalo da https://nodejs.org ^(versione 26.15 o successiva^), installalo e riprova.
  goto fine
)

for /f "tokens=1,2 delims=." %%a in ('node --version') do (
  set "MAGGIORE=%%a"
  set "MINORE=%%b"
)
set "MAGGIORE=%MAGGIORE:v=%"
set "VERSIONE_OK=0"
if %MAGGIORE% GTR 26 set "VERSIONE_OK=1"
if %MAGGIORE% EQU 26 if %MINORE% GEQ 15 set "VERSIONE_OK=1"
if "%VERSIONE_OK%"=="0" (
  echo.
  echo ERRORE: serve Node.js 26.15 o successivo. Scarica quella nuova da https://nodejs.org e riprova.
  node --version
  goto fine
)

if not exist node_modules (
  echo Primo avvio: installo le dipendenze ^(serve Internet, qualche minuto^)...
  call npm ci
  if errorlevel 1 (
    echo ERRORE: installazione delle dipendenze non riuscita. Controlla la connessione a Internet e riprova.
    goto fine
  )
)

if not exist apps\web\dist\index.html (
  echo Costruisco l'interfaccia grafica...
  call npm -w @nbwms/web run build
  if errorlevel 1 (
    echo ERRORE: costruzione dell'interfaccia non riuscita.
    goto fine
  )
)

node apps\server\bin\nbwms.mjs demo %*

:fine
echo.
pause
