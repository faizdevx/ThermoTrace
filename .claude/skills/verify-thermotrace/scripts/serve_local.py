"""Build the public (static) ThermoTrace site from this checkout and serve it on 127.0.0.1 with a copy of the live data.

    python serve_local.py [--port 4310] [--data https://faizdevx.github.io/ThermoTrace/data] [--dir .verify/site]

Steps: npm ci when node_modules is missing, a static build (VITE_STATIC_DATA=1, base "/"), a mirror of the published data
files into <dir>/data, then a static file server in the foreground. Prints "READY http://127.0.0.1:<port>/" when the page
and its data answer. Ctrl+C (or killing this process's PID, written to <dir>/server.pid) stops it.
The data is the live site's latest publish: it exercises this checkout's code against real data without the pipeline.
"""
from __future__ import annotations

import argparse
import functools
import http.server
import json
import os
import shutil
import subprocess
import sys
import threading
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]            # repository root (.claude/skills/verify-thermotrace/scripts/..)
FRONTEND = ROOT / "industrial-gis" / "frontend"
NEWS_URL = "https://thermotrace-news.faisalariflko.workers.dev"
# what deploy/pages/crawl.py publishes and the app reads (industrial-gis/frontend/src/services/staticApi.ts)
FILES = ["health.json", "sync_status.json", "auth_me.json", "thermal/classes.json", "thermal/status.json", "thermal/sources.json",
         "thermal/sources_detail.json", "thermal/stats.json", "thermal/stats_h24.json", "thermal/stats_h72.json", "facilities.json",
         "boundaries_states.json", "boundaries_india.json", "dashboard.json", "alerts.json", "statistics.json", "filter_options.json"]


def sh(cmd: list[str], cwd: Path, env: dict | None = None) -> None:
    print("$", " ".join(cmd), flush=True)
    subprocess.run(cmd, cwd=cwd, check=True, shell=os.name == "nt", env={**os.environ, **(env or {})})


def fetch(url: str, target: Path) -> bool:
    try:
        with urllib.request.urlopen(url, timeout=120) as r:
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(r.read())
            return True
    except Exception as e:  # noqa: BLE001 - optional files (news) may be absent
        print(f"  skip {url.rsplit('/data/', 1)[-1]}: {e}")
        return False


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--port", type=int, default=4310)
    ap.add_argument("--data", default="https://faizdevx.github.io/ThermoTrace/data")
    ap.add_argument("--dir", type=Path, default=ROOT / ".verify" / "site")
    a = ap.parse_args()

    if not (FRONTEND / "node_modules").exists():
        sh(["npm", "ci"], FRONTEND)
    out = a.dir.resolve()
    shutil.rmtree(out, ignore_errors=True)
    sh(["npx", "vite", "build", "--base=/", "--outDir", str(out), "--emptyOutDir"], FRONTEND,
       {"VITE_STATIC_DATA": "1", "VITE_NEWS_URL": os.getenv("VITE_NEWS_URL", NEWS_URL)})

    print(f"mirroring data from {a.data}", flush=True)
    for f in FILES:
        if not fetch(f"{a.data}/{f}", out / "data" / f) and f in ("thermal/sources.json", "alerts.json"):
            return 1
    for al in json.loads((out / "data" / "alerts.json").read_text(encoding="utf-8")).get("alerts", []):
        fetch(f"{a.data}/alerts/{al['alert_id']}.json", out / "data" / "alerts" / f"{al['alert_id']}.json")
        fetch(f"{a.data}/news/{al['source_id']}.json", out / "data" / "news" / f"{al['source_id']}.json")

    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *args):                          # evidence lives in drive.py's report
            pass

    handler = functools.partial(Quiet, directory=str(out))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", a.port), handler)
    (out / "server.pid").write_text(str(os.getpid()))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    with urllib.request.urlopen(f"http://127.0.0.1:{a.port}/data/thermal/status.json", timeout=10) as r:
        assert r.status == 200
    print(f"READY http://127.0.0.1:{a.port}/", flush=True)
    try:
        threading.Event().wait()
    except KeyboardInterrupt:
        server.shutdown()
    return 0


if __name__ == "__main__":
    sys.exit(main())
