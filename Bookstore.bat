@echo off
title Bookstore Application
echo ========================================
echo Starting Bookstore Application
echo ========================================
cd /d "%~dp0electron"
start "" "node_modules\electron\dist\electron.exe" .
