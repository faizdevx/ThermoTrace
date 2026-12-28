"""Wind and smoke at alerting sources, from Open-Meteo (free, no key).

* Wind: current 10 m wind from Open-Meteo's weather models. Smoke drifts *with* the wind, so the drift
  direction is the wind's "from" direction + 180 degrees.
* Smoke: current PM2.5, PM10 and carbon monoxide from Open-Meteo's air-quality API, which serves the
  Copernicus CAMS model on a roughly 40 km grid. It is a model, not a monitor at the gate: it shows the air
  around a fire, and a single plant fire rarely moves a 40 km cell.

One batched request per API for all points, cached for ``TTL`` seconds. ``THERMAL_CONDITIONS=false`` turns it off.
"""
from __future__ import annotations

import logging
import os
import time
from datetime import UTC, datetime
from typing import Any

import requests

logger = logging.getLogger(__name__)

WEATHER_URL = "https://api.open-meteo.com/v1/forecast"
AIR_URL = "https://air-quality-api.open-meteo.com/v1/air-quality"
TTL = 1800
MAX_POINTS = 80
PLUME_KM = 10.0
_cache: dict[str, Any] = {"key": None, "at": 0.0, "value": None}

COMPASS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"]
# India's National Air Quality Index breakpoints for 24 h PM2.5 (ug/m3), used here on the hourly model value
PM25_BANDS = [(30, "good"), (60, "satisfactory"), (90, "moderate"), (120, "poor"), (250, "very poor"), (float("inf"), "severe")]


def compass(deg: float) -> str:
    return COMPASS[int(((deg % 360) + 22.5) // 45) % 8]


def pm25_band(v: float | None) -> str | None:
    if v is None:
        return None
    return next(name for top, name in PM25_BANDS if v <= top)


def drift_text(speed_kmh: float | None, from_deg: float | None) -> str | None:
    if speed_kmh is None or from_deg is None:
        return None
    if speed_kmh < 2:
        return "almost calm: smoke stays close to the source"
    to = (from_deg + 180) % 360
    hours = PLUME_KM / speed_kmh
    reach = f"about {PLUME_KM:.0f} km in {hours * 60:.0f} min" if hours < 1 else f"about {PLUME_KM:.0f} km in {hours:.1f} h"
    return f"smoke drifts to the {compass(to)} at {speed_kmh:.0f} km/h ({reach})"


def _points(features: list[dict], alerts: list[dict]) -> list[dict]:
    """Alerting sources first, then other fire candidates; one entry per source id."""
    seen: dict[str, dict] = {}
    for a in alerts:
        if a.get("status", "open") == "open" and a.get("lat") is not None and a.get("source_id"):
            seen.setdefault(a["source_id"], {"source_id": a["source_id"], "lat": a["lat"], "lon": a["lon"]})
    for f in features:
        p = f["properties"]
        if p.get("alert_level") or p.get("thermal_class") in ("industrial_fire_candidate", "mining_coal_fire"):
            lon, lat = f["geometry"]["coordinates"]
            seen.setdefault(p["source_id"], {"source_id": p["source_id"], "lat": lat, "lon": lon})
    return list(seen.values())[:MAX_POINTS]


def _batch(url: str, pts: list[dict], current: str, extra: dict | None = None) -> list[dict]:
    params = {"latitude": ",".join(f"{p['lat']:.3f}" for p in pts), "longitude": ",".join(f"{p['lon']:.3f}" for p in pts),
              "current": current, "timezone": "UTC", **(extra or {})}
    r = requests.get(url, params=params, timeout=30)
    r.raise_for_status()
    data = r.json()
    rows = data if isinstance(data, list) else [data]      # one location comes back as an object, several as a list
    return [row.get("current") or {} for row in rows]


def conditions(features: list[dict], alerts: list[dict]) -> dict[str, Any]:
    if os.getenv("THERMAL_CONDITIONS", "true").lower() not in ("1", "true", "yes"):
        return {"available": False, "note": "wind and smoke are turned off (THERMAL_CONDITIONS=false)", "sources": {}}
    pts = _points(features, alerts)
    if not pts:
        return {"available": True, "as_of": datetime.now(UTC).isoformat(), "sources": {}, "note": "no alerting sources"}
    key = tuple((p["source_id"], round(p["lat"], 2), round(p["lon"], 2)) for p in pts)
    if _cache["key"] == key and time.time() - _cache["at"] < TTL:
        return _cache["value"]
    try:
        wind = _batch(WEATHER_URL, pts, "wind_speed_10m,wind_direction_10m,wind_gusts_10m", {"wind_speed_unit": "kmh"})
    except Exception as exc:
        logger.warning("wind lookup failed: %s", exc)
        return {"available": False, "note": f"wind service unavailable: {exc}", "sources": {}}
    try:
        air = _batch(AIR_URL, pts, "pm2_5,pm10,carbon_monoxide")
    except Exception as exc:
        logger.warning("air-quality lookup failed: %s", exc)
        air = [{} for _ in pts]
    out: dict[str, dict] = {}
    for p, w, a in zip(pts, wind, air):
        speed, frm = w.get("wind_speed_10m"), w.get("wind_direction_10m")
        out[p["source_id"]] = {
            "wind_kmh": speed, "wind_gust_kmh": w.get("wind_gusts_10m"), "wind_from_deg": frm,
            "drift_to_deg": None if frm is None else (frm + 180) % 360, "drift": drift_text(speed, frm),
            "pm2_5": a.get("pm2_5"), "pm10": a.get("pm10"), "co": a.get("carbon_monoxide"), "pm2_5_band": pm25_band(a.get("pm2_5")),
            "time": w.get("time"),
        }
    value = {"available": True, "as_of": datetime.now(UTC).isoformat(), "plume_km": PLUME_KM, "sources": out,
             "source": "Open-Meteo: wind from weather models; PM2.5, PM10 and CO from the Copernicus CAMS model (about 40 km grid)",
             "note": "the air-quality values are modelled for the surrounding area, not measured at the plant"}
    _cache.update(key=key, at=time.time(), value=value)
    return value
