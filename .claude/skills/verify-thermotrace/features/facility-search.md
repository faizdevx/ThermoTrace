# Facility search

Search box in the top bar for 12,762 plants, mines, refineries and flares. Picking one flies the map there, shows the facility layer and, when the facility has live heat, opens that source's panel (the keyboard path to sources).

## Sub-features

- Input `#facility-search` (combobox), suggestions `#facility-hits [role=option]`
- Keys: ArrowDown/ArrowUp move, Enter picks, Escape closes; `/` focuses the box from anywhere

## How to get to it (user POV)

Click the search box (or press `/`), type at least two letters.

## Driving it with drive.py

`steps/facility-search.json`: types `refinery`, presses Enter. Proof: suggestions listed, the box keeps a visible focus ring, and a source panel opens when the picked refinery has live heat.

```bash
python .claude/skills/verify-thermotrace/scripts/drive.py run --url http://127.0.0.1:4310/ --steps .claude/skills/verify-thermotrace/features/steps/facility-search.json --out .verify/evidence/facility-search-$(date +%Y%m%d-%H%M%S)
```

## Gotchas

- Typing uses the native value setter plus an input event (what React listens to); plain assignment is ignored.
- Many facilities have no live heat: then no panel opens, which is correct, so the step reports `openedSource: null` without failing.
