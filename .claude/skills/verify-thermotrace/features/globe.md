# 3D globe

Interactive Earth (MapLibre): sources as columns whose height grows with fire power, Blue Marble by default, daily satellite, night lights, streets, terrain, borders, facilities, fly-to presets.

## Sub-features

- Tab `[data-testid=tab-globe]`
- Canvas `canvas.maplibregl-canvas`, legend `[data-testid=globe-legend]`
- Control checkboxes `[data-testid=g-columns]`, `g-glow`, `g-industrial`, `g-fires`, `g-facilities`, `g-states`, `g-globe`, `g-terrain`, `g-spin`

## How to get to it (user POV)

Click 3D Globe in the top bar.

## Driving it with drive.py

`steps/globe.json`: opens the tab and waits for the legend. Proof: a non-empty canvas in the screenshot and the legend's source count.

```bash
python .claude/skills/verify-thermotrace/scripts/drive.py run --url http://127.0.0.1:4310/ --steps .claude/skills/verify-thermotrace/features/steps/globe.json --out .verify/evidence/globe-$(date +%Y%m%d-%H%M%S)
```

## Gotchas

- Needs WebGL: headless Edge/Chrome run with SwiftShader, which is slow; the points are drawn well after the legend appears, so the step waits 15 s before its screenshot.
- Terrain on the zoomed-out globe can render black; it is off by default for that reason.
- The built-in desktop browser pane may render the globe black where real Chrome does not.
