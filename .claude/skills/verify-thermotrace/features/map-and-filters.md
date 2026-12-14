# Map and thermal filters

The national map of classified heat sources (red persistent industrial, orange possible industrial fire, purple unmapped persistent; crop and forest fires as a density grid below zoom 8), the seven stat cards above it, and the Thermal panel: class toggles, time window, minimum fire power, alerts only.

## Sub-features

- Class toggles (`[role=group][aria-label='Thermal classes'] input[type=checkbox]`)
- Time window select `#thermal-window` (0 = last 24 h, 1 = 3 days, 2 = all)
- Minimum power slider `#thermal-minfrp`
- Alerts only `#thermal-alerts`
- Layers: facilities `#toggle-facilities`, states `#toggle-states`, districts `#toggle-districts`

## How to get to it (user POV)

Open the site. The map and cards appear; the Thermal sources panel is open at the top left on desktop, folded on phones.

## Driving it with drive.py

`steps/map-and-filters.json`: reads the cards, switches to the last 24 h and a 20 MW minimum. Proof: the cards and the panel's source count change, screenshot shows fewer dots.

```bash
python .claude/skills/verify-thermotrace/scripts/drive.py run --url http://127.0.0.1:4310/ --steps .claude/skills/verify-thermotrace/features/steps/map-and-filters.json --out .verify/evidence/map-and-filters-$(date +%Y%m%d-%H%M%S)
```

## Gotchas

- Dots are canvas shapes: count them through the panel's numbers, not the DOM.
- Changing filters refetches; wait about 2 s before reading counts.
- Below zoom 8 most non-industrial sources render as grid squares, not dots.
