"""Orderbook — Launcher.

Usage:
  python run.py              # normal start
  python run.py --skip-tests # skip npm test (faster)
  python run.py --no-browser # don't auto-open browser
  python run.py --no-share   # skip Cloudflare share link
  python run.py --port 5173  # custom port
"""

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DEFAULT_PORT = 5173


def fail(msg):
    print(f"\n  ERROR  {msg}", flush=True)
    sys.exit(1)


def run_silent(cmd):
    return subprocess.run(cmd, cwd=str(ROOT), shell=(os.name == "nt"),
                          capture_output=True, text=True)


# ── checks ──────────────────────────────────────────────────────────────────

def check_node():
    res = run_silent(["node", "-v"])
    if res.returncode != 0:
        fail("Node.js not found. Install from https://nodejs.org/")
    ver = res.stdout.strip()
    parts = ver.lstrip("v").split(".")
    major, minor = int(parts[0]), int(parts[1])
    if major < 22 or (major == 22 and minor < 13):
        fail(f"Node.js >= 22.13 required (found {ver}). Update from https://nodejs.org/")
    return ver


def check_node_modules():
    if not (ROOT / "node_modules").exists():
        print("  Installing dependencies...", flush=True)
        r = subprocess.run(["npm", "install"], cwd=str(ROOT), shell=(os.name == "nt"))
        if r.returncode != 0:
            fail("npm install failed.")


def check_env():
    if not (ROOT / ".env").exists():
        ex = ROOT / ".env.example"
        if ex.exists():
            shutil.copy2(ex, ROOT / ".env")


def check_upstox():
    creds = ROOT / ".cache" / "credentials" / "upstox.json"
    if not creds.exists():
        return "Yahoo Finance (no Upstox credentials)"
    try:
        d = json.loads(creds.read_text(encoding="utf-8"))
        token = (
            d.get("accessToken", "").strip()
            or d.get("access_token", "").strip()
            or d.get("analyticsToken", "").strip()
        )
        
        if not token:
            return "Yahoo Finance (Upstox key present but no token)"
        
        # Check token expiration
        import base64
        try:
            # JWT format: header.payload.signature
            payload = token.split('.')[1]
            # Add padding if needed
            payload += '=' * (4 - len(payload) % 4)
            decoded = json.loads(base64.urlsafe_b64decode(payload))
            exp = decoded.get('exp', 0)
            if exp and time.time() > exp:
                return "Yahoo Finance (Upstox token expired)"
        except Exception:
            pass  # If we can't decode, assume it's valid
        
        if d.get("apiKey", "").strip() and token:
            return "Upstox API"
        return "Yahoo Finance (Upstox key present but no token)"
    except Exception:
        return "Yahoo Finance"


def check_tests(skip):
    if skip:
        return "skipped"
    r = subprocess.run(["npm", "test"], cwd=str(ROOT), shell=(os.name == "nt"),
                       capture_output=True, text=True, encoding="utf-8", errors="replace")
    stdout = r.stdout or ""
    stderr = r.stderr or ""
    if r.returncode != 0:
        # Print only the failing lines so the user knows what broke
        for line in stdout.splitlines() + stderr.splitlines():
            if any(k in line for k in ("not ok", "FAIL", "Error", "failing")):
                print(f"    {line}", flush=True)
        fail("Tests failed. Fix above, or use --skip-tests to bypass.")
    # Count passed tests from output
    m = re.search(r"(\d+) passing", stdout + stderr)
    return f"{m.group(1)} passed" if m else "passed"


# ── browser + tunnel ─────────────────────────────────────────────────────────

def open_browser_when_ready(port):
    url = f"http://localhost:{port}/health"
    for _ in range(60):
        time.sleep(0.4)
        try:
            with urllib.request.urlopen(url, timeout=2) as r:
                if json.loads(r.read()).get("status") == "ok":
                    webbrowser.open(f"http://localhost:{port}")
                    return
        except Exception:
            pass
    webbrowser.open(f"http://localhost:{port}")


def find_cloudflared():
    cf = shutil.which("cloudflared")
    if cf:
        return cf
    for p in (
        r"C:\Program Files (x86)\cloudflared\cloudflared.exe",
        r"C:\Program Files\cloudflared\cloudflared.exe",
        r"C:\ProgramData\chocolatey\bin\cloudflared.exe",
    ):
        if Path(p).exists():
            return p
    return None


def start_tunnel(port):
    cf = find_cloudflared()
    if not cf:
        print("  Share link  — cloudflared not installed  "
              "(winget install --id Cloudflare.cloudflared)", flush=True)
        return None

    proc = subprocess.Popen(
        [cf, "tunnel", "--url", f"http://localhost:{port}"],
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
        text=True, bufsize=1,
    )

    def _watch():
        pat = re.compile(r"https://[a-zA-Z0-9-]+\.trycloudflare\.com")
        for line in proc.stdout:
            m = pat.search(line)
            if m:
                print(f"\n  Share link  {m.group(0)}", flush=True)
                break

    threading.Thread(target=_watch, daemon=True).start()
    return proc


# ── main ─────────────────────────────────────────────────────────────────────

def main():
    ap = argparse.ArgumentParser(description="Orderbook Launcher")
    ap.add_argument("--skip-tests", action="store_true")
    ap.add_argument("--no-browser", action="store_true")
    ap.add_argument("--no-share",   action="store_true")
    ap.add_argument("--port", type=int, default=DEFAULT_PORT)
    args = ap.parse_args()

    print(flush=True)
    print("  Orderbook", flush=True)
    print("  -------------------------------------", flush=True)

    node_ver  = check_node()
    check_node_modules()
    check_env()
    provider  = check_upstox()
    test_res  = check_tests(args.skip_tests)

    print(f"  Node      {node_ver}", flush=True)
    print(f"  Provider  {provider}", flush=True)
    print(f"  Tests     {test_res}", flush=True)
    print(f"  URL       http://localhost:{args.port}", flush=True)
    print("  -------------------------------------", flush=True)
    print("  Starting... (Ctrl+C to stop)", flush=True)
    print(flush=True)

    if not args.no_browser:
        threading.Thread(target=open_browser_when_ready,
                         args=(args.port,), daemon=True).start()

    env = os.environ.copy()
    if args.port != DEFAULT_PORT:
        env["PORT"] = str(args.port)

    server = subprocess.Popen(["node", "--no-warnings", "server.mjs"], cwd=str(ROOT), env=env)
    cf     = None if args.no_share else start_tunnel(args.port)

    try:
        sys.exit(server.wait())
    except KeyboardInterrupt:
        print("\n  Stopping...", flush=True)
        for p in (cf, server):
            if p:
                p.terminate()
        for p in (cf, server):
            if p:
                try:    p.wait(timeout=5)
                except: p.kill()
        sys.exit(0)


if __name__ == "__main__":
    main()
