@echo off
title Orderbook — Cloudflare Tunnel Share
echo.
echo ========================================================
echo   Orderbook — Shareable Link via Cloudflare Tunnel
echo ========================================================
echo.
echo   Make sure Orderbook is already running on
echo   http://localhost:5173  (via run.py or npm start)
echo   before using this.
echo.
echo   Anyone with the generated link can VIEW your live
echo   terminal. Close this window to immediately stop sharing.
echo.
where cloudflared >nul 2>&1
if errorlevel 1 (
  echo [ERROR] cloudflared is not installed.
  echo.
  echo Install it by running this in PowerShell:
  echo   winget install --id Cloudflare.cloudflared
  echo.
  echo Then re-run share.cmd.
  echo.
  pause
  exit /b 1
)
cloudflared tunnel --url http://localhost:5173
pause
