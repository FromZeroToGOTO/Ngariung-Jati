@echo off
REM Menyalakan layanan AI Sumping.ai memakai Python di .venv (tidak perlu aktivasi)
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo [!] .venv belum ada. Jalankan dulu: python -m venv .venv
  exit /b 1
)
".venv\Scripts\python.exe" -m uvicorn app.main:app --reload --port 8001
