import type { FacilityFeature, ThermalFeature } from '@/types/industrial';

export interface FacilityHit {
  id: string;
  name: string;
  kind: string;
  lat: number;
  lon: number;
  /** set for a heat source (the search result opens its panel), absent for a facility */
  sourceId?: string;
}

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

export function prettyKind(kind: string): string {
  return kind.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

/** Client-side search over the already loaded facility layer: every word must occur in the name or kind;
 *  names that start with the query rank first. Returns at most `limit` hits. */
export function searchFacilities(features: FacilityFeature[] | undefined, query: string, limit = 8): FacilityHit[] {
  const words = norm(query).split(' ').filter(Boolean);
  if (!features || words.length === 0 || norm(query).length < 2) return [];
  const scored: { hit: FacilityHit; rank: number }[] = [];
  for (const f of features) {
    const name = f.properties.name?.trim();
    if (!name) continue;
    const hay = norm(`${name} ${f.properties.kind}`);
    if (!words.every(w => hay.includes(w))) continue;
    const [lon, lat] = f.geometry.coordinates;
    const rank = (norm(name).startsWith(words[0]) ? 0 : 1) * 1000 + name.length;
    scored.push({ hit: { id: f.properties.facility_id, name, kind: f.properties.kind, lat, lon }, rank });
  }
  scored.sort((a, b) => a.rank - b.rank);
  return scored.slice(0, limit).map(s => s.hit);
}

/** Heat sources whose class, state or site name contain every word, strongest first. Map dots are canvas shapes with no
 *  keyboard handle, so this is how a keyboard user reaches any source ("Punjab crop", "Odisha steel", "possible fire"). */
export function searchSources(features: ThermalFeature[] | undefined, query: string, limit = 5): FacilityHit[] {
  const words = norm(query).split(' ').filter(Boolean);
  if (!features || words.length === 0 || norm(query).length < 2) return [];
  return features
    .filter(f => {
      const p = f.properties;
      const hay = norm(`${p.thermal_label} ${p.thermal_class.replace(/_/g, ' ')} ${p.state ?? ''} ${p.site_name ?? ''}`);
      return words.every(w => hay.includes(w));
    })
    .sort((a, b) => b.properties.frp_max - a.properties.frp_max)
    .slice(0, limit)
    .map(f => {
      const p = f.properties;
      const [lon, lat] = (f.geometry as { coordinates: [number, number] }).coordinates;
      return { id: `source:${p.source_id}`, sourceId: p.source_id, lat, lon,
               name: p.site_within && p.site_name ? `${p.thermal_label} at ${p.site_name}` : p.thermal_label,
               kind: `${p.state ?? 'India'} · ${Math.round(p.frp_max)} MW` };
    });
}

/** A small box around a point, used to fly the map to a facility. */
export function boxAround(lat: number, lon: number, half = 0.03): [number, number, number, number] {
  return [lon - half, lat - half, lon + half, lat + half];
}
