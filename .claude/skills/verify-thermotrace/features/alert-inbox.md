# Alert inbox

Abnormal heat at industrial sites: open alerts from the last 7 days, newest one per facility, with severity, site, power and the reason (P(fire) or sd above the site's own baseline).

## Sub-features

- Open the inbox: `[data-testid=open-inbox]` in the top bar
- Open one alert: row buttons `[aria-label='Alert inbox'] button[aria-expanded]` (their text runs together, so do not match on words)
- Alert detail `[data-testid=alert-detail]`: summary and timeline
- `Show on map` button: closes the inbox and opens the source panel

## How to get to it (user POV)

Click the red Alerts (N open) button in the top bar.

## Driving it with drive.py

`steps/alert-inbox.json`: opens the inbox, the first open alert and Show on map. Proof: the source panel opens with the model's second opinion and the news section.

```bash
python .claude/skills/verify-thermotrace/scripts/drive.py run --url http://127.0.0.1:4310/ --steps .claude/skills/verify-thermotrace/features/steps/alert-inbox.json --out .verify/evidence/alert-inbox-$(date +%Y%m%d-%H%M%S)
```

## Gotchas

- Static site: decisions, delivery and PDF reports are absent by design; the inbox says so.
- Show on map waits for the full source record (sources_detail.json, about 3 MB): allow up to 60 s on a slow link.
