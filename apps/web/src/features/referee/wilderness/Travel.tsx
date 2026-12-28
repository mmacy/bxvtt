import type { Journey } from '@bxvtt/shared/bxapi';
import { formatClockReading } from '@bxvtt/shared/text';
import { useTableStore } from '@/app';
import { marchTime } from '@/hexmap';
import { Badge, SectionLabel } from '@/ui';
import styles from '../sections/sections.module.css';

export function Travel({ journey }: { journey: Journey }) {
  const startHour = useTableStore((s) => s.game?.start_hour ?? null);
  const { at, reckoned, day, check } = journey;
  const side = day?.veer === -1 ? 'Left' : day?.veer === 1 ? 'Right' : null;
  return (
    <section aria-label="Travel" className={styles.form}>
      <SectionLabel level={3}>Travel</SectionLabel>
      <div className={styles.rowActions}>
        The party · Hex {at}
        {reckoned != null && <Badge tone="referee">Lost</Badge>}
      </div>
      {reckoned != null && <div>Believed · Hex {reckoned}</div>}
      {side && <div>Course roll · {side}</div>}
      {day && <div>Time marched · {marchTime(day.marched)}</div>}
      <div>Marching days · {journey.days_marched ?? 0}</div>
      {journey.overmarched && <div>Forced march · Since the last full day of rest</div>}
      <div>Foraging rolls due · {journey.forages ?? 0}</div>
      {check?.due != null && <div>Encounter check · {formatClockReading(check.due, { startHour })}</div>}
    </section>
  );
}
