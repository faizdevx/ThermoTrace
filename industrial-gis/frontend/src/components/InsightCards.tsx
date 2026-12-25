import { useEffect, useState, type CSSProperties } from 'react';
import { fetchDigest, fetchThermalStatus, fetchValidation } from '@/services/api';
import { STATIC_DATA } from '@/services/staticApi';
import { changeTone, siteTypeLabel, type ChangeTone } from '@/components/insights';
import type { Digest, DigestSource, StateChange, Validation } from '@/types/industrial';

const card: CSSProperties = { background: 'rgba(255,255,255,0.92)', borderRadius: 14, padding: '14px 16px', boxShadow: '0 1px 4px rgba(15,23,42,0.08)' };
const h: CSSProperties = { margin: '0 0 8px', fontSize: 12, fontWeight: 700, letterSpacing: '0.09em', textTransform: 'uppercase', color: 'var(--tt-text-muted)' };
const muted: CSSProperties = { fontSize: 12, color: 'var(--tt-text-muted)', margin: 0 };
const FEED_URL = `${import.meta.env.BASE_URL ?? '/'}data/feed.xml`;

/** Load once on mount; the dashboard re-mounts when the user comes back to it. */
function useOnce<T>(load: (signal: AbortSignal) => Promise<T>): { data: T | null; failed: boolean } {
  const [state, setState] = useState<{ data: T | null; failed: boolean }>({ data: null, failed: false });
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal).then(data => setState({ data, failed: false }))
      .catch(() => { if (!controller.signal.aborted) setState({ data: null, failed: true }); });
    return () => controller.abort();
  }, [load]);
  return state;
}

function SourceLine({ s, onOpen, detail }: { s: DigestSource; onOpen?: (id: string) => void; detail: string }) {
  const type = siteTypeLabel(s.site_kind);
  const where = s.site_name ? `${s.site_name}${type ? ` (${type})` : ''}` : type ? `Unnamed ${type.toLowerCase()}` : 'Unmapped location';
  return (
    <li style={{ margin: '3px 0' }}>
      <button onClick={() => onOpen?.(s.source_id)} disabled={!onOpen}
        style={{ border: 'none', background: 'none', padding: 0, font: 'inherit', color: onOpen ? 'var(--tt-text-accent)' : 'inherit',
          cursor: onOpen ? 'pointer' : undefined, textAlign: 'start', textDecoration: onOpen ? 'underline' : undefined }}>
        {where}
      </button>
      <span style={{ color: 'var(--tt-text-muted)' }}>{s.state ? `, ${s.state}` : ''} · {detail}</span>
    </li>
  );
}

export function DigestCard({ onOpenSource }: { onOpenSource?: (id: string) => void }) {
  const { data, failed } = useOnce<Digest>(fetchDigest);
  return (
    <div style={card} data-testid="digest-card">
      <p style={h}>Daily digest{data?.date ? ` · ${data.date}` : ''}</p>
      {failed && <p style={muted}>The digest is not available right now.</p>}
      {!failed && !data && <p style={muted}>Loading…</p>}
      {data && (
        <>
          <p style={{ margin: '0 0 8px', fontSize: 14, fontWeight: 600, color: '#0f172a', lineHeight: 1.4 }}>{data.headline}</p>
          {!!data.new_fires?.length && (
            <>
              <p style={{ ...muted, fontWeight: 600 }}>New in the last {data.window_hours} hours</p>
              <ul style={{ margin: '2px 0 8px', paddingLeft: 18, fontSize: 12 }}>
                {data.new_fires.map(s => <SourceLine key={s.source_id} s={s} onOpen={onOpenSource} detail={`${s.label ?? ''} · ${(s.frp_max ?? 0).toFixed(0)} MW`} />)}
              </ul>
            </>
          )}
          {!!data.running_hot?.length && (
            <>
              <p style={{ ...muted, fontWeight: 600 }}>Running far above their own normal</p>
              <ul style={{ margin: '2px 0 8px', paddingLeft: 18, fontSize: 12 }}>
                {data.running_hot.map(s => <SourceLine key={s.source_id} s={s} onOpen={onOpenSource} detail={`${(s.frp_z ?? 0).toFixed(1)} sd above baseline`} />)}
              </ul>
            </>
          )}
          <p style={muted}>
            {data.new_alerts ?? 0} new alerts in this window · {data.open_alerts ?? 0} open
            {STATIC_DATA && <> · <a href={FEED_URL} style={{ color: 'var(--tt-text-accent)' }}>Subscribe (RSS)</a></>}
          </p>
        </>
      )}
    </div>
  );
}

const TONE: Record<ChangeTone, { color: string; word: string }> = {
  hotter: { color: '#b91c1c', word: 'hotter' }, usual: { color: '#64748b', word: 'as usual' },
  quieter: { color: '#0369a1', word: 'quieter' }, new: { color: '#7c3aed', word: 'new heat' },
};
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function ChangeCard() {
  const { data, failed } = useOnce(fetchThermalStatus);
  const change: StateChange | null | undefined = data?.summary?.state_change;
  const rows = change?.states ?? [];
  const max = Math.max(2, ...rows.map(r => r.ratio ?? 0));
  return (
    <div style={card} data-testid="change-card">
      <p style={h}>Compared with the same month last year</p>
      {failed && <p style={muted}>Not available right now.</p>}
      {!failed && data && !rows.length && <p style={muted}>Needs the 365-day baseline; it appears after the next update.</p>}
      {!!rows.length && (
        <>
          <p style={{ ...muted, marginBottom: 6 }}>
            Hot 1 km cell-days in the last {change!.days} days against {change!.month ? MONTHS[change!.month - 1] : 'this month'} of the baseline. 1× = as usual.
          </p>
          {rows.slice(0, 12).map(r => {
            const tone = TONE[changeTone(r)];
            return (
              <div key={r.state} style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '4px 0', fontSize: 12 }}>
                <span style={{ width: 118, flexShrink: 0, color: '#334155', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.state}</span>
                <span style={{ flex: 1, background: '#f1f5f9', borderRadius: 4, height: 12, position: 'relative' }}>
                  <span style={{ position: 'absolute', insetBlock: 0, insetInlineStart: 0, width: `${Math.min((r.ratio ?? max) / max, 1) * 100}%`, background: tone.color, borderRadius: 4, opacity: 0.8 }} />
                  <span style={{ position: 'absolute', insetBlock: -2, insetInlineStart: `${(1 / max) * 100}%`, width: 1, background: '#0f172a' }} title="1× = as usual" />
                </span>
                <span style={{ width: 96, textAlign: 'right', color: tone.color, fontVariantNumeric: 'tabular-nums' }}>
                  {r.ratio != null ? `${r.ratio.toFixed(1)}×` : `${r.observed} new`} {tone.word}
                </span>
              </div>
            );
          })}
          {rows.length > 12 && <p style={{ ...muted, marginTop: 4 }}>{rows.length - 12} more states in the API (/thermal/status).</p>}
        </>
      )}
    </div>
  );
}

const pct = (v: number | null | undefined) => (v == null ? 'n/a' : `${Math.round(v * 100)}%`);

export function ValidationCard() {
  const { data, failed } = useOnce<Validation>(fetchValidation);
  const ev = data?.evaluation;
  const rows: [string, string, string][] = data ? [
    ['Rules and trained model agree', pct(data.rule_model_agreement.share), `${data.rule_model_agreement.agree.toLocaleString()} of ${data.rule_model_agreement.compared.toLocaleString()} sources the model can judge`],
    ['Sources with a 365-day history here', pct(data.baseline_coverage.share), `${data.baseline_coverage.with_history.toLocaleString()} of ${data.sources.toLocaleString()}; the rest is new heat`],
    ...(ev?.blind ? [['Held-out score, thermal behaviour only', ev.blind.macro_f1.toFixed(2), `macro-F1 on ${ev.test_rows ?? '?'} units from ${ev.test_from ?? '?'} (honest lower bound)`] as [string, string, string]] : []),
    ...(ev?.incidents?.documented ? [['Documented fires seen by VIIRS', `${ev.incidents.with_detection}/${ev.incidents.documented}`, 'verified public incidents with a detection in their event window'] as [string, string, string]] : []),
    ...(data.news ? [['Open alerts with a news report', `${data.news.at_facility + data.news.nearby_only}/${data.news.open_alerts}`, `${data.news.at_facility} name the facility, ${data.news.nearby_only} only a nearby place`] as [string, string, string]] : []),
    ['Analyst-confirmed alerts', data.analyst.decided ? pct(data.analyst.precision) : 'none yet', data.analyst.decided ? `${data.analyst.confirmed} of ${data.analyst.decided} decided alerts` : 'needs Confirm / Reject decisions in the full app'],
  ] : [];
  return (
    <div style={card} data-testid="validation-card">
      <p style={h}>How reliable is this?</p>
      {failed && <p style={muted}>Not available right now.</p>}
      {!failed && !data && <p style={muted}>Loading…</p>}
      {data && (
        <>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
            <tbody>
              {rows.map(([k, v, sub]) => (
                <tr key={k} style={{ borderTop: '1px solid #f1f5f9' }}>
                  <td style={{ padding: '5px 0', color: '#334155' }}>{k}<div style={{ color: 'var(--tt-text-muted)' }}>{sub}</div></td>
                  <td style={{ padding: '5px 0', textAlign: 'right', fontWeight: 700, fontSize: 15, fontVariantNumeric: 'tabular-nums', verticalAlign: 'top' }}>{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul style={{ margin: '8px 0 0', paddingLeft: 18, ...muted, lineHeight: 1.45 }}>
            {data.caveats.map(c => <li key={c}>{c}</li>)}
          </ul>
        </>
      )}
    </div>
  );
}
