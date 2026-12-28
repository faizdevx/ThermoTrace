"""Save the API's answers as the static site's data files (read by industrial-gis/frontend/src/services/staticApi.ts).

    python deploy/pages/crawl.py OUT_DIR [API_BASE]     # API_BASE defaults to http://127.0.0.1:8000/api
"""
from __future__ import annotations

import json
import os
import re
import sys
import unicodedata
from datetime import datetime, timedelta
from pathlib import Path

import requests

FILES = {
    "health.json": "/health", "sync_status.json": "/sync/status", "auth_me.json": "/auth/me",
    "thermal/classes.json": "/thermal/classes", "thermal/status.json": "/thermal/status",
    "thermal/stats.json": "/thermal/stats", "thermal/stats_h24.json": "/thermal/stats?hours=24", "thermal/stats_h72.json": "/thermal/stats?hours=72",
    "facilities.json": "/facilities?limit=20000", "boundaries_states.json": "/boundaries/states", "boundaries_india.json": "/boundaries/india",
    "dashboard.json": "/dashboard", "alerts.json": "/alerts", "statistics.json": "/statistics", "filter_options.json": "/filters/options",
    "thermal/digest.json": "/thermal/digest", "thermal/validation.json": "/thermal/validation", "thermal/conditions.json": "/thermal/conditions",
}
SITE = "https://faizdevx.github.io/ThermoTrace/"

# properties the map, filters, cards, alert badge and 3D globe read (industrial-gis/frontend/src: MapView, thermalDensity,
# ThermalCards, globeData, staticApi.filterSources); everything else is fetched from sources_detail.json when a source is opened
LIST_FIELDS = ["source_id", "thermal_class", "thermal_label", "class_confidence", "frp_max", "frp_mean", "frp_total", "alert_level",
               "alert_text", "first_seen", "last_seen", "n_days", "n_detections", "site_ref", "site_name", "site_kind", "site_within", "state",
               "baseline_scope", "baseline_known", "baseline_active_fraction", "frp_z"]



def news_params(props: dict, lon: float, lat: float) -> dict:
    """Same question the site asks on a click (industrial-gis/frontend/src/services/newsApi.ts newsParams)."""
    to = datetime.fromisoformat(props["last_seen"].replace("Z", "+00:00"))
    frm = max(datetime.fromisoformat(props["first_seen"].replace("Z", "+00:00")), to - timedelta(days=44))
    q = {"lat": f"{lat:.4f}", "lon": f"{lon:.4f}", "from": frm.date().isoformat(), "to": to.date().isoformat()}
    if props.get("site_within") and props.get("site_name"):
        q["name"] = props["site_name"]
    return q


def prefetch_news(s, news_url: str, alerts: list, features: list, out: Path) -> None:
    """Open alerts get their news search done ahead, so the panel answers at once (the Worker caches for an hour)."""
    by_id = {f["properties"]["source_id"]: f for f in features}
    out.mkdir(exist_ok=True)
    done = 0
    for a in alerts:
        f = by_id.get(a.get("source_id"))
        if a.get("status") != "open" or not f:
            continue
        lon, lat = f["geometry"]["coordinates"]
        try:
            r = s.get(f"{news_url}/search", params=news_params(f["properties"], lon, lat), timeout=60)
            if r.ok:
                (out / f"{a['source_id']}.json").write_text(r.text, encoding="utf-8")
                done += 1
        except requests.RequestException as exc:          # news is extra: never fail the publish over it
            print("news prefetch failed:", a.get("source_id"), exc)
    print(f"news/*.json                  {done} alerts")


def news_corroboration(news_dir: Path, alerts: list) -> dict:
    """Open alerts whose news search found a report: at the facility itself (ladder steps 1-2) or only nearby."""
    open_ids = [a["source_id"] for a in alerts if a.get("status") == "open" and a.get("source_id")]
    at_site = nearby = searched = 0
    for sid in open_ids:
        f = news_dir / f"{sid}.json"
        if not f.exists():
            continue
        searched += 1
        r = json.loads(f.read_text(encoding="utf-8"))
        if r.get("found"):
            at_site += r.get("step", 9) <= 2
            nearby += r.get("step", 9) > 2
    return {"open_alerts": len(open_ids), "searched": searched, "at_facility": at_site, "nearby_only": nearby,
            "note": "a news report is corroboration, not proof; most real industrial fires are never reported"}


def rss(digest: dict) -> str:
    """One item per day: the digest headline and its new fires."""
    from email.utils import format_datetime
    from xml.sax.saxutils import escape
    when = datetime.fromisoformat(digest["as_of"].replace("Z", "+00:00"))
    lines = [f"{f['label']} - {f.get('site_name') or 'unmapped location'}, {f.get('state') or 'India'} ({f['frp_max']:.0f} MW)"
             for f in digest.get("new_fires", [])]
    body = escape(digest["headline"] + ("\n" + "\n".join(lines) if lines else ""))
    return f"""<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
<title>ThermoTrace daily digest</title><link>{SITE}</link>
<description>Industrial fires and unusual heat in India from NASA FIRMS, updated every 15 minutes</description>
<item><title>{escape(digest["date"])}: {escape(digest["headline"])}</title><link>{SITE}</link>
<guid isPermaLink="false">thermotrace-digest-{escape(digest["date"])}</guid><pubDate>{format_datetime(when)}</pubDate>
<description>{body}</description></item>
</channel></rss>
"""


def plain(name: str) -> str:
    """'Chhattīsgarh' and 'Chhattisgarh' (boundary file vs facility data) are one state."""
    return unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().strip()


def slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", plain(name).lower()).strip("-")


def state_feeds(features: list[dict], alerts: list[dict], conditions: dict | None = None, hours: int = 24) -> dict[str, dict]:
    """One RSS feed per state: its open alerts and its possible industrial or mine fires first seen in the last day.
    Returns {slug: {"state", "xml", "alerts", "items"}}; a feed reader subscribed to a state gets each item once (stable guids)."""
    from email.utils import format_datetime
    from xml.sax.saxutils import escape
    wind = (conditions or {}).get("sources", {})
    newest = max((f["properties"].get("last_seen") or "" for f in features), default="")
    cutoff = datetime.fromisoformat(newest.replace("Z", "+00:00")) - timedelta(hours=hours) if newest else None
    items: dict[str, list[tuple[str, str, str, str]]] = {}
    for a in alerts:
        if a.get("status", "open") != "open" or not a.get("state") or a.get("is_test"):
            continue
        extra = wind.get(a["source_id"], {}).get("drift")
        text = a.get("summary", "") + (f". Wind now: {extra}." if extra else "")
        items.setdefault(plain(a["state"]), []).append((f"alert-{a['alert_id']}", a.get("created_at") or a.get("last_seen") or newest,
                                                 f"{a['severity'].upper()} alert: {a.get('site_name') or 'unmapped location'}", text))
    for f in features:
        p = f["properties"]
        if p.get("thermal_class") not in ("industrial_fire_candidate", "mining_coal_fire") or not p.get("state") or not p.get("first_seen"):
            continue
        first = datetime.fromisoformat(p["first_seen"].replace("Z", "+00:00"))
        if cutoff and first < cutoff:
            continue
        where = p.get("site_name") if p.get("site_within") and p.get("site_name") else "unmapped location"
        extra = wind.get(p["source_id"], {}).get("drift")
        items.setdefault(plain(p["state"]), []).append((f"source-{p['source_id']}", p["first_seen"], f"New heat: {p['thermal_label']} - {where}",
            f"{p['thermal_label']} at {where}, {p['state']}: peak {p['frp_max']:.0f} MW, first seen {p['first_seen'][:16].replace('T', ' ')} UTC"
            + (f". Wind now: {extra}." if extra else "")))
    out = {}
    for state, rows in items.items():
        rows.sort(key=lambda r: r[1], reverse=True)
        body = "".join(
            f"<item><title>{escape(t)}</title><link>{SITE}</link><guid isPermaLink=\"false\">thermotrace-{escape(g)}</guid>"
            f"<pubDate>{format_datetime(datetime.fromisoformat(when.replace('Z', '+00:00')))}</pubDate><description>{escape(d)}</description></item>\n"
            for g, when, t, d in rows[:50])
        xml = (f'<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel>\n<title>ThermoTrace - {escape(state)}</title>'
               f"<link>{SITE}</link>\n<description>Open alerts and new possible industrial or mine fires in {escape(state)}, "
               f"from NASA FIRMS, updated every 15 minutes</description>\n{body}</channel></rss>\n")
        out[slug(state)] = {"state": state, "xml": xml, "alerts": sum(g.startswith("alert-") for g, *_ in rows), "items": len(rows)}
    return out


def main(out: Path, api: str) -> int:
    out.mkdir(parents=True, exist_ok=True)
    s = requests.Session()
    failed = []
    for name, path in FILES.items():
        r = s.get(api + path, timeout=120)
        if not r.ok:
            failed.append(f"{path}: HTTP {r.status_code}")
            continue
        target = out / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(r.text, encoding="utf-8")
        print(f"{name:<28} {len(r.content) / 1e6:6.2f} MB")
    # all current sources, in pages of the API's maximum (5000)
    features, offset = [], 0
    while True:
        r = s.get(f"{api}/thermal/sources?limit=5000&offset={offset}", timeout=120)
        if not r.ok:
            failed.append(f"/thermal/sources: HTTP {r.status_code}")
            break
        page = r.json()
        features += page["features"]
        offset += len(page["features"])
        if not page["features"] or not page.get("meta", {}).get("truncated"):
            page["features"], page["meta"] = features, {**page.get("meta", {}), "returned": len(features), "offset": 0, "truncated": False}
            (out / "thermal").mkdir(exist_ok=True)
            # the detail panel needs every field; the map, filters, cards and globe only these, so the first load stays small
            (out / "thermal" / "sources_detail.json").write_text(json.dumps(page, separators=(",", ":")), encoding="utf-8")
            slim = {**page, "features": [{"type": "Feature", "geometry": {"type": "Point", "coordinates": [round(c, 5) for c in f["geometry"]["coordinates"]]},
                                          "properties": {k: f["properties"].get(k) for k in LIST_FIELDS}} for f in features]}
            (out / "thermal" / "sources.json").write_text(json.dumps(slim, separators=(",", ":")), encoding="utf-8")
            print(f"thermal/sources.json         {len(features)} sources")
            break
    # one file per alert for the inbox detail view
    alerts = json.loads((out / "alerts.json").read_text(encoding="utf-8")).get("alerts", []) if (out / "alerts.json").exists() else []
    (out / "alerts").mkdir(exist_ok=True)
    for a in alerts:
        r = s.get(f"{api}/alerts/{a['alert_id']}", timeout=60)
        if r.ok:
            (out / "alerts" / f"{a['alert_id']}.json").write_text(r.text, encoding="utf-8")
    print(f"alerts/*.json                {len(alerts)} files")
    news_url = os.getenv("NEWS_URL", "").rstrip("/")
    if news_url:
        prefetch_news(s, news_url, alerts, features, out / "news")
    validation = out / "thermal" / "validation.json"
    if validation.exists():
        v = json.loads(validation.read_text(encoding="utf-8"))
        v["news"] = news_corroboration(out / "news", alerts)
        validation.write_text(json.dumps(v), encoding="utf-8")
    digest = out / "thermal" / "digest.json"
    if digest.exists() and (d := json.loads(digest.read_text(encoding="utf-8"))).get("available"):
        (out / "feed.xml").write_text(rss(d), encoding="utf-8")
        print("feed.xml                     1 item")
    cond_file = out / "thermal" / "conditions.json"
    cond = json.loads(cond_file.read_text(encoding="utf-8")) if cond_file.exists() else None
    feeds = state_feeds(features, alerts, cond)
    (out / "feeds").mkdir(exist_ok=True)
    for name, f in feeds.items():
        (out / "feeds" / f"{name}.xml").write_text(f["xml"], encoding="utf-8")
    index = sorted(({"state": f["state"], "file": f"feeds/{name}.xml", "alerts": f["alerts"], "items": f["items"]} for name, f in feeds.items()),
                   key=lambda r: r["state"])
    (out / "feeds" / "index.json").write_text(json.dumps({"feeds": index}), encoding="utf-8")
    print(f"feeds/*.xml                  {len(feeds)} state feeds")
    if failed:
        print("FAILED:", *failed, sep="\n  ")
    # the thermal layer is the site; without it there is nothing worth publishing
    return 1 if any(p.startswith("/thermal/sources") or p.startswith("/health") for p in failed) else 0


if __name__ == "__main__":
    if len(sys.argv) < 2:
        raise SystemExit(__doc__)
    raise SystemExit(main(Path(sys.argv[1]), sys.argv[2] if len(sys.argv) > 2 else "http://127.0.0.1:8000/api"))
