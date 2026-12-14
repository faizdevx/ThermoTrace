# Dashboard

One-screen summary: alerts today (opens the inbox), source totals, industrial share, newest detection with the time the data was last checked, class mix over time, top states, the model card.

## Sub-features

- Tab `[data-testid=tab-dashboard]`
- Root `[data-testid=dashboard]`, alerts number `[data-testid=alerts-today]`
- The Alerts today card is a button that opens the inbox

## How to get to it (user POV)

Click Dashboard in the top bar.

## Driving it with drive.py

`steps/dashboard.json`: opens the tab. Proof: the cards render with numbers and the screenshot shows the charts.

```bash
python .claude/skills/verify-thermotrace/scripts/drive.py run --url http://127.0.0.1:4310/ --steps .claude/skills/verify-thermotrace/features/steps/dashboard.json --out .verify/evidence/dashboard-$(date +%Y%m%d-%H%M%S)
```

## Gotchas

- The class-mix chart needs at least two publishes in the state to show a trend.
