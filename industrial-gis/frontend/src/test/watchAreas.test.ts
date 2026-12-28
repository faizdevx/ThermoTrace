import { describe, expect, it } from 'vitest';
import { activity, type AreaItem, loadAreas, markSeen, newArea, parseBbox, saveAreas } from '@/components/watchAreaStore';
import { plumeWedge } from '@/components/MapView';

const item = (key: string, lat: number, lon: number): AreaItem => ({ key, kind: 'alert', title: key, sourceId: key, lat, lon });

describe('watch areas', () => {
  it('parses the map bbox and rejects nonsense', () => {
    expect(parseBbox('86,23,87,24')).toEqual([86, 23, 87, 24]);
    expect(parseBbox('87,23,86,24')).toBeNull();
    expect(parseBbox(null)).toBeNull();
  });

  it('treats what is there when saved as seen and flags only later arrivals inside the box', () => {
    const area = newArea('Jharia', [86, 23, 87, 24], [item('old', 23.5, 86.5)], new Date('2026-12-28T00:00:00Z'));
    const now = [item('old', 23.5, 86.5), item('new', 23.6, 86.4), item('outside', 20, 80)];
    const act = activity(area, now);
    expect(act.items.map(i => i.key)).toEqual(['old', 'new']);
    expect(act.fresh.map(i => i.key)).toEqual(['new']);
    expect(activity(markSeen(area, now), now).fresh).toEqual([]);
  });

  it('survives storage round trips and corrupt storage', () => {
    const mem = new Map<string, string>();
    const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); } };
    saveAreas([newArea('', [1, 1, 2, 2], [])], store);
    expect(loadAreas(store)[0].name).toBe('My area');
    mem.set('tt-watch-areas', '{bad json');
    expect(loadAreas(store)).toEqual([]);
  });
});

describe('plumeWedge', () => {
  it('points downwind: a drift to the east moves longitude, not latitude, at the centre line', () => {
    const w = plumeWedge(23, 86, 90, 10);
    const mid = w[1 + 4];                       // centre ray of the 9 arc points
    expect(mid[0]).toBeCloseTo(23, 3);
    expect(mid[1]).toBeGreaterThan(86.09);
    expect(w[0]).toEqual([23, 86]);
  });
});
