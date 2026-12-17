# ThermoTrace feature map

One file per user-facing feature of the public web app. Each says what it is, how a user reaches it, how to drive it with `scripts/drive.py` and what observable end state proves it works. A ready steps file per feature is in `steps/`.

| Feature | File | Steps |
|---|---|---|
| Map and thermal filters | [map-and-filters.md](map-and-filters.md) | `steps/map-and-filters.json` |
| Alert inbox | [alert-inbox.md](alert-inbox.md) | `steps/alert-inbox.json` |
| Source panel and news search | [source-panel-news.md](source-panel-news.md) | `steps/source-panel-news.json` |
| Facility search | [facility-search.md](facility-search.md) | `steps/facility-search.json` |
| Dashboard | [dashboard.md](dashboard.md) | `steps/dashboard.json` |
| 3D globe | [globe.md](globe.md) | `steps/globe.json` |

`steps/smoke.json` is the publish gate: map and cards, one source panel (through the inbox, or the search box when no alert is open) and the dashboard. `.github/workflows/pages.yml` runs it against the built site before deploying.
