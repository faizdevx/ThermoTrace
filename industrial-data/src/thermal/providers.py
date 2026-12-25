"""Where detections come from. Each provider returns detections in the schema of ``firms.parse_csv``
(latitude, longitude, frp, acq_datetime, daynight, confidence, instrument, detection_id, ...).

``THERMAL_PROVIDERS`` (comma-separated, default ``firms``) picks the providers for a cycle. A new sensor
(FireSat from 2027, TRISHNA from 2028) is one function registered here; clustering, classification,
baseline and alerts read the shared schema and need no change.
"""
from __future__ import annotations

import logging
import os
from collections.abc import Callable

import pandas as pd

from . import firms

logger = logging.getLogger(__name__)

Provider = Callable[[], pd.DataFrame]

PROVIDERS: dict[str, Provider] = {
    "firms": lambda: firms.fetch(firms.FirmsConfig.from_env()),
}


def configured() -> list[str]:
    names = [n.strip() for n in os.getenv("THERMAL_PROVIDERS", "firms").split(",") if n.strip()]
    unknown = [n for n in names if n not in PROVIDERS]
    if unknown:
        raise ValueError(f"unknown THERMAL_PROVIDERS {unknown}; known: {sorted(PROVIDERS)}")
    return names


def fetch() -> pd.DataFrame:
    """All configured providers, merged. A failing provider is reported in ``attrs['errors']``; all failing raises."""
    frames, errors, published = [], [], []
    for name in configured():
        try:
            df = PROVIDERS[name]()
        except firms.FirmsUnavailable as exc:
            errors.append(f"{name}: {exc}")
            logger.warning("provider %s failed: %s", name, exc)
            continue
        frames.append(df)
        errors += df.attrs.get("errors", [])
        if df.attrs.get("published_at"):
            published.append(df.attrs["published_at"])
    if not frames:
        raise firms.FirmsUnavailable("; ".join(errors) or "no thermal provider configured")
    out = frames[0] if len(frames) == 1 else pd.concat([f for f in frames if len(f)] or frames[:1], ignore_index=True)
    out = out.drop_duplicates("detection_id").reset_index(drop=True)
    out.attrs["errors"] = errors
    out.attrs["published_at"] = max(published) if published else None
    return out
