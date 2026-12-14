import { Icon } from '@/components/Icon';
import { useMemo, useRef, useState } from 'react';
import { useNarrow } from '@/hooks/useNarrow';
import type { FacilityFeature, ThermalFeature } from '@/types/industrial';
import { prettyKind, searchFacilities, searchSources, type FacilityHit } from '@/components/facilityLookup';

interface Props {
  features: FacilityFeature[] | undefined;
  /** current heat sources: listed after the facilities */
  sources?: ThermalFeature[];
  loaded: boolean;
  onPick: (hit: FacilityHit) => void;
}

/** Find a plant, mine, refinery or flare by name, or a heat source by class, state or site, and fly the map to it. */
export function FacilitySearch({ features, sources, loaded, onPick }: Props) {
  const narrow = useNarrow();   // 16px on phones: iOS zooms the page into smaller inputs
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const hits = useMemo(() => [...searchFacilities(features, text, 6), ...searchSources(sources, text, 5)], [features, sources, text]);

  const pick = (h: FacilityHit) => {
    onPick(h);
    setText(h.name);
    setOpen(false);
  };

  return (
    <div ref={box} style={{ position: 'relative', flex: '1 1 220px', maxWidth: 420, minWidth: 140 }}
      onBlur={e => { if (!box.current?.contains(e.relatedTarget as Node | null)) setOpen(false); }}>
      <span style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: 'var(--tt-text-muted)', pointerEvents: 'none', display: 'flex' }}><Icon name="search" size={15} /></span>
      <input
        id="facility-search" type="search" role="combobox" aria-expanded={open && hits.length > 0} aria-controls="facility-hits"
        aria-activedescendant={open && hits[active] ? `facility-hit-${active}` : undefined}
        aria-label="Find a facility or heat source"
        placeholder={loaded ? 'Find a plant, refinery or heat source…' : 'Loading facilities…'}
        value={text} disabled={!loaded}
        onChange={e => { setText(e.target.value); setOpen(true); setActive(0); }}
        onFocus={() => setOpen(true)}
        onKeyDown={e => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setActive(a => Math.min(a + 1, hits.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(a - 1, 0)); }
          else if (e.key === 'Enter' && hits[active]) { e.preventDefault(); pick(hits[active]); }
          else if (e.key === 'Escape') setOpen(false);
        }}
        style={{ width: '100%', boxSizing: 'border-box', padding: '8px 12px 8px 34px', borderRadius: 99, border: '1px solid var(--tt-border-strong)',
          background: 'var(--tt-surface-subtle)', fontSize: narrow ? 16 : 13, fontFamily: 'inherit' }}
      />
      {open && text.trim().length >= 2 && (
        <ul id="facility-hits" role="listbox" style={{ position: 'absolute', top: 'calc(100% + 4px)', left: 0, right: 0, zIndex: 1200,
          margin: 0, padding: 4, listStyle: 'none', background: '#fff', borderRadius: 12, boxShadow: '0 8px 28px rgba(15,23,42,0.18)',
          maxHeight: 320, overflowY: 'auto', overscrollBehavior: 'contain' }}>
          {hits.length === 0 && <li style={{ padding: '8px 10px', fontSize: 12, color: 'var(--tt-text-muted)' }}>No facility or heat source matches. Try a plant name, a state or a class such as “crop”.</li>}
          {hits.map((h, i) => (
            <li key={h.id} id={`facility-hit-${i}`} role="option" aria-selected={i === active} tabIndex={-1}
              onMouseDown={e => { e.preventDefault(); pick(h); }} onMouseEnter={() => setActive(i)}
              style={{ padding: '7px 10px', borderRadius: 8, cursor: 'pointer', fontSize: 13, background: i === active ? '#e0f2fe' : 'transparent' }}>
              <div style={{ fontWeight: 600, color: 'var(--tt-text)' }}>{h.name}</div>
              <div style={{ fontSize: 12, color: 'var(--tt-text-muted)' }}>{h.sourceId ? `Heat source · ${h.kind}` : prettyKind(h.kind)}</div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
