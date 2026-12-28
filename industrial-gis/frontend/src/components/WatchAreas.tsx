import { useEffect, useMemo, useRef, useState } from 'react';
import { fetchFeeds, fetchThermalSources } from '@/services/api';
import type { StateFeed, ThermalAlert } from '@/types/industrial';
import {
  activity, type AreaItem, type Bbox, loadAreas, MAX_AREAS, markSeen, newArea, parseBbox, saveAreas, type WatchArea,
} from './watchAreaStore';

interface Props {
  viewportBbox: string | null;
  alerts: ThermalAlert[];
  refreshKey: unknown;                          // changes when the site has new data
  onShow: (bbox: Bbox) => void;
  onOpenSource: (id: string) => void;
}

const BASE = `${import.meta.env.BASE_URL ?? '/'}data/`;
const muted = { fontSize: 12, color: 'var(--tt-text-muted)', margin: '2px 0', lineHeight: 1.35 } as const;
const linkBtn = { border: 'none', background: 'none', padding: 0, color: '#1d4ed8', cursor: 'pointer', fontSize: 12, fontFamily: 'inherit',
  textDecoration: 'underline' } as const;

export function WatchAreas({ viewportBbox, alerts, refreshKey, onShow, onOpenSource }: Props) {
  const [areas, setAreas] = useState<WatchArea[]>(() => loadAreas());
  const [fires, setFires] = useState<AreaItem[]>([]);
  const [feeds, setFeeds] = useState<StateFeed[]>([]);
  const [name, setName] = useState('');
  const [notify, setNotify] = useState(() => typeof Notification !== 'undefined' && Notification.permission === 'granted');
  const notified = useRef(new Set<string>());

  useEffect(() => {
    const c = new AbortController();
    fetchFeeds(c.signal).then(r => setFeeds(r.feeds)).catch(() => { /* feeds are optional */ });
    return () => c.abort();
  }, []);

  // new possible industrial or mine fires in the last 24 h, unfiltered by the map's class ticks
  useEffect(() => {
    const c = new AbortController();
    fetchThermalSources({ thermal_class: 'industrial_fire_candidate,mining_coal_fire', hours: 24 }, c.signal)
      .then(fc => setFires(fc.features.map(f => ({
        key: `source-${f.properties.source_id}`, kind: 'fire' as const, sourceId: f.properties.source_id,
        title: `${f.properties.thermal_label}${f.properties.site_within && f.properties.site_name ? ` - ${f.properties.site_name}` : ''}`,
        lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0],
      }))))
      .catch(() => { /* keep the last list */ });
    return () => c.abort();
  }, [refreshKey]);

  const items = useMemo<AreaItem[]>(() => [
    ...alerts.filter(a => a.status === 'open' && !a.is_test).map(a => ({
      key: `alert-${a.alert_id}`, kind: 'alert' as const, sourceId: a.source_id,
      title: `${a.severity.toUpperCase()} alert - ${a.site_name ?? 'unmapped location'}`, lat: a.lat, lon: a.lon,
    })),
    ...fires,
  ], [alerts, fires]);

  // a browser notification per new item, once per tab
  useEffect(() => {
    if (!notify || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    for (const area of areas) {
      for (const i of activity(area, items).fresh) {
        if (notified.current.has(i.key)) continue;
        notified.current.add(i.key);
        new Notification(`ThermoTrace - ${area.name}`, { body: i.title, tag: i.key });
      }
    }
  }, [areas, items, notify]);

  const update = (next: WatchArea[]) => { setAreas(next); saveAreas(next); };
  const bbox = parseBbox(viewportBbox);

  return (
    <div data-testid="watch-areas" style={{ maxWidth: 210 }}>
      <p style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.1em', color: 'var(--tt-text-muted)', margin: '8px 0 4px' }}>My areas</p>
      {areas.length === 0 && <p style={muted}>Save the area on screen to see what is new there each time you come back.</p>}
      {areas.map(area => {
        const act = activity(area, items);
        const alertsIn = act.items.filter(i => i.kind === 'alert').length;
        return (
          <div key={area.id} style={{ margin: '4px 0', padding: '5px 7px', borderRadius: 8, background: act.fresh.length ? '#fff7ed' : '#f8fafc',
            border: `1px solid ${act.fresh.length ? '#fdba74' : '#e2e8f0'}`, maxWidth: 210 }}>
            <div style={{ display: 'flex', gap: 6, alignItems: 'baseline' }}>
              <strong style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={area.name}>{area.name}</strong>
              {act.fresh.length > 0 && <span style={{ fontSize: 11, fontWeight: 700, color: '#9a3412' }}>{act.fresh.length} new</span>}
            </div>
            <p style={muted}>{alertsIn} open alert{alertsIn === 1 ? '' : 's'} · {act.items.length - alertsIn} new fire{act.items.length - alertsIn === 1 ? '' : 's'} (24 h)</p>
            {act.fresh.slice(0, 3).map(i => (
              <button key={i.key} style={{ ...linkBtn, display: 'block', textAlign: 'start' }} onClick={() => onOpenSource(i.sourceId)}>{i.title}</button>
            ))}
            <div style={{ display: 'flex', gap: 10, marginTop: 3 }}>
              <button style={linkBtn} onClick={() => onShow(area.bbox)}>Show</button>
              {act.fresh.length > 0 && <button style={linkBtn} onClick={() => update(areas.map(a => a.id === area.id ? markSeen(a, items) : a))}>Mark seen</button>}
              <button style={linkBtn} onClick={() => update(areas.filter(a => a.id !== area.id))} aria-label={`Stop watching ${area.name}`}>Remove</button>
            </div>
          </div>
        );
      })}
      {areas.length < MAX_AREAS && (
        <form style={{ display: 'flex', gap: 4, marginTop: 4 }}
              onSubmit={e => { e.preventDefault(); if (bbox) { update([...areas, newArea(name || `Area ${areas.length + 1}`, bbox, items)]); setName(''); } }}>
          <label htmlFor="watch-name" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>Area name</label>
          <input id="watch-name" value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Jamnagar refineries" maxLength={40}
                 style={{ width: 120, fontSize: 16, padding: '2px 5px', border: '1px solid #cbd5e1', borderRadius: 6 }} />
          <button type="submit" disabled={!bbox} style={{ fontSize: 12, padding: '2px 8px', borderRadius: 6, border: '1px solid #1d4ed8',
            background: '#1d4ed8', color: '#fff', cursor: bbox ? 'pointer' : 'default' }}>Watch this view</button>
        </form>
      )}
      {typeof Notification !== 'undefined' && areas.length > 0 && (
        <label style={{ display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer', marginTop: 4 }}>
          <input type="checkbox" checked={notify} onChange={async e => {
            if (!e.target.checked) { setNotify(false); return; }
            const p = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
            setNotify(p === 'granted');
          }} /> Browser notifications while this tab is open
        </label>
      )}
      {feeds.length > 0 && (
        <div style={{ marginTop: 6 }}>
          <label htmlFor="state-feed" style={{ fontSize: 12 }}>RSS feed for a state</label>
          <select id="state-feed" defaultValue="" style={{ display: 'block', fontSize: 12, maxWidth: 200, marginTop: 2 }}
                  onChange={e => { if (e.target.value) window.open(BASE + e.target.value, '_blank', 'noopener'); }}>
            <option value="" disabled>Pick a state…</option>
            {feeds.map(f => <option key={f.file} value={f.file}>{f.state} ({f.alerts} alert{f.alerts === 1 ? '' : 's'}, {f.items} item{f.items === 1 ? '' : 's'})</option>)}
          </select>
          <p style={muted}>Paste the feed link into any RSS reader, or a Slack or email RSS app, to get alerts when you are away.</p>
        </div>
      )}
    </div>
  );
}
