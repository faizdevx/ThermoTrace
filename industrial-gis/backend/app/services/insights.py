"""Daily digest and validation summary, computed from the current thermal sources and alerts.

Both are plain functions over the API's own answers (source features, alert rows, run summary), so the
static site's crawler and the full stack give the same result.
"""
from __future__ import annotations

import json
import os
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

FIRE_CLASSES = ("industrial_fire_candidate", "mining_coal_fire")
HOT_Z = 3.0
TOP = 8
# rule classes the three-class model can be compared on (modelOpinion.ts uses the same mapping)
MODEL_SPACE = {"industrial_persistent": "industrial_persistent", "agricultural_burning": "agricultural_burning",
               "vegetation_fire": "vegetation_fire"}
METRICS_PATH = Path(__file__).resolve().parents[4] / "industrial-data" / "models" / "metrics.json"


def _ts(v: str | datetime | None) -> datetime | None:
    if isinstance(v, datetime) or not v:
        return v or None
    return datetime.fromisoformat(v.replace("Z", "+00:00"))


def _brief(f: dict) -> dict[str, Any]:
    p = f["properties"]
    lon, lat = f["geometry"]["coordinates"]
    return {"source_id": p["source_id"], "label": p.get("thermal_label"), "site_name": p.get("site_name") if p.get("site_within") else None,
            "site_kind": p.get("site_kind") if p.get("site_within") else None, "state": p.get("state"),
            "frp_max": p.get("frp_max"), "frp_z": p.get("frp_z"), "alert_level": p.get("alert_level"),
            "first_seen": p.get("first_seen"), "lat": round(lat, 4), "lon": round(lon, 4)}


def digest(features: list[dict], alerts: list[dict], summary: dict, hours: int = 24) -> dict[str, Any]:
    """What changed in the last ``hours`` before the newest detection."""
    if not features:
        return {"available": False, "headline": "No thermal data yet."}
    newest = max(_ts(f["properties"]["last_seen"]) for f in features)
    since = newest - timedelta(hours=hours)
    new_fires = sorted((f for f in features if f["properties"]["thermal_class"] in FIRE_CLASSES
                        and (_ts(f["properties"]["first_seen"]) or newest) >= since),
                       key=lambda f: -(f["properties"].get("frp_max") or 0))
    hot = sorted((f for f in features if (f["properties"].get("frp_z") or 0) >= HOT_Z
                  and f["properties"].get("site_within") and (_ts(f["properties"]["last_seen"]) or since) >= since),
                 key=lambda f: -(f["properties"].get("frp_z") or 0))
    new_alerts = [a for a in alerts if (_ts(a.get("created_at")) or since) >= since]
    change = (summary or {}).get("state_change") or {}
    hotter = [s for s in change.get("states", []) if s.get("ratio") is not None and s["ratio"] >= 1.5][:3]
    parts = [f"{len(new_fires)} new possible industrial or mine fire{'s' if len(new_fires) != 1 else ''}",
             f"{len(hot)} facilit{'ies' if len(hot) != 1 else 'y'} running far above normal"]
    if hotter:
        parts.append("hotter than usual: " + ", ".join(f"{s['state']} ({s['ratio']:.1f}×)" for s in hotter))
    return {
        "available": True, "date": newest.date().isoformat(), "window_hours": hours, "as_of": newest.isoformat(),
        "headline": "; ".join(parts) + ".",
        "new_fires": [_brief(f) for f in new_fires[:TOP]], "new_fires_total": len(new_fires),
        "running_hot": [_brief(f) for f in hot[:TOP]], "running_hot_total": len(hot),
        "new_alerts": len(new_alerts), "open_alerts": sum(a.get("status") == "open" for a in alerts),
        "hotter_states": hotter,
    }


def _model_metrics() -> dict | None:
    path = Path(os.getenv("THERMAL_METRICS_PATH", str(METRICS_PATH)))
    if not path.exists():
        return None
    m = json.loads(path.read_text(encoding="utf-8"))
    res, inc = m.get("results", {}), m.get("incidents", {})
    pick = lambda k: {"macro_f1": round(res[k]["macro_f1"], 3), "accuracy": round(res[k]["accuracy"], 3)} if k in res else None  # noqa: E731
    return {"model_version": m.get("model_version"), "test_rows": (m.get("split") or {}).get("test"),
            "test_from": (m.get("split") or {}).get("test_from"), "rules": pick("rules"), "model": pick("model"),
            "blind": pick("blind"),
            "incidents": {"documented": inc.get("n_incidents"), "with_detection": inc.get("n_with_detection")} if inc else None,
            "note": m.get("leakage_note")}


def validation(features: list[dict], alerts: list[dict]) -> dict[str, Any]:
    """How far the current output can be trusted, from the checks that exist: rule-vs-model agreement on live
    sources, baseline coverage, analyst decisions on alerts and the held-out evaluation in models/metrics.json."""
    compared = agree = 0
    per_class: dict[str, list[int]] = {}
    with_baseline = 0
    for f in features:
        p = f["properties"]
        if p.get("baseline_known"):         # seen at this place in the 365-day baseline
            with_baseline += 1
        rule, model = MODEL_SPACE.get(p.get("thermal_class")), p.get("model_class")
        if rule and model:
            compared += 1
            hit = rule == model
            agree += hit
            c = per_class.setdefault(rule, [0, 0])
            c[0] += hit
            c[1] += 1
    decided = [a for a in alerts if a.get("status") in ("confirmed", "rejected")]
    confirmed = sum(a["status"] == "confirmed" for a in decided)
    return {
        "available": True, "sources": len(features),
        "rule_model_agreement": {"compared": compared, "agree": agree,
                                 "share": round(agree / compared, 3) if compared else None,
                                 "per_class": {k: {"agree": v[0], "compared": v[1]} for k, v in per_class.items()}},
        "baseline_coverage": {"with_history": with_baseline, "share": round(with_baseline / len(features), 3) if features else None},
        "analyst": {"decided": len(decided), "confirmed": confirmed,
                    "precision": round(confirmed / len(decided), 3) if decided else None},
        "evaluation": _model_metrics(),
        "caveats": ["Training labels are produced by rules, so the model's held-out score measures agreement with "
                    "the rules, not ground truth; the 'blind' row (no facility, land cover, season or baseline "
                    "features) is the honest lower bound.",
                    "Rule-vs-model agreement covers the three classes the model knows; industrial fire candidates, "
                    "mine fires and unmapped sources are rule-only.",
                    "Analyst precision needs Confirm / Reject decisions, which the read-only public site cannot take."],
    }
