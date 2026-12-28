from datetime import UTC, datetime

import pandas as pd

from src.thermal import insat

KML = """<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
 <Placemark><name>fire</name><Point><coordinates>86.40,23.75,0</coordinates></Point></Placemark>
 <Placemark><Polygon><outerBoundaryIs><LinearRing><coordinates>
   80.0,20.0,0 80.04,20.0,0 80.04,20.04,0 80.0,20.04,0</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>
 <Placemark><name>no geometry</name></Placemark>
</Document></kml>"""


def test_granule_time_comes_from_the_file_name_in_utc():
    assert insat.granule_time("3RIMG_27DEC2026_2315_L2P_FIR_V01R00.kml") == datetime(2026, 12, 27, 23, 15, tzinfo=UTC)
    assert insat.granule_time("something-else.kml") is None


def test_kml_points_and_polygon_centroids_are_read():
    t = datetime(2026, 12, 28, 4, 15, tzinfo=UTC)
    px = insat.parse_kml(KML, t, "INSAT-3DR")
    assert len(px) == 2
    assert (round(px.lat[0], 2), round(px.lon[0], 2)) == (23.75, 86.40)
    assert (round(px.lat[1], 2), round(px.lon[1], 2)) == (20.02, 80.02)
    assert (px.satellite == "INSAT-3DR").all()
    assert insat.parse_kml("<not xml", t, "x").empty


def _src():
    return pd.DataFrame({"source_id": ["jharia", "far"], "lat": [23.76, 12.0], "lon": [86.41, 77.0],
                         "first_seen": ["2026-12-28T01:00Z", "2026-12-28T01:00Z"], "last_seen": ["2026-12-28T02:00Z"] * 2})


def test_insat_pixel_near_a_source_at_the_same_time_confirms_it_and_the_rest_become_leads():
    px = pd.DataFrame({"lat": [23.75, 23.75, 20.02, 20.03], "lon": [86.40, 86.40, 80.02, 80.03],
                       "acq_datetime": pd.to_datetime(["2026-12-28T03:30Z", "2026-12-28T12:00Z", "2026-12-28T04:00Z", "2026-12-28T04:30Z"]),
                       "satellite": ["INSAT-3DR", "INSAT-3DR", "INSAT-3DS", "INSAT-3DR"]})
    r = insat.corroborate(_src(), px)
    assert r["confirmed"] == [{"source_id": "jharia", "pixels": 1, "last": "2026-12-28T03:30:00+00:00"}]
    assert r["leads_total"] == 1                      # the 12:00 Jharia pixel is explained by VIIRS, not a lead
    lead = r["leads"][0]
    assert lead["pixels"] == 2 and lead["satellites"] == ["INSAT-3DR", "INSAT-3DS"]


def test_without_a_mosdac_account_the_step_is_skipped_without_network(monkeypatch):
    monkeypatch.delenv("MOSDAC_USERNAME", raising=False)
    monkeypatch.delenv("MOSDAC_PASSWORD", raising=False)
    monkeypatch.setattr(insat, "search", lambda *a, **k: (_ for _ in ()).throw(AssertionError("no network")))

    class R:
        summary: dict = {}
        sources = _src()
    r = R()
    r.summary = {}
    insat.attach(r)
    assert r.summary["insat"] == {"available": False, "note": "no MOSDAC account configured"}
