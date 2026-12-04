@echo off
title NexusCast — Servidor + App Windows
cd /d D:\NexusCast
echo ================================================
echo   Iniciando NexusCast (Servidor Local + App)
echo ================================================
start "NexusCast Server" cmd /k "npm.cmd start"
timeout /t 2 /nobreak >nul
start "NexusCast Desktop" cmd /c "npm.cmd --prefix desktop start"
