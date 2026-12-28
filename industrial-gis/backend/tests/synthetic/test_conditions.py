from backend.app.services import conditions as c


class Resp:
    def __init__(self, data): self.data = data
    def raise_for_status(self): pass
    def json(self): return self.data


def feats():
    return [{"geometry": {"coordinates": [86.41, 23.76]}, "properties": {"source_id": "a", "alert_level": "high", "thermal_class": "x"}},
            {"geometry": {"coordinates": [80.0, 20.0]}, "properties": {"source_id": "crop", "alert_level": None, "thermal_class": "agricultural_burning"}}]


def test_drift_is_downwind_and_bands_follow_the_indian_aqi(monkeypatch):
    c._cache.update(key=None, at=0.0, value=None)
    calls = []

    def get(url, params, timeout):
        calls.append(url)
        if "air-quality" in url:
            return Resp({"current": {"pm2_5": 132.7, "pm10": 136.0, "carbon_monoxide": 1311.0}})
        return Resp({"current": {"wind_speed_10m": 12.0, "wind_direction_10m": 270, "wind_gusts_10m": 20.0, "time": "t"}})
    monkeypatch.setattr(c.requests, "get", get)
    out = c.conditions(feats(), [])
    assert list(out["sources"]) == ["a"]                     # crop fires are not looked up
    a = out["sources"]["a"]
    assert a["drift_to_deg"] == 90 and a["drift"].startswith("smoke drifts to the east at 12 km/h")
    assert a["pm2_5_band"] == "very poor"
    c.conditions(feats(), [])
    assert len(calls) == 2                                   # second call served from the cache


def test_calm_air_and_a_failing_air_quality_service(monkeypatch):
    c._cache.update(key=None, at=0.0, value=None)

    def get(url, params, timeout):
        if "air-quality" in url:
            raise OSError("down")
        return Resp({"current": {"wind_speed_10m": 1.0, "wind_direction_10m": 10}})
    monkeypatch.setattr(c.requests, "get", get)
    a = c.conditions(feats(), [])["sources"]["a"]
    assert a["drift"].startswith("almost calm") and a["pm2_5"] is None


def test_turned_off(monkeypatch):
    monkeypatch.setenv("THERMAL_CONDITIONS", "false")
    assert c.conditions(feats(), [])["available"] is False
    assert c.compass(44) == "north-east" and c.compass(359) == "north"
