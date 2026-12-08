import { STATIC_DATA } from '@/services/staticApi';

/** "What's happening here?": public news about one heat source, from the news Worker (news-worker/worker.js). */
export const NEWS_URL = ((import.meta.env.VITE_NEWS_URL as string | undefined) || '').replace(/\/$/, '');

export interface NewsItem { title: string; link: string; date: string; source: string }
export interface NewsTry { step: number; label: string; place?: string; distance_km?: number | null; found?: number; error?: string }
export interface NewsResult {
  found: boolean;
  step?: number;
  label?: string;
  place?: string;
  distance_km?: number | null;
  items?: NewsItem[];
  at?: { town: string; district: string; state: string };
  tried: NewsTry[];
  next_step: number | null;
  window?: { from: string; to: string };
}

export interface NewsQuery { sourceId: string; lat: number; lon: number; name?: string | null; firstSeen: string; lastSeen: string }

const day = (iso: string) => new Date(iso).toISOString().slice(0, 10);

/** Window around the detections, at most the 45 days the Worker accepts. */
export function newsParams(q: NewsQuery, start = 1): URLSearchParams {
  const to = new Date(q.lastSeen);
  const from = new Date(Math.max(new Date(q.firstSeen).getTime(), to.getTime() - 44 * 86400e3));
  const p = new URLSearchParams({ lat: q.lat.toFixed(4), lon: q.lon.toFixed(4), from: day(from.toISOString()), to: day(to.toISOString()) });
  if (q.name) p.set('name', q.name);
  if (start > 1) p.set('start', String(start));
  return p;
}

export async function searchNews(q: NewsQuery, start = 1, signal?: AbortSignal): Promise<NewsResult> {
  // open alerts are searched ahead by the publishing job: answer from that file first
  if (STATIC_DATA && start === 1) {
    try {
      const r = await fetch(`${import.meta.env.BASE_URL ?? '/'}data/news/${encodeURIComponent(q.sourceId)}.json`, { signal });
      if (r.ok) return (await r.json()) as NewsResult;
    } catch { /* fall through to a live search */ }
  }
  const r = await fetch(`${NEWS_URL}/search?${newsParams(q, start)}`, { signal });
  if (!r.ok) throw new Error(`news search failed (HTTP ${r.status})`);
  return (await r.json()) as NewsResult;
}
