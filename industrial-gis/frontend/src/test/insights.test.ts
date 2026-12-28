import { describe, expect, it } from 'vitest';
import { alertExplanation, changeTone, isRoutine, siteTypeLabel } from '@/components/insights';

const base = {
  alert_level: 'high' as const, thermal_class: 'industrial_fire_candidate' as const, n_days: 1, frp_max: 62,
  site_kind: 'refinery_petrochem', site_within: true, frp_z: null, frp_today: null, baseline_known: true,
  model_class: null, model_probability: null,
};

describe('siteTypeLabel', () => {
  it('names known kinds and falls back to the raw kind', () => {
    expect(siteTypeLabel('gas_flare')).toBe('Gas flare');
    expect(siteTypeLabel('salt_pan')).toBe('salt pan');
    expect(siteTypeLabel(null)).toBeNull();
  });
});

describe('alertExplanation', () => {
  it('is empty without an alert', () => {
    expect(alertExplanation({ ...base, alert_level: null })).toEqual([]);
  });

  it('spells out the fire-candidate rule and the level threshold', () => {
    const lines = alertExplanation(base);
    expect(lines[0]).toBe('New or short-lived heat at a mapped refinery / petrochemical (seen on 1 day)');
    expect(lines[1]).toContain('peak of 62 MW');
    expect(lines[2]).toBe('Level: high because the peak is 40 MW or more');
  });

  it('adds the baseline deviation and the model opinion when present', () => {
    const lines = alertExplanation({ ...base, frp_max: 130, alert_level: 'critical', frp_z: 4.2, frp_today: 88.1,
      model_class: 'industrial_persistent', model_probability: 0.91 });
    expect(lines).toContain('Level: critical because the peak is 100 MW or more');
    expect(lines).toContain('88.1 MW on its latest day, 4.2 standard deviations above its 365-day baseline');
    expect(lines[lines.length - 1]).toBe('Trained model second opinion: industrial persistent (91%)');
  });

  it('explains new heat at a mine and a spike at a persistent source', () => {
    expect(alertExplanation({ ...base, thermal_class: 'mining_coal_fire', site_kind: 'mining_quarry', frp_max: 20, alert_level: 'watch',
      baseline_known: false })).toEqual([
      'New heat at a mine or coalfield (seen on 1 day)',
      'Detected in the last 24 hours with a peak of 20 MW (the rule needs at least 8 MW)',
      'Level: watch level (peak under 40 MW)',
      'Never detected at this place in the last 365 days',
    ]);
    expect(alertExplanation({ ...base, thermal_class: 'industrial_persistent', n_days: 6 })[0]).toContain('Power spike');
  });
});

describe('changeTone', () => {
  it('bands the ratio against the same month last year', () => {
    expect(changeTone({ state: 'A', observed: 30, expected: 10, ratio: 3 })).toBe('hotter');
    expect(changeTone({ state: 'A', observed: 10, expected: 10, ratio: 1 })).toBe('usual');
    expect(changeTone({ state: 'A', observed: 2, expected: 10, ratio: 0.2 })).toBe('quieter');
    expect(changeTone({ state: 'A', observed: 9, expected: 1, ratio: null })).toBe('new');
  });
});

describe('isRoutine', () => {
  const base = { alert_level: null, baseline_known: true, baseline_active_fraction: 0.5, frp_z: 0.4 };
  it('marks frequent heat at its usual level as routine', () => { expect(isRoutine(base)).toBe(true); });
  it('keeps spikes, alerts, rare spots and unknown history colourful', () => {
    expect(isRoutine({ ...base, frp_z: 3 })).toBe(false);
    expect(isRoutine({ ...base, alert_level: 'watch' })).toBe(false);
    expect(isRoutine({ ...base, baseline_active_fraction: 0.05 })).toBe(false);
    expect(isRoutine({ ...base, baseline_known: false })).toBe(false);
  });
});
