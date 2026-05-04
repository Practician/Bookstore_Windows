@echo off
echo Starting Backend...
cd /d "C:\Users\Administrator\Bookstore_Windows\backend"
start "Backend" java -jar "C:\Users\Administrator\Bookstore_Windows\backend\build\libs\bookstore-backend-1.0.0.jar"

timeout /t 3

echo Starting Frontend...
cd /d "C:\Users\Administrator\Bookstore_Windows\electron"
start "Frontend" "C:\Users\Administrator\Bookstore_Windows\electron\node_modules\electron\dist\electron.exe" "C:\Users\Administrator\Bookstore_Windows\electron"

echo Done!
pause
