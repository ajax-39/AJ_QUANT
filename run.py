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


def find_ngrok():
    ng = shutil.which("ngrok")
    if ng:
        return ng
    local = os.environ.get("LOCALAPPDATA", "")
    for p in (
        Path(local) / "Microsoft" / "WinGet" / "Links" / "ngrok.exe",
        Path(local) / "Microsoft" / "WindowsApps" / "ngrok.exe",
        Path(r"C:\Program Files\ngrok\ngrok.exe"),
        Path(r"C:\ProgramData\chocolatey\bin\ngrok.exe"),
    ):
        if p.exists():
            return str(p)
    return None


def start_share_listener(port):
    ng = find_ngrok()
    if not ng:
        print("  Share link  ngrok not installed (winget install Ngrok.Ngrok)", flush=True)
        return None

    state = {"proc": None, "stopped": False, "lock": threading.Lock()}
    print("  Share link  Press 's' in this terminal anytime to generate/stop an ngrok link", flush=True)

    def _stop_ngrok():
        proc = state["proc"]
        state["proc"] = None
        if proc:
            try:
                proc.terminate()
                proc.wait(timeout=4)
            except Exception:
                try:
                    proc.kill()
                except Exception:
                    pass

    def _start_ngrok():
        print("  Share link  starting ngrok...", flush=True)
        proc = subprocess.Popen(
            [ng, "http", f"http://127.0.0.1:{port}", "--log=stdout"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        state["proc"] = proc
        url = None
        for _ in range(30):
            if state["stopped"] or proc.poll() is not None:
                break
            try:
                with urllib.request.urlopen("http://127.0.0.1:4040/api/tunnels", timeout=1.5) as r:
                    data = json.loads(r.read())
                    for t in data.get("tunnels", []):
                        pub = t.get("public_url", "")
                        if pub.startswith("https://"):
                            url = pub
                            break
                    if url:
                        break
            except Exception:
                pass
            time.sleep(0.4)
        if url:
            print(f"\n  Share link  {url}  (press 's' to stop)\n", flush=True)
        else:
            _stop_ngrok()
            print("  Share link  failed to start ngrok (check authtoken / existing ngrok session)", flush=True)

    def _toggle():
        with state["lock"]:
            if state["stopped"]:
                return
            if state["proc"] and state["proc"].poll() is None:
                _stop_ngrok()
                print("\n  Share link  stopped. (press 's' to generate a new link)\n", flush=True)
            else:
                _start_ngrok()

    def _key_loop():
        if os.name == "nt":
            import msvcrt
            while not state["stopped"]:
                if msvcrt.kbhit():
                    ch = msvcrt.getwch()
                    if ch in ("s", "S"):
                        _toggle()
                time.sleep(0.1)
        else:
            while not state["stopped"]:
                try:
                    line = sys.stdin.readline()
                    if not line:
                        break
                    if line.strip().lower() == "s":
                        _toggle()
                except Exception:
                    break

    threading.Thread(target=_key_loop, daemon=True).start()
    return state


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
    if not args.no_share:
        env["ORDERBOOK_TUNNEL_SHARE"] = "1"

    server = subprocess.Popen(["node", "--no-warnings", "server.mjs"], cwd=str(ROOT), env=env)
    cf     = None if args.no_share else start_share_listener(args.port)

    try:
        sys.exit(server.wait())
    except KeyboardInterrupt:
        print("\n  Stopping...", flush=True)
        if isinstance(cf, dict):
            cf["stopped"] = True
            cf_proc = cf.get("proc")
        else:
            cf_proc = cf
        for p in (cf_proc, server):
            if p:
                p.terminate()
        for p in (cf_proc, server):
            if p:
                try:    p.wait(timeout=5)
                except: p.kill()
        sys.exit(0)


if __name__ == "__main__":
    main()
