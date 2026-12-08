import { describe, expect, it } from 'vitest';
import { newsParams } from '@/services/newsApi';
import { newsWhere } from '@/components/NewsPanel';

const q = { sourceId: 's1', lat: 24.13012, lon: 78.18044, name: 'Bina Refinery', firstSeen: '2026-11-20T08:00:00Z', lastSeen: '2026-12-07T21:40:00Z' };

describe('news search', () => {
  it('sends place, facility and the detection window', () => {
    const p = newsParams(q);
    expect(Object.fromEntries(p)).toEqual({ lat: '24.1301', lon: '78.1804', from: '2026-11-20', to: '2026-12-07', name: 'Bina Refinery' });
    expect(newsParams({ ...q, name: null }, 3).get('start')).toBe('3');
    expect(newsParams({ ...q, name: null }).has('name')).toBe(false);
  });

  it('keeps the window inside the 45 days the Worker accepts', () => {
    const p = newsParams({ ...q, firstSeen: '2026-08-01T00:00:00Z' });
    expect(p.get('from')).toBe('2026-10-24');
  });

  it('says where the news was found', () => {
    expect(newsWhere({ found: true, label: 'nearby', place: 'Khurai', distance_km: 18, tried: [], next_step: null })).toBe('Nearby town: Khurai (18 km away)');
    expect(newsWhere({ found: true, label: 'exact facility', place: 'Bina Refinery', distance_km: 0, tried: [], next_step: 2 })).toBe('At this facility: Bina Refinery');
  });
});
