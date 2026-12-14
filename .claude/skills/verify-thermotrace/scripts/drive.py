"""Drive ThermoTrace in a headless Edge/Chrome over the DevTools protocol and keep the evidence.

    python drive.py doctor --url URL
    python drive.py run --url URL --steps STEPS.json --out EVIDENCE_DIR [--width 1500 --height 900]

STEPS.json is a list of {"name": "...", "js": "<async JS body, may await, returns JSON>", "shot": true|false}. Each step's
return value, every console error and every uncaught exception are written to EVIDENCE_DIR/result.json; "shot" steps
also save EVIDENCE_DIR/<nn>-<name>.png. Exit code 0 only when every step returned without throwing and no uncaught
exception happened. The browser runs on its own port with a throwaway profile; only that process is stopped.
Needs: pip install websockets (16.x).
"""
from __future__ import annotations

import argparse
import base64
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

from websockets.sync.client import connect

BROWSERS = [r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
            r"C:\Program Files\Google\Chrome\Application\chrome.exe",
            "/usr/bin/google-chrome", "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
# the app's readiness signal: the stat cards render once the thermal snapshot has loaded
READY = "!!document.querySelector('[data-testid=thermal-cards]') && !document.body.innerText.includes('Loading industrial sites')"


class Cdp:
    def __init__(self, ws_url: str):
        self.ws = connect(ws_url, max_size=128 * 1024 * 1024)
        self.n = 0
        self.console_errors: list[str] = []
        self.exceptions: list[str] = []

    def _event(self, msg: dict) -> None:
        m, p = msg.get("method"), msg.get("params", {})
        if m == "Runtime.consoleAPICalled" and p.get("type") in ("error", "assert"):
            self.console_errors.append(" ".join(str(a.get("value", a.get("description", ""))) for a in p.get("args", [])))
        elif m == "Runtime.exceptionThrown":
            d = p.get("exceptionDetails", {})
            self.exceptions.append(d.get("exception", {}).get("description") or d.get("text", ""))
        elif m == "Log.entryAdded" and p.get("entry", {}).get("level") == "error":
            self.console_errors.append(f"{p['entry'].get('text', '')} {p['entry'].get('url', '')}".strip())

    def call(self, method: str, **params):
        self.n += 1
        self.ws.send(json.dumps({"id": self.n, "method": method, "params": params}))
        while True:
            msg = json.loads(self.ws.recv())
            if msg.get("id") == self.n:
                if "error" in msg:
                    raise RuntimeError(msg["error"])
                return msg["result"]
            self._event(msg)

    def js(self, body: str, timeout_s: float = 120):
        expr = f"(async () => {{ {body} }})()"
        r = self.call("Runtime.evaluate", expression=expr, returnByValue=True, awaitPromise=True, timeout=int(timeout_s * 1000))
        if "exceptionDetails" in r:
            d = r["exceptionDetails"]
            raise RuntimeError(d.get("exception", {}).get("description") or d.get("text"))
        return r["result"].get("value")

    def wait(self, cond: str, timeout_s: float = 90) -> None:
        end = time.time() + timeout_s
        while time.time() < end:
            if self.js(f"return {cond};"):
                return
            time.sleep(0.5)
        raise TimeoutError(f"not ready after {timeout_s}s: {cond}")

    def shot(self, path: Path) -> None:
        path.write_bytes(base64.b64decode(self.call("Page.captureScreenshot", format="png")["data"]))


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def launch_browser(width: int, height: int):
    exe = next((b for b in BROWSERS if Path(b).exists()), None)
    if not exe:
        raise SystemExit("no Edge/Chrome found; edit BROWSERS in drive.py")
    port, profile = free_port(), tempfile.mkdtemp(prefix="tt-verify-")
    proc = subprocess.Popen([exe, "--headless=new", f"--remote-debugging-port={port}", f"--user-data-dir={profile}",
                             f"--window-size={width},{height}", "--disable-extensions", "--disable-sync", "--no-first-run",
                             "--enable-unsafe-swiftshader", *(["--no-sandbox"] if os.getenv("CI") else []), "about:blank"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(60):
        try:
            tabs = json.load(urllib.request.urlopen(f"http://127.0.0.1:{port}/json", timeout=2))
            page = next(t for t in tabs if t.get("type") == "page" and t.get("url", "").startswith("about:blank"))
            return proc, profile, page["webSocketDebuggerUrl"]
        except Exception:  # noqa: BLE001 - the browser is still starting
            time.sleep(0.5)
    proc.kill()
    raise SystemExit("browser did not expose its DevTools endpoint")


def stop_browser(proc, profile: str) -> None:
    proc.kill()                                     # only the process this script started
    try:
        proc.wait(timeout=10)
    except subprocess.TimeoutExpired:
        pass
    shutil.rmtree(profile, ignore_errors=True)


def doctor(url: str) -> int:
    """Read-only: is this instance worth driving?"""
    base = url.rstrip("/") + "/"
    checks = []

    def get(path: str):
        with urllib.request.urlopen(base + path, timeout=30) as r:
            return r.status, r.read()

    try:
        st, body = get("")
        checks.append(("page", st == 200 and b'<div id="root">' in body, f"HTTP {st}"))
        st, body = get("data/thermal/status.json")
        s = json.loads(body)
        age = s.get("freshness", {}).get("last_refresh_age_seconds")
        checks.append(("thermal snapshot", st == 200 and s.get("available") is True, f"{s.get('summary', {}).get('sources')} sources, refreshed {age and round(age / 60)} min before publishing"))
        st, body = get("data/alerts.json")
        checks.append(("alerts", st == 200, f"{len(json.loads(body).get('alerts', []))} alerts"))
    except Exception as e:  # noqa: BLE001 - report, do not crash
        checks.append(("reachable", False, str(e)))
    for name, ok, info in checks:
        print(f"{'ok  ' if ok else 'FAIL'} {name}: {info}")
    return 0 if all(ok for _, ok, _ in checks) else 1


def run(url: str, steps_file: Path, out: Path, width: int, height: int) -> int:
    steps = json.loads(steps_file.read_text(encoding="utf-8"))
    out.mkdir(parents=True, exist_ok=True)
    proc, profile, ws = launch_browser(width, height)
    results, ok = [], True
    try:
        cdp = Cdp(ws)
        for d in ("Runtime", "Log", "Page"):
            cdp.call(f"{d}.enable")
        # skip the first-visit guide so it does not cover the app
        cdp.call("Page.addScriptToEvaluateOnNewDocument", source="try{localStorage.setItem('thermotrace.guide.seen','1')}catch(e){}")
        cdp.call("Page.navigate", url=url)
        cdp.wait(READY)
        for i, step in enumerate(steps, 1):
            entry = {"step": i, "name": step["name"]}
            try:
                entry["result"] = cdp.js(step["js"], step.get("timeout_s", 120))
                entry["ok"] = True
            except Exception as e:  # noqa: BLE001 - recorded as the step's failure
                entry["ok"], entry["error"], ok = False, str(e), False
            if step.get("shot"):
                p = out / f"{i:02d}-{step['name']}.png"
                cdp.shot(p)
                entry["screenshot"] = p.name
            results.append(entry)
            print(f"{'ok  ' if entry['ok'] else 'FAIL'} {i:02d} {step['name']}: {json.dumps(entry.get('result', entry.get('error')))[:300]}")
            if not entry["ok"]:
                break
        report = {"url": url, "steps": results, "console_errors": cdp.console_errors, "exceptions": cdp.exceptions,
                  "at": time.strftime("%Y-%m-%dT%H:%M:%S%z")}
        if cdp.exceptions:
            ok = False
        (out / "result.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
        print(f"evidence: {out}  ({len(cdp.console_errors)} console errors, {len(cdp.exceptions)} uncaught exceptions)")
    finally:
        stop_browser(proc, profile)
    return 0 if ok else 1


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("command", choices=["doctor", "run"])
    ap.add_argument("--url", required=True)
    ap.add_argument("--steps", type=Path)
    ap.add_argument("--out", type=Path)
    ap.add_argument("--width", type=int, default=1500)
    ap.add_argument("--height", type=int, default=900)
    a = ap.parse_args()
    if a.command == "doctor":
        return doctor(a.url)
    if not a.steps or not a.out:
        ap.error("run needs --steps and --out")
    return run(a.url, a.steps, a.out, a.width, a.height)


if __name__ == "__main__":
    sys.exit(main())
