"""India's main coalfields as approximate bounding boxes (west, south, east, north in degrees).

Underground coal-seam fires (Jharia has burned for over a century) and open-cast mine fires give persistent
heat with no factory behind it. Boxes are drawn around the published coalfield extents (Coal India / GSI maps)
and are deliberately coarse: they only refine sources the rules already call industrial or unmapped persistent,
never crop or vegetation fires, and a source on a mapped non-mine facility (a power plant inside Korba) keeps
its facility class.
"""
from __future__ import annotations

COALFIELDS: dict[str, tuple[float, float, float, float]] = {
    "Jharia": (86.10, 23.63, 86.50, 23.87),
    "Raniganj": (86.65, 23.40, 87.35, 23.85),
    "Bokaro": (85.50, 23.65, 86.10, 23.85),
    "Karanpura": (84.95, 23.55, 85.55, 23.95),
    "Talcher": (84.90, 20.85, 85.35, 21.15),
    "Ib Valley": (83.70, 21.65, 84.15, 22.10),
    "Korba": (82.40, 22.20, 82.85, 22.60),
    "Mand-Raigarh": (83.05, 21.95, 83.60, 22.45),
    "Singrauli": (82.20, 23.95, 82.85, 24.25),
    "Wardha Valley": (78.80, 19.80, 79.45, 20.40),
    "Godavari Valley": (79.25, 17.45, 80.75, 19.05),
    "Neyveli": (79.40, 11.50, 79.60, 11.65),
}


def coalfield_at(lat: float, lon: float) -> str | None:
    for name, (w, s, e, n) in COALFIELDS.items():
        if w <= lon <= e and s <= lat <= n:
            return name
    return None
