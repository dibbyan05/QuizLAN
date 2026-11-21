@echo off
setlocal
title QuizLAN Launcher

cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
    echo Node.js is not installed or is not on PATH.
    echo Install Node.js 18 or newer, then run this file again.
    pause
    exit /b 1
)

if not exist "node_modules\express" (
    echo Installing QuizLAN dependencies...
    call npm install
    if errorlevel 1 (
        echo Dependency installation failed.
        pause
        exit /b 1
    )
)

echo Starting QuizLAN platform and server...
start "QuizLAN Server" cmd /k "cd /d "%~dp0" && npm start"

timeout /t 2 /nobreak >nul
start "" "http://localhost:3000/"

echo.
echo QuizLAN is starting on the Landing page. Keep the QuizLAN Server window open while using it.
echo Other devices on the same Wi-Fi can join using the LAN address shown there.
echo.
endlocal
