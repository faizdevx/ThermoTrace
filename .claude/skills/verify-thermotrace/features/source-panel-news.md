# Source panel and news search

Everything about one heat source: class and confidence with reasons, class scores, detections over time, the trained model's second opinion, comparison with the site's 365-day history, nearest facility, land cover, and What's happening here? (news for that place and dates, widening from facility to town, district and nearby towns).

## Sub-features

- Panel `[aria-label='Thermal source details']`
- News `[data-testid=news-panel]`: its first button searches, `Search wider` continues the ladder
- Imagery row: on the static site a note that Sentinel-2/Landsat checks run in the full app

## How to get to it (user POV)

Open an alert and click Show on map, or pick a facility with live heat in the search box. Clicking a dot on the map also opens it (pointer only).

## Driving it with drive.py

`steps/source-panel-news.json`: opens a source through the inbox and runs the news search. Proof: the panel lists headlines with where they matched, or says no news within 40 km, and names the places it searched.

```bash
python .claude/skills/verify-thermotrace/scripts/drive.py run --url http://127.0.0.1:4310/ --steps .claude/skills/verify-thermotrace/features/steps/source-panel-news.json --out .verify/evidence/source-panel-news-$(date +%Y%m%d-%H%M%S)
```

## Gotchas

- The news search calls the live Worker (`VITE_NEWS_URL`); a timeout there is a Worker or Bing issue, not the page.
- Open alerts often answer at once from the pre-searched `data/news/<source_id>.json`.
