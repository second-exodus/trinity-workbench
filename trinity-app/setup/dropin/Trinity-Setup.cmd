@echo off
rem  Trinity launcher for Windows - just double-click it.
rem  Node: the bundled runtime\node.exe if there is one, otherwise the installed node.
rem  Engine: cloned into .trinity\ when missing (a freshly cloned project has none). Then dropin.js
rem  sets the project up and the workbench is opened. Running it twice does no harm: steps already
rem  done are skipped and no file gets overwritten.
setlocal
cd /d "%~dp0"
title Trinity Setup

rem  --- which Node to use --------------------------------------------------------------------
set "NODE="
if exist "runtime\node.exe" set "NODE=%~dp0runtime\node.exe"
if not defined NODE if exist "trinity-workbench\runtime\node.exe" set "NODE=%~dp0trinity-workbench\runtime\node.exe"
if defined NODE goto have_node
where node >nul 2>nul
if errorlevel 1 goto no_node
set "NODE=node"
:have_node

rem  --- where the engine is: beside this file, or inside trinity-workbench\ on a repeated run --
set "ENGINE=.trinity\trinity-app\engine\dropin.js"
if not exist "%ENGINE%" if exist "trinity-workbench\.trinity\trinity-app\engine\dropin.js" set "ENGINE=trinity-workbench\.trinity\trinity-app\engine\dropin.js"
if exist "%ENGINE%" goto have_engine
where git >nul 2>nul
if errorlevel 1 goto no_git
echo.
echo   Trinity wird heruntergeladen / downloading Trinity ...
git clone -- "{{TRINITY_URL}}" .trinity
if errorlevel 1 goto clone_failed
:have_engine

rem  --- set up first, without a browser (dropin.js also copies the bundled Node to the workbench)
"%NODE%" "%ENGINE%" "%~dp0." --no-ui %*
if errorlevel 1 goto stop

rem  --- find the workbench: beside this file, or one folder up when "Extract All" made a folder ---
set "BASE=%~dp0trinity-workbench"
if not exist "%BASE%\trinity.js" if exist "%~dp0..\trinity-workbench\trinity.js" set "BASE=%~dp0..\trinity-workbench"
if not exist "%BASE%\trinity.js" set "BASE=%~dp0."
if not exist "%BASE%\runtime\node.exe" goto open_ui
set "NODE=%BASE%\runtime\node.exe"
rem  the workbench has its own Node now, so the one unpacked from the zip can go
if exist "%~dp0runtime\node.exe" if /i not "%BASE%"=="%~dp0." rmdir /s /q "%~dp0runtime"

:open_ui
"%NODE%" "%BASE%\trinity.js" ui
if errorlevel 1 pause
endlocal
goto :eof

:no_node
echo.
echo   Node.js wurde nicht gefunden / Node.js was not found.
echo   Installiere bitte die LTS-Version von / please install the LTS release from:
echo   https://nodejs.org
echo   und starte diese Datei danach erneut / and start this file again afterwards.
start "" "https://nodejs.org"
pause
exit /b 1

:no_git
echo.
echo   git wurde nicht gefunden / git was not found.
echo   Installiere bitte Git fuer Windows von / please install Git for Windows from:
echo   https://git-scm.com
echo   Damit kommt auch die Anmeldung per Browser / that also provides the browser sign-in.
start "" "https://git-scm.com/download/win"
pause
exit /b 1

:clone_failed
echo.
echo   Herunterladen fehlgeschlagen / download failed - die Meldung oben sagt warum / the message above says why.
pause
exit /b 1

:stop
pause
exit /b 1
