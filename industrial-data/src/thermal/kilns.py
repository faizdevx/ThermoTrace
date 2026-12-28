"""Brick kilns from the open IGP kiln inventory (``reference/brick_kilns_igp.csv.gz``, CC BY 4.0, APAD Asset Data).

India has over 100,000 brick kilns and almost none are in OpenStreetMap, so their heat used to show up as
"persistent source, no mapped facility". A source with no mapped facility that lies within a few hundred
metres of an inventoried kiln is matched to that kiln instead.
"""
from __future__ import annotations

import logging
import os
from functools import lru_cache
from pathlib import Path

import pandas as pd

from .sites import KINDS, SiteIndex

logger = logging.getLogger(__name__)
DEFAULT = Path(__file__).resolve().parents[2] / "reference" / "brick_kilns_igp.csv.gz"
KILN_RADIUS_M = 100.0          # kiln footprint; SiteIndex adds the 500 m VIIRS buffer
MIN_DAYS = 2
TYPES = {"FCBK": "fixed-chimney kiln", "ZZ": "zigzag kiln"}


@lru_cache(maxsize=1)
def load_index(path: str | None = None) -> SiteIndex | None:
    p = Path(path or os.getenv("THERMAL_KILNS_CSV", str(DEFAULT)))
    if not p.exists():
        logger.warning("brick kiln inventory not found at %s; kilns are not matched", p)
        return None
    k = pd.read_csv(p)
    sites = pd.DataFrame({"ref": "kiln:" + k["id"].astype(str),
                          "name": "Brick kiln (" + k["type"].map(TYPES).fillna("kiln") + ")",
                          "kind": "brick_kiln", "lat": k["lat"], "lon": k["lon"], "radius_m": KILN_RADIUS_M})
    logger.info("brick kiln inventory: %d kilns", len(sites))
    return SiteIndex(sites)


def attach(src: pd.DataFrame, index: SiteIndex | None) -> pd.DataFrame:
    """Fill the site columns of sources that matched no facility but sit on an inventoried kiln."""
    if index is None or src.empty:
        return src
    free = ~src["site_within"].fillna(False).astype(bool)
    if "n_days" in src:          # a kiln fires for months; one-off heat next to one is still a crop fire
        free &= src["n_days"].fillna(0) >= MIN_DAYS
    if not free.any():
        return src
    rows = src.index[free]
    matches = index.match(src.loc[rows, "lat"].to_numpy(), src.loc[rows, "lon"].to_numpy())
    hit = [(i, m) for i, m in zip(rows, matches) if m.within]
    if not hit:
        return src
    out = src.copy()
    for i, m in hit:
        out.loc[i, ["site_ref", "site_name", "site_kind"]] = [m.site_ref, m.site_name, m.kind]
        out.loc[i, ["site_distance_m", "site_continuous"]] = [m.distance_m, KINDS["brick_kiln"].continuous]
        out.loc[i, "site_within"] = True
    logger.info("brick kilns: %d sources matched to an inventoried kiln", len(hit))
    return out
