@echo off
cd /d "%~dp0"
if not exist node_modules call npm install
echo Open http://localhost:3000/c/pietrader in your browser
call npm start
pause
