/** Watch areas: map rectangles a visitor saves in this browser. The site is static, so there is no account and no
 * email; the browser keeps the areas, shows what is new since the last look and can raise a browser notification
 * while a tab is open. Per-state RSS feeds cover "tell me when I am not looking". */

export type Bbox = [number, number, number, number];          // west, south, east, north

export interface WatchArea { id: string; name: string; bbox: Bbox; seen: string[]; created: string }

export interface AreaItem { key: string; kind: 'alert' | 'fire'; title: string; sourceId: string; lat: number; lon: number }

const KEY = 'tt-watch-areas';
export const MAX_AREAS = 10;

export function parseBbox(s: string | null | undefined): Bbox | null {
  const v = (s ?? '').split(',').map(Number);
  return v.length === 4 && v.every(Number.isFinite) && v[0] < v[2] && v[1] < v[3] ? [v[0], v[1], v[2], v[3]] : null;
}

export function inBbox(b: Bbox, lat: number, lon: number): boolean {
  return lon >= b[0] && lon <= b[2] && lat >= b[1] && lat <= b[3];
}

export function loadAreas(store: Pick<Storage, 'getItem'> = localStorage): WatchArea[] {
  try {
    const raw = JSON.parse(store.getItem(KEY) ?? '[]') as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.filter((a): a is WatchArea => !!a && typeof a.id === 'string' && Array.isArray(a.bbox) && a.bbox.length === 4
      && Array.isArray(a.seen)).slice(0, MAX_AREAS);
  } catch {
    return [];
  }
}

export function saveAreas(areas: WatchArea[], store: Pick<Storage, 'setItem'> = localStorage): void {
  try { store.setItem(KEY, JSON.stringify(areas.slice(0, MAX_AREAS))); } catch { /* private mode or full: areas live for this tab */ }
}

export function newArea(name: string, bbox: Bbox, items: AreaItem[], now = new Date()): WatchArea {
  // what is already there when the area is saved is not "new"
  return { id: `a${now.getTime().toString(36)}`, name: name.trim() || 'My area', bbox: bbox.map(v => Math.round(v * 1000) / 1000) as Bbox,
    seen: items.filter(i => inBbox(bbox, i.lat, i.lon)).map(i => i.key), created: now.toISOString() };
}

export interface AreaActivity { items: AreaItem[]; fresh: AreaItem[] }

export function activity(area: WatchArea, items: AreaItem[]): AreaActivity {
  const inside = items.filter(i => inBbox(area.bbox, i.lat, i.lon));
  const seen = new Set(area.seen);
  return { items: inside, fresh: inside.filter(i => !seen.has(i.key)) };
}

/** Mark everything currently inside as seen; old keys that left the window are dropped so the list stays small. */
export function markSeen(area: WatchArea, items: AreaItem[]): WatchArea {
  return { ...area, seen: items.filter(i => inBbox(area.bbox, i.lat, i.lon)).map(i => i.key) };
}
