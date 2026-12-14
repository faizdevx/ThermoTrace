import { useEffect, useState } from 'react';
import { NEWS_URL, searchNews, type NewsQuery, type NewsResult } from '@/services/newsApi';

type State = { status: 'idle' } | { status: 'loading' } | { status: 'error'; message: string } | { status: 'done'; result: NewsResult };

const LEVEL: Record<string, string> = {
  'exact facility': 'At this facility', 'facility name': 'Facility mentioned', 'same town': 'Same town',
  district: 'Same district (industrial news)', nearby: 'Nearby town',
};

export function newsWhere(r: NewsResult): string {
  const level = LEVEL[r.label ?? ''] ?? r.label ?? '';
  return `${level}: ${r.place}${r.distance_km ? ` (${r.distance_km} km away)` : ''}`;
}

/** "What's happening here?": searches the news for this place and these dates, widening to nearby places when needed. */
export function NewsPanel({ query }: { query: NewsQuery }) {
  const [state, setState] = useState<State>({ status: 'idle' });
  useEffect(() => setState({ status: 'idle' }), [query.sourceId]);
  if (!NEWS_URL) return null;

  const run = (start = 1) => {
    setState({ status: 'loading' });
    searchNews(query, start)
      .then(result => setState({ status: 'done', result }))
      .catch(e => setState({ status: 'error', message: e instanceof Error ? e.message : String(e) }));
  };
  const btn: React.CSSProperties = { padding: '6px 12px', borderRadius: 8, border: '1px solid var(--tt-border-strong)', background: '#fff', cursor: 'pointer', fontSize: 12.5, fontWeight: 600 };

  return (
    <div data-testid="news-panel">
      {state.status === 'idle' && (
        <button onClick={() => run()} style={btn}>Search the news for this place and dates</button>
      )}
      {state.status === 'loading' && <span style={{ fontSize: 12.5, color: 'var(--tt-text-muted)' }}>Searching news: facility, town, district, then nearby towns…</span>}
      {state.status === 'error' && (
        <span style={{ fontSize: 12.5, color: 'var(--tt-text-danger)' }}>{state.message} <button onClick={() => run()} style={btn}>Retry</button></span>
      )}
      {state.status === 'done' && (() => {
        const r = state.result;
        const searched = r.tried.filter(t => t.place).map(t => `${t.place}${t.distance_km ? ` ${t.distance_km} km` : ''}${t.error ? ' (failed)' : t.found ? ' ✓' : ' ✗'}`);
        return (
          <div>
            {r.found ? (
              <>
                <p style={{ margin: '0 0 6px', fontSize: 12.5, fontWeight: 700, color: r.step && r.step <= 2 ? '#15803d' : '#b45309' }}>{newsWhere(r)}</p>
                <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 6 }}>
                  {(r.items ?? []).map(i => (
                    <li key={i.link} style={{ fontSize: 12.5, lineHeight: 1.4 }}>
                      <a href={i.link} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--tt-text-accent)' }}>{i.title}</a>
                      <span style={{ color: 'var(--tt-text-muted)' }}> · {i.source} · {new Date(i.date).toLocaleDateString()}</span>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p style={{ margin: 0, fontSize: 12.5, color: 'var(--tt-text-secondary)' }}>
                No news found{r.window ? ` for ${r.window.from} to ${r.window.to}` : ''} within 40 km. The satellite saw heat; there may be no public report yet.
              </p>
            )}
            {searched.length > 0 && <p style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--tt-text-muted)' }}>Searched: {searched.join(' · ')}</p>}
            <p style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--tt-text-muted)' }}>
              News reports are unverified leads, not confirmation. Source: Bing News (India edition).
            </p>
            {r.found && r.next_step && <button onClick={() => run(r.next_step!)} style={{ ...btn, marginTop: 6 }}>Search wider</button>}
          </div>
        );
      })()}
    </div>
  );
}
