@echo off
rem Double-click to start Basement Planner. Leave this window open while you work.
title Basement Planner
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0server.ps1" %*
if errorlevel 1 pause
