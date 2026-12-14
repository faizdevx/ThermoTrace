import { describe, expect, it } from 'vitest';
import { boxAround, searchFacilities, searchSources } from '@/components/facilityLookup';
import type { FacilityFeature, ThermalFeature } from '@/types/industrial';

const f = (id: string, name: string | null, kind: string, lon = 77, lat = 20): FacilityFeature => ({
  type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] },
  properties: { facility_id: id, name, kind, radius_m: 500, capacity_mw: null, status: null, primary_source: 'osm', source_count: 1, sources: 'osm', attribution: '' },
});
const data = [
  f('1', 'Barauni Refinery', 'refinery'), f('2', 'Vatva GIDC Chemicals', 'chemical'),
  f('3', 'Bhilai Steel Plant', 'steel'), f('4', null, 'mine'), f('5', 'Refinery Road Depot', 'fuel_depot'),
];

describe('searchFacilities', () => {
  it('needs two characters and ignores unnamed sites', () => {
    expect(searchFacilities(data, 'b')).toEqual([]);
    expect(searchFacilities(data, 'mine')).toEqual([]);
  });
  it('requires every word and ranks prefix matches first', () => {
    expect(searchFacilities(data, 'steel plant').map(h => h.id)).toEqual(['3']);
    expect(searchFacilities(data, 'refinery').map(h => h.id)).toEqual(['5', '1']);
  });
  it('matches the kind and is case/punctuation insensitive', () => {
    expect(searchFacilities(data, 'CHEMICAL').map(h => h.id)).toEqual(['2']);
    expect(searchFacilities(data, 'vatva-gidc').map(h => h.id)).toEqual(['2']);
  });
  it('caps results and tolerates a missing layer', () => {
    expect(searchFacilities(undefined, 'steel')).toEqual([]);
    expect(searchFacilities(data, 're', 1)).toHaveLength(1);
  });
});

describe('boxAround', () => {
  it('returns west,south,east,north around the point', () => {
    expect(boxAround(20, 77, 0.5)).toEqual([76.5, 19.5, 77.5, 20.5]);
  });
});

const src = (id: string, cls: string, label: string, state: string, frp: number, site: string | null = null): ThermalFeature => ({
  type: 'Feature', geometry: { type: 'Point', coordinates: [75, 30] },
  properties: { source_id: id, thermal_class: cls, thermal_label: label, state, frp_max: frp, site_name: site, site_within: !!site } as never,
});
const sources = [
  src('a', 'agricultural_burning', 'Agricultural (crop residue) burning', 'Punjab', 12),
  src('b', 'agricultural_burning', 'Agricultural (crop residue) burning', 'Punjab', 40),
  src('c', 'industrial_persistent', 'Persistent industrial thermal source', 'Odisha', 90, 'Kalinga Steel'),
  src('d', 'vegetation_fire', 'Forest / vegetation fire', 'Assam', 8),
];

describe('searchSources (keyboard path to map dots)', () => {
  it('matches class, state and site words; strongest first', () => {
    expect(searchSources(sources, 'punjab crop').map(h => h.sourceId)).toEqual(['b', 'a']);
    expect(searchSources(sources, 'kalinga').map(h => h.sourceId)).toEqual(['c']);
    expect(searchSources(sources, 'agricultural burning', 1).map(h => h.sourceId)).toEqual(['b']);
  });
  it('labels the hit with the site, state and power', () => {
    const [h] = searchSources(sources, 'odisha');
    expect(h).toMatchObject({ id: 'source:c', name: 'Persistent industrial thermal source at Kalinga Steel', kind: 'Odisha · 90 MW' });
  });
  it('needs two characters and tolerates no data', () => {
    expect(searchSources(sources, 'p')).toEqual([]);
    expect(searchSources(undefined, 'punjab')).toEqual([]);
  });
});
