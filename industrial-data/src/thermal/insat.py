"""Second satellite: ISRO's INSAT-3DR / INSAT-3DS active-fire product from MOSDAC.

The geostationary imagers look at India every 15-30 minutes, so they see fires between the two VIIRS passes,
but a pixel is about 4 km across: too coarse to name a factory. INSAT is therefore used as corroboration, not
as a source of its own:

* a VIIRS source with an INSAT fire pixel within ``RADIUS_KM`` and ``WINDOW_H`` hours of its detections is
  "confirmed by INSAT";
* INSAT fire pixels with no VIIRS source nearby are listed as early leads that the next VIIRS pass can check.

Search on MOSDAC is open; downloading the KML granules needs a MOSDAC account
(``MOSDAC_USERNAME`` / ``MOSDAC_PASSWORD``). Without one the step is skipped and the site runs on FIRMS alone.
Endpoints and the token flow are those of MOSDAC's own client (mdapi.py, https://mosdac.gov.in/software/mdapi.zip).
"""
from __future__ import annotations

import logging
import os
import re
import xml.etree.ElementTree as ET
from datetime import UTC, datetime, timedelta

import numpy as np
import pandas as pd
import requests

logger = logging.getLogger(__name__)

SEARCH_URL = "https://mosdac.gov.in/apios/datasets.json"
TOKEN_URL = "https://mosdac.gov.in/download_api/gettoken"
DOWNLOAD_URL = "https://mosdac.gov.in/download_api/download"
LOGOUT_URL = "https://mosdac.gov.in/download_api/logout"
DATASETS = {"3SIMG_L2P_FIR": "INSAT-3DS", "3RIMG_L2P_FIR": "INSAT-3DR"}
INDIA_BBOX = "68.0,6.0,98.0,37.5"
RADIUS_KM = 5.0          # 4 km pixel plus geolocation error
WINDOW_H = 3.0
EARTH_KM = 6371.0
_NAME_TIME = re.compile(r"_(\d{2}[A-Z]{3}\d{4})_(\d{4})_")


def granule_time(identifier: str) -> datetime | None:
    """UTC start time from the file name (3RIMG_27DEC2026_2315_L2P_FIR_V01R00.kml -> 2026-12-27 23:15).
    The search API's own ``updated`` field is a 12-hour clock written as if it were UTC, so it is not used."""
    m = _NAME_TIME.search(identifier)
    if not m:
        return None
    return datetime.strptime(m.group(1) + m.group(2), "%d%b%Y%H%M").replace(tzinfo=UTC)


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def parse_kml(text: str | bytes, when: datetime | None, satellite: str) -> pd.DataFrame:
    """Fire pixels from one granule: a point per Placemark (a polygon gives its centroid)."""
    cols = ["lat", "lon", "acq_datetime", "satellite"]
    try:
        root = ET.fromstring(text)
    except ET.ParseError as exc:
        logger.warning("INSAT KML unreadable: %s", exc)
        return pd.DataFrame(columns=cols)
    rows = []
    for pm in root.iter():
        if _local(pm.tag) != "Placemark":
            continue
        coords = [el.text for el in pm.iter() if _local(el.tag) == "coordinates" and el.text]
        if not coords:
            continue
        pts = []
        for tok in coords[0].split():
            parts = tok.split(",")
            if len(parts) >= 2:
                try:
                    pts.append((float(parts[0]), float(parts[1])))
                except ValueError:
                    continue
        if not pts:
            continue
        lon, lat = np.mean([p[0] for p in pts]), np.mean([p[1] for p in pts])
        if -90 <= lat <= 90 and -180 <= lon <= 180:
            rows.append({"lat": float(lat), "lon": float(lon), "acq_datetime": when, "satellite": satellite})
    return pd.DataFrame(rows, columns=cols)


def search(dataset: str, start: datetime, end: datetime, session: requests.Session | None = None) -> list[dict]:
    """Granules of ``dataset`` between two UTC times (open search, no login), newest first."""
    s = session or requests.Session()
    out, index = [], 1
    while True:
        params = {"datasetId": dataset, "startTime": start.strftime("%Y-%m-%d"), "endTime": end.strftime("%Y-%m-%d"),
                  "boundingBox": INDIA_BBOX, "count": 100, "startIndex": index}
        r = s.get(SEARCH_URL, params=params, timeout=30)
        if r.status_code != 200:
            break                      # MOSDAC answers 500 "Data unavailable" for an empty range
        entries = r.json().get("entries") or []
        if not entries:
            break
        for e in entries:
            t = granule_time(e.get("identifier", ""))
            if t and start <= t <= end:
                out.append({"id": e["id"], "identifier": e["identifier"], "time": t})
        if len(entries) < 100:
            break
        index += 100
    return sorted(out, key=lambda g: g["time"], reverse=True)


def credentials() -> tuple[str, str] | None:
    user, pw = os.getenv("MOSDAC_USERNAME"), os.getenv("MOSDAC_PASSWORD")
    return (user, pw) if user and pw else None


def fetch(hours: float = 12.0, max_granules: int = 48, now: datetime | None = None) -> pd.DataFrame:
    """INSAT fire pixels over India for the last ``hours``. Empty (with ``attrs['note']``) without credentials."""
    empty = pd.DataFrame(columns=["lat", "lon", "acq_datetime", "satellite"])
    creds = credentials()
    if not creds:
        empty.attrs["note"] = "no MOSDAC account configured"
        return empty
    end = now or datetime.now(UTC)
    start = end - timedelta(hours=hours)
    s = requests.Session()
    granules = [dict(g, dataset=d) for d in DATASETS for g in search(d, start, end, s)][:max_granules]
    if not granules:
        empty.attrs["note"] = "no INSAT fire granules in the window"
        return empty
    r = s.post(TOKEN_URL, json={"username": creds[0], "password": creds[1]}, timeout=30)
    r.raise_for_status()
    token = r.json().get("access_token")
    if not token:
        raise RuntimeError("MOSDAC returned no access token")
    frames = []
    try:
        for g in granules:
            d = s.get(DOWNLOAD_URL, headers={"Authorization": f"Bearer {token}"}, params={"id": g["id"]}, timeout=60)
            if d.status_code != 200:
                logger.warning("INSAT granule %s: HTTP %s", g["identifier"], d.status_code)
                continue
            frames.append(parse_kml(d.content, g["time"], DATASETS[g["dataset"]]))
    finally:
        try:
            s.post(LOGOUT_URL, json={"username": creds[0]}, timeout=10)
        except requests.RequestException:
            pass
    out = pd.concat(frames, ignore_index=True) if frames else empty
    out.attrs["granules"] = len(frames)
    return out


def _km(lat1, lon1, lat2, lon2):
    p1, p2 = np.radians(lat1), np.radians(lat2)
    a = np.sin((p2 - p1) / 2) ** 2 + np.cos(p1) * np.cos(p2) * np.sin(np.radians(lon2 - lon1) / 2) ** 2
    return 2 * EARTH_KM * np.arcsin(np.sqrt(np.clip(a, 0, 1)))


def corroborate(src: pd.DataFrame, pixels: pd.DataFrame, radius_km: float = RADIUS_KM, window_h: float = WINDOW_H,
                max_leads: int = 50) -> dict:
    """Which VIIRS sources INSAT also saw, and INSAT pixels VIIRS has not explained yet."""
    result = {"available": True, "pixels": int(len(pixels)), "radius_km": radius_km, "window_hours": window_h,
              "confirmed": [], "leads": [],
              "note": "INSAT pixels are about 4 km wide: a confirmation means 'hot in that area at that time', not a site match"}
    if pixels.empty:
        return result
    pt = pd.to_datetime(pixels["acq_datetime"], utc=True).to_numpy()
    plat, plon = pixels["lat"].to_numpy(float), pixels["lon"].to_numpy(float)
    explained = np.zeros(len(pixels), dtype=bool)
    win = np.timedelta64(int(window_h * 3600), "s")
    if not src.empty:
        first = pd.to_datetime(src["first_seen"], utc=True).to_numpy()
        last = pd.to_datetime(src["last_seen"], utc=True).to_numpy()
        for i, (sid, lat, lon) in enumerate(zip(src["source_id"], src["lat"], src["lon"])):
            near = _km(lat, lon, plat, plon) <= radius_km
            if not near.any():
                continue
            explained |= near                    # VIIRS knows about heat there, whenever it was
            hit = near & (pt >= first[i] - win) & (pt <= last[i] + win)
            if hit.any():
                result["confirmed"].append({"source_id": sid, "pixels": int(hit.sum()),
                                            "last": pd.Timestamp(pt[hit].max()).isoformat()})
    lead = pixels[~explained].copy()
    if not lead.empty:
        lead["cell"] = list(zip(lead["lat"].round(1), lead["lon"].round(1)))   # one lead per ~10 km cell
        grp = lead.sort_values("acq_datetime").groupby("cell")
        rows = [{"lat": round(float(g["lat"].mean()), 3), "lon": round(float(g["lon"].mean()), 3), "pixels": int(len(g)),
                 "first": pd.Timestamp(g["acq_datetime"].min()).isoformat(), "last": pd.Timestamp(g["acq_datetime"].max()).isoformat(),
                 "satellites": sorted(set(g["satellite"]))} for _, g in grp]
        result["leads_total"] = len(rows)
        result["leads"] = sorted(rows, key=lambda r: (r["pixels"], r["last"]), reverse=True)[:max_leads]
    result["confirmed_total"] = len(result["confirmed"])
    return result


def attach(result) -> None:
    """Refresh-cycle step: put the INSAT corroboration in the run summary (``summary['insat']``)."""
    if os.getenv("THERMAL_INSAT", "true").lower() not in ("1", "true", "yes"):
        return
    try:
        pixels = fetch(hours=float(os.getenv("THERMAL_INSAT_HOURS", "12")))
    except Exception as exc:
        logger.warning("INSAT step skipped: %s", exc)
        result.summary["insat"] = {"available": False, "note": f"MOSDAC unavailable: {exc}"}
        return
    if pixels.empty and pixels.attrs.get("note"):
        result.summary["insat"] = {"available": False, "note": pixels.attrs["note"]}
        return
    info = corroborate(result.sources, pixels)
    info["granules"] = pixels.attrs.get("granules", 0)
    result.summary["insat"] = info
    logger.info("INSAT: %d pixels from %d granules, %d sources confirmed, %d leads",
                info["pixels"], info["granules"], info.get("confirmed_total", 0), info.get("leads_total", 0))
