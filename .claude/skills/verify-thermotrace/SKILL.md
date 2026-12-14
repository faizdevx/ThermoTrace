---
name: verify-thermotrace
description: Prove ThermoTrace's public web app works the way a user drives it - map, thermal filters, alert inbox, source panel with news search, facility search, dashboard, 3D globe - by building this checkout's static site, serving it with the live data and driving it in a headless Edge/Chrome with screenshots and a JSON report. Use after changing industrial-gis/frontend, deploy/pages or news-worker, or to check the live site at https://faizdevx.github.io/ThermoTrace/.
---

# Verify ThermoTrace

ThermoTrace's main surface is a web app (React + Leaflet + MapLibre, `industrial-gis/frontend`). Its public form is a
static site: the app built with `VITE_STATIC_DATA=1` reading JSON files that `.github/workflows/pages.yml` publishes to
GitHub Pages every 15 minutes. This skill builds that static site **from the current checkout**, serves it on
`127.0.0.1` with a copy of the live site's latest data and drives it like a user. Other surfaces, not covered here:
the full stack with PostGIS and the API (`docker compose up -d`, README "Quick start"), and the news Worker
(`news-worker/`, `curl "https://thermotrace-news.faisalariflko.workers.dev/search?lat=21.17&lon=72.83&from=YYYY-MM-DD&to=YYYY-MM-DD"`).

Needs: Node 22 (`npm`), Python 3.12+ with `pip install websockets` (16.x), Edge or Chrome, internet (live data, map tiles,
NASA imagery, news). All commands run from the repository root.

## Launch

```bash
python .claude/skills/verify-thermotrace/scripts/serve_local.py --port 4310
```

Run it in the background (it serves in the foreground). It runs `npm ci` if needed, builds the static site into
`.verify/site/`, mirrors the live data into `.verify/site/data/` (about 30 MB, 1-2 minutes) and prints
**`READY http://127.0.0.1:4310/`** once the page and `data/thermal/status.json` answer. Only after that line is the
instance usable. The app itself is ready when the stat cards render; `drive.py` waits for that before the first step.

Two instances can run side by side on different `--port` and `--dir` values. Each `drive.py run` starts its own browser
on a free port with a throwaway profile, so runs never share a browser.

## Doctor

```bash
python .claude/skills/verify-thermotrace/scripts/drive.py doctor --url http://127.0.0.1:4310/
```

Read-only. Checks the page, the thermal snapshot and the alerts file. All `ok` lines mean the instance is worth driving.
Point `--url` at `https://faizdevx.github.io/ThermoTrace/` to check the live site instead (the live site always runs
the last published build, not this checkout).

## Drive

```bash
python .claude/skills/verify-thermotrace/scripts/drive.py run --url http://127.0.0.1:4310/ \
  --steps .claude/skills/verify-thermotrace/features/steps/alert-inbox.json \
  --out .verify/evidence/alert-inbox-$(date +%Y%m%d-%H%M%S)
```

A steps file is a JSON list of `{"name", "js", "shot", "timeout_s"}`. `js` is the body of an async function run in the
page: it may `await`, returns a JSON value and **throws** when the expected state is missing (that step fails, the run
stops, exit code 1). Use the stable handles the feature files list (`data-testid`, `id`, `aria-label`, role and visible
button text), never coordinates. Map dots are canvas shapes with no DOM handle: reach sources through the alert inbox or
the facility search, as a keyboard user does. `--width 320 --height 700` checks the phone layout.

## Evidence

Each run writes to its `--out` folder: `result.json` (every step's return value or error, every console error, every
uncaught exception, the URL and time) and `NN-<step>.png` for steps with `"shot": true`. A proof is the user path
(clicks and typing through the UI, never internal setters or `window.__*` hooks), the resulting state captured as a
step return value and a screenshot, and zero uncaught exceptions. A run with an uncaught exception fails even if every
step passed. Evidence lives in `.verify/evidence/` (git-ignored) and survives cleanup.

Data side effects: the static site writes nothing. Anything a step triggers outside the page (a news search hitting
the Worker, map tiles) is read-only.

## Cleanup

Stop the server you started: Ctrl+C in its terminal, or kill the PID in `.verify/site/server.pid` (that file is the
server's own PID; never kill by process name). On Windows from Git Bash: `taskkill //PID $(cat .verify/site/server.pid) //F`; elsewhere
`kill $(cat .verify/site/server.pid)`. Then remove the build, keeping the evidence:

```bash
python -c "import shutil; shutil.rmtree('.verify/site', ignore_errors=True)"
```

`drive.py` stops its own browser and deletes its profile on exit, also after a failed step.

## Helpers

- `scripts/serve_local.py`: build, mirror data, serve. `--data <url>` mirrors another deployment's data.
- `scripts/drive.py doctor | run`: the harness. `python drive.py --help` lists the options.
- `features/`: one file per user-facing feature with how to reach it, how to drive it and what proves it; `features/steps/` holds a ready steps file per feature.
