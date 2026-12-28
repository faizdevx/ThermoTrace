"""Mine / coal-seam class, satellite providers and the state comparison with the baseline."""
from __future__ import annotations

import json

import pandas as pd
import pytest

from src.thermal import change, classifier, firms, providers
from src.thermal.baseline import cell_keys


def _row(**kw):
    base = {"n_days": 5, "window_days": 7, "extent_m": 800.0, "night_fraction": 0.6, "frp_max": 20.0, "frp_mean": 10.0,
            "frp_recent_max": 12.0, "hours_since_last": 6.0, "site_within": True, "site_kind": "mining_quarry",
            "site_name": "Test colliery", "site_ref": "osm:1", "site_continuous": 0.5, "lat": 25.0, "lon": 80.0,
            "lc_crop": 0.0, "lc_vegetation": 0.1, "lc_bare": 0.5, "lc_built": 0.2, "lc_dominant": "bare"}
    return {**base, **kw}


def test_heat_on_a_mapped_coal_mine_becomes_mine_fire_and_says_why():
    out = classifier.classify_sources(pd.DataFrame([_row()]), month=6).iloc[0]
    assert out.thermal_class == "mining_coal_fire"
    assert out.thermal_label == "Mine or coal-seam fire"
    assert "coal mine" in out.reasons[0]
    assert "industrial_fire_candidate" in out.class_scores         # rule scores kept: alerting on P(fire) is unchanged


def test_coalfield_refines_unmapped_heat_but_not_a_power_plant_inside_it():
    jharia = {"lat": 23.75, "lon": 86.40}
    unmapped = classifier.classify_sources(pd.DataFrame([_row(site_within=False, site_kind=None, site_name=None,
                                                              site_ref=None, **jharia)]), month=6).iloc[0]
    assert unmapped.thermal_class == "mining_coal_fire" and "Jharia" in unmapped.reasons[0]
    plant = classifier.classify_sources(pd.DataFrame([_row(site_kind="power_thermal", **jharia)]), month=6).iloc[0]
    assert plant.thermal_class != "mining_coal_fire"


def test_crop_fire_inside_a_coalfield_stays_crop_fire():
    r = _row(site_within=False, site_kind=None, site_ref=None, n_days=1, night_fraction=0.0, frp_max=4.0,
             lc_crop=0.9, lc_bare=0.0, lc_built=0.0, lc_dominant="crop", lat=23.75, lon=86.40)
    out = classifier.classify_sources(pd.DataFrame([r]), month=11).iloc[0]
    assert out.thermal_class == "agricultural_burning"


def test_new_heat_at_a_mine_alerts_and_long_burning_heat_does_not():
    new = classifier.classify_sources(pd.DataFrame([_row(n_days=1, frp_max=45.0)]), month=6).iloc[0]
    assert new.thermal_class == "mining_coal_fire" and new.alert_level == "high"
    old = classifier.classify_sources(pd.DataFrame([_row(n_days=6, frp_max=20.0)]), month=6).iloc[0]
    assert old.alert_level is None


def test_noaa_satellites_are_the_default_after_snpp_retirement():
    assert firms.FirmsConfig().products == ("VIIRS_NOAA20_NRT", "VIIRS_NOAA21_NRT")


def _det(ids):
    df = pd.DataFrame({"detection_id": ids, "latitude": 20.0, "longitude": 80.0, "frp": 1.0})
    df.attrs["errors"] = []
    return df


def test_providers_merge_and_deduplicate(monkeypatch):
    monkeypatch.setitem(providers.PROVIDERS, "a", lambda: _det(["x", "y"]))
    monkeypatch.setitem(providers.PROVIDERS, "b", lambda: _det(["y", "z"]))
    monkeypatch.setenv("THERMAL_PROVIDERS", "a,b")
    assert sorted(providers.fetch().detection_id) == ["x", "y", "z"]


def test_one_failing_provider_is_reported_not_fatal(monkeypatch):
    def down():
        raise firms.FirmsUnavailable("offline")
    monkeypatch.setitem(providers.PROVIDERS, "a", lambda: _det(["x"]))
    monkeypatch.setitem(providers.PROVIDERS, "down", down)
    monkeypatch.setenv("THERMAL_PROVIDERS", "a,down")
    out = providers.fetch()
    assert list(out.detection_id) == ["x"] and "down: offline" in out.attrs["errors"]


def test_unknown_provider_is_refused(monkeypatch):
    monkeypatch.setenv("THERMAL_PROVIDERS", "firesat")
    with pytest.raises(ValueError, match="firesat"):
        providers.configured()


def test_state_change_compares_recent_cell_days_with_the_same_month():
    end = pd.Timestamp("2026-12-20 20:00", tz="UTC")
    # A: 10 distinct cells hot on each of 2 days = 20 cell-days; B: 1 cell on 1 day
    lats = [20.0 + i * 0.02 for i in range(10)]
    rows = [(lat, 80.0, end - pd.Timedelta(days=d), "A") for lat in lats for d in (0, 1)] + [(25.0, 82.0, end, "B")]
    det = pd.DataFrame(rows, columns=["latitude", "longitude", "acq_datetime", "state"])
    expected = {"A": [0.0] * 11 + [2.0], "B": [0.0] * 11 + [3.0], "C": [0.0] * 12}
    out = change.state_change(det, det.state, expected, days=7)
    by = {s["state"]: s for s in out["states"]}
    assert by["A"]["observed"] == 20 and by["A"]["expected"] == 14.0 and by["A"]["ratio"] == pytest.approx(1.43, abs=0.01)
    assert by["B"]["ratio"] == pytest.approx(0.05, abs=0.01)
    assert "C" not in by                                   # nothing expected, nothing seen: not reported
    assert out["month"] == 12


def test_expected_by_state_sums_the_monthly_profile(tmp_path):
    import geopandas as gpd
    from shapely.geometry import box
    keys = cell_keys([20.5, 20.6, 30.0], [80.5, 80.6, 75.0])
    profile = json.dumps([0.1] * 12)
    base = pd.DataFrame({"scope": "cell", "key": keys, "monthly_profile": profile})
    states = gpd.GeoDataFrame({"shapeName": ["S"]}, geometry=[box(80, 20, 81, 21)], crs=4326)
    out = change.expected_by_state(base, states)
    assert out == {"S": [0.2] * 12}                         # the third cell lies outside every state


def test_a_stone_quarry_outside_the_coalfields_keeps_its_industrial_class():
    out = classifier.classify_sources(pd.DataFrame([_row(site_name="Granite quarry")]), month=6).iloc[0]
    assert out.thermal_class in ("industrial_persistent", "industrial_fire_candidate")
    unnamed = classifier.classify_sources(pd.DataFrame([_row(site_name=None)]), month=6).iloc[0]
    assert unnamed.thermal_class != "mining_coal_fire"


def test_low_confidence_daytime_detections_are_dropped_as_glint():
    from src.thermal.pipeline import drop_daytime_low_confidence
    det = pd.DataFrame({"confidence": ["low", "low", "nominal", "high"], "daynight": ["D", "N", "D", "D"], "frp": [1.0] * 4})
    kept, dropped = drop_daytime_low_confidence(det)
    assert dropped == 1 and list(zip(kept.confidence, kept.daynight)) == [("low", "N"), ("nominal", "D"), ("high", "D")]


def test_unmapped_source_on_an_inventoried_kiln_is_matched_to_it():
    from src.thermal import kilns
    from src.thermal.sites import SiteIndex
    index = SiteIndex(pd.DataFrame({"ref": ["kiln:BKI-9"], "name": ["Brick kiln (zigzag kiln)"], "kind": ["brick_kiln"],
                                    "lat": [26.0], "lon": [81.0], "radius_m": [kilns.KILN_RADIUS_M]}))
    src = pd.DataFrame({"lat": [26.003, 26.2, 26.0, 26.001], "lon": [81.0] * 4, "site_within": [False, False, True, False],
                        "n_days": [3, 3, 3, 1],
                        "site_ref": [None, None, "osm:7", None], "site_name": [None, None, "Sugar mill", None],
                        "site_kind": [None, None, "factory_generic", None], "site_distance_m": [None, None, 50.0, None],
                        "site_continuous": [0.0, 0.0, 0.3, 0.0]})
    out = kilns.attach(src, index)
    assert out.loc[0, "site_ref"] == "kiln:BKI-9" and bool(out.loc[0, "site_within"]) and out.loc[0, "site_kind"] == "brick_kiln"
    assert not bool(out.loc[1, "site_within"])                          # 22 km away
    assert out.loc[2, "site_ref"] == "osm:7"                            # an already mapped facility is kept
    assert not bool(out.loc[3, "site_within"])                          # one day of heat is not a kiln


def test_bundled_kiln_inventory_loads():
    from src.thermal import kilns
    index = kilns.load_index()
    assert index is not None and len(index.sites) > 20000
