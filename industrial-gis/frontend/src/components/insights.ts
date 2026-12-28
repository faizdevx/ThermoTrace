import type { StateChangeRow, ThermalProperties } from '@/types/industrial';

const SITE_TYPES: Record<string, string> = {
  gas_flare: 'Gas flare', mining_quarry: 'Mine or quarry', power_thermal: 'Thermal power plant',
  refinery_petrochem: 'Refinery / petrochemical', steel_metal: 'Steel or metal works', cement: 'Cement plant',
  brick_kiln: 'Brick kiln', landfill: 'Landfill', chemical_fertilizer: 'Chemical or fertiliser plant', factory_generic: 'Factory',
};

type RoutineProps = Pick<ThermalProperties, 'alert_level' | 'baseline_known' | 'baseline_active_fraction' | 'frp_z'>;

/** Heat that is normal for this spot: the 365-day baseline saw it on at least 1 day in 5 and today is within 2 sd of usual,
 * with no alert. Flares, furnaces and kilns are routine most days; they turn colourful again when they spike. */
export function isRoutine(p: RoutineProps): boolean {
  return !p.alert_level && !!p.baseline_known && (p.baseline_active_fraction ?? 0) >= ROUTINE_FRACTION && (p.frp_z ?? 0) < ROUTINE_Z;
}
export const ROUTINE_FRACTION = 0.2;
export const ROUTINE_Z = 2;
export const ROUTINE_COLOR = '#94a3b8';

/** Human name of a facility kind from the merged facility database. */
export function siteTypeLabel(kind: string | null | undefined): string | null {
  if (!kind) return null;
  return SITE_TYPES[kind] ?? kind.replace(/_/g, ' ');
}

type AlertProps = Pick<ThermalProperties, 'alert_level' | 'thermal_class' | 'n_days' | 'frp_max' | 'site_kind' | 'site_within'
  | 'frp_z' | 'frp_today' | 'baseline_known' | 'model_class' | 'model_probability'>;

function levelRule(frp: number, critical: boolean): string {
  if (critical && frp >= 100) return 'critical because the peak is 100 MW or more';
  if (frp >= 40) return 'high because the peak is 40 MW or more';
  return 'watch level (peak under 40 MW)';
}

/** The concrete conditions behind a source's alert, in the order the rules check them (classifier.alert_for). */
export function alertExplanation(p: AlertProps): string[] {
  if (!p.alert_level) return [];
  const where = p.site_within ? (siteTypeLabel(p.site_kind) ?? 'facility').toLowerCase() : 'location';
  const days = `${p.n_days} day${p.n_days === 1 ? '' : 's'}`;
  const lines: string[] = [];
  if (p.thermal_class === 'industrial_fire_candidate') {
    lines.push(`New or short-lived heat at a mapped ${where} (seen on ${days})`);
    lines.push(`Detected in the last 24 hours with a peak of ${p.frp_max.toFixed(0)} MW (the rule needs at least 8 MW)`);
    lines.push(`Level: ${levelRule(p.frp_max, true)}`);
  } else if (p.thermal_class === 'mining_coal_fire' && p.n_days <= 2) {
    lines.push(`New heat at a mine or coalfield (seen on ${days})`);
    lines.push(`Detected in the last 24 hours with a peak of ${p.frp_max.toFixed(0)} MW (the rule needs at least 8 MW)`);
    lines.push(`Level: ${levelRule(p.frp_max, false)}`);
  } else {
    lines.push(`Power spike at a long-running source: its recent peak is at least 3 times its own average and 30 MW or more`);
  }
  if (p.frp_z != null && p.frp_z >= 2) {
    lines.push(`${p.frp_today != null ? `${p.frp_today.toFixed(1)} MW on its latest day, ` : ''}${p.frp_z.toFixed(1)} standard deviations above its 365-day baseline`);
  } else if (p.baseline_known === false) {
    lines.push('Never detected at this place in the last 365 days');
  }
  if (p.model_class && p.model_probability != null) {
    lines.push(`Trained model second opinion: ${p.model_class.replace(/_/g, ' ')} (${Math.round(p.model_probability * 100)}%)`);
  }
  return lines;
}

export type ChangeTone = 'hotter' | 'usual' | 'quieter' | 'new';

/** How a state's last 7 days compare with the same month of the baseline. */
export function changeTone(r: StateChangeRow): ChangeTone {
  if (r.ratio == null) return 'new';
  if (r.ratio >= 1.5) return 'hotter';
  if (r.ratio <= 0.67) return 'quieter';
  return 'usual';
}
