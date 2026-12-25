"""Is each state hotter or quieter than usual for this time of year?

Observed: distinct (1 km cell, day) pairs with a detection in the last ``days`` days, per state.
Expected: for every baseline cell, the share of days it was active in the same calendar month of the
365-day baseline, summed per state and multiplied by ``days``. So 1.0 means "as active as the same month
last year", 2.0 twice as many hot cell-days. New cells (never hot in the baseline) count as observed with
no expectation, which is the point: new heat raises the ratio.

Mapping ~650k baseline cells to states takes a few seconds, so the per-state monthly expectation is cached
next to the snapshot and rebuilt only when the baseline window changes.
"""
from __future__ import annotations

import json
import logging
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd

from .baseline import CELL_M, cell_keys

logger = logging.getLogger(__name__)
CACHE = "state_expected.json"
MIN_EXPECTED = 5.0          # cell-days; below this a ratio is noise and is not reported


def cell_centres(keys: pd.Series) -> tuple[np.ndarray, np.ndarray]:
    from pyproj import Transformer
    xy = keys.str.split("_", expand=True).astype(int).to_numpy()
    lon, lat = Transformer.from_crs(6933, 4326, always_xy=True).transform((xy[:, 0] + 0.5) * CELL_M, (xy[:, 1] + 0.5) * CELL_M)
    return np.asarray(lat), np.asarray(lon)


def expected_by_state(baseline: pd.DataFrame, states: gpd.GeoDataFrame) -> dict[str, list[float]]:
    """{state: [12 monthly sums of active-day share over its cells]} from the baseline's cell rows."""
    cells = baseline[baseline.scope == "cell"]
    if cells.empty:
        return {}
    lat, lon = cell_centres(cells.key)
    pts = gpd.GeoDataFrame(geometry=gpd.points_from_xy(lon, lat), crs=4326)
    shapes = states[["shapeName", "geometry"]].to_crs(4326)
    shapes["geometry"] = shapes.geometry.simplify(0.01)
    joined = gpd.sjoin(pts, shapes, how="left", predicate="within")
    joined = joined[~joined.index.duplicated()]
    prof = np.array([json.loads(p) if isinstance(p, str) else list(p) for p in cells.monthly_profile], dtype=float)
    frame = pd.DataFrame(np.nan_to_num(prof), columns=range(12))
    frame["state"] = joined["shapeName"].to_numpy()
    sums = frame.dropna(subset=["state"]).groupby("state").sum()
    return {st: [round(float(v), 3) for v in row] for st, row in sums.iterrows()}


def load_expected(baseline, states_loader, cache_dir: Path) -> dict[str, list[float]]:
    """Cached per baseline window; ``states_loader`` returns the ADM1 frame (called only on a cache miss)."""
    window = str(baseline.window_end)
    path = cache_dir / CACHE
    if path.exists():
        cached = json.loads(path.read_text(encoding="utf-8"))
        if cached.get("window_end") == window:
            return cached["states"]
    states = expected_by_state(baseline.frame, states_loader())
    path.write_text(json.dumps({"window_end": window, "states": states}), encoding="utf-8")
    logger.info("state expectation rebuilt for baseline ending %s (%d states)", window, len(states))
    return states


def state_change(det: pd.DataFrame, det_state: pd.Series, expected: dict[str, list[float]], days: int = 7) -> dict:
    """Compare the last ``days`` days of detections (``det_state`` aligned with ``det``) with ``expected``."""
    if det.empty or not expected:
        return {"days": days, "states": []}
    end = det.acq_datetime.max()
    recent = det.acq_datetime > end - pd.Timedelta(days=days)
    d = pd.DataFrame({"state": det_state[recent].to_numpy(),
                      "cell": cell_keys(det.latitude[recent], det.longitude[recent]),
                      "day": det.acq_datetime[recent].dt.date.to_numpy()}).dropna(subset=["state"])
    observed = d.drop_duplicates().groupby("state").size()
    month = int(end.month) - 1
    rows = []
    for st, months in expected.items():
        exp = months[month] * days
        obs = int(observed.get(st, 0))
        if exp < MIN_EXPECTED and obs < MIN_EXPECTED:
            continue
        rows.append({"state": st, "observed": obs, "expected": round(exp, 1),
                     "ratio": round(obs / exp, 2) if exp >= MIN_EXPECTED else None})
    rows.sort(key=lambda r: -(r["ratio"] if r["ratio"] is not None else 99))
    return {"days": days, "month": month + 1, "as_of": str(end), "states": rows,
            "note": "hot 1 km cell-days in the last 7 days against the same calendar month of the 365-day baseline"}
