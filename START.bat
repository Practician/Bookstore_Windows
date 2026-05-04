@echo off
title Bookstore Application
echo ========================================
echo Starting Bookstore Backend...
echo ========================================
cd /d "%~dp0"
start "Backend" cmd /c "cd backend && java -jar build\libs\bookstore-backend-1.0.0.jar"

echo Waiting for backend to start...
timeout /t 3 /nobreak

echo ========================================
echo Starting Bookstore Frontend...
echo ========================================
cd /d "%~dp0"
start "Bookstore" cmd /c "cd electron && node_modules\.bin\electron ."

echo ========================================
echo Bookstore started!
echo ========================================
pause
