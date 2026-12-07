@echo off
REM Clean up old RouteLab servers and start backend + frontend. Args are passed to dev.ps1 (e.g. dev.cmd -Open).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0dev.ps1" %*
