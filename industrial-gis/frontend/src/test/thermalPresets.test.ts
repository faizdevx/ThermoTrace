import { describe, expect, it } from 'vitest';
import { loadView, PRESETS } from '@/hooks/useThermal';

const store = (v: string | null) => ({ getItem: () => v });

describe('thermal quick views', () => {
  it('opens on "today" for a first visit or unreadable storage', () => {
    expect(loadView(store(null))).toEqual(PRESETS[0].view);
    expect(loadView(store('{oops'))).toEqual(PRESETS[0].view);
    expect(loadView(store(JSON.stringify({ windowIdx: 9, hidden: [] })))).toEqual(PRESETS[0].view);
  });

  it('brings back the view the visitor left', () => {
    const v = { windowIdx: 2, hidden: [], alertsOnly: true, minFrp: 10 };
    expect(loadView(store(JSON.stringify(v)))).toEqual(v);
  });

  it('has an everything view that hides nothing over the whole window', () => {
    const all = PRESETS.find(p => p.id === 'everything')!.view;
    expect(all.hidden).toEqual([]);
    expect(all.windowIdx).toBe(2);
  });
});
