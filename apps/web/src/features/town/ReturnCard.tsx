import { formatClockReading } from '@bxvtt/shared/text';
import { useId, useState } from 'react';
import { PersonToken, useCompany, usePlayerView } from '@/app';
import { Badge, Button, Card, Icon, SectionLabel, TokenPortrait } from '@/ui';
import { LevelGainRows, levelGainDetail } from '@/features/sheet';
import type { Homecoming, MemberGain } from './homecoming';
import styles from './ReturnCard.module.css';

/** One member's experience. The badge of a member who gained a level opens what the level brought. */
function GainRow({ gain }: { gain: MemberGain }) {
  const [open, setOpen] = useState(false);
  const detailId = useId();
  return (
    <li className={styles.gain}>
      <div className={styles.gainLine}>
        <span>{gain.name}</span>
        {gain.level !== null && (
          <button
            type="button"
            className={styles.level}
            aria-expanded={open}
            aria-controls={open ? detailId : undefined}
            aria-label={`Level ${gain.level.levelAfter}, ${gain.name}`}
            onClick={() => setOpen((value) => !value)}
          >
            <Badge tone="gold">{`Level ${gain.level.levelAfter}`}</Badge>
            <Icon name={open ? 'chevron-up' : 'chevron-down'} size={14} />
          </button>
        )}
        <span className={styles.amount}>{`+${gain.gained}`}</span>
      </div>
      {open && gain.level !== null && (
        <div id={detailId} className={styles.levelDetail}>
          {/* The row has the name and the level already. A class that a normal human took isn't on it. */}
          {gain.level.becomes === null ? levelGainDetail(gain.level) : <LevelGainRows gains={[gain.level]} />}
        </div>
      )}
    </li>
  );
}

/**
 * What the party's return to town brought: the experience and where it came from, the levels, and who was dead on arrival.
 * It's the first thing on the square until the reader closes it or the party sets out. A return that brought none of these
 * has no card. The checklist on the same page says who is hurt or has a condition, beside the way to the temple.
 */
export function ReturnCard({ homecoming, onClose }: { homecoming: Homecoming; onClose: () => void }) {
  const view = usePlayerView();
  const company = useCompany();
  const titleId = useId();
  const { sources, gains, arrived, clockRounds, startHour, dead } = homecoming;
  const rows = [
    ['From treasure', sources?.treasure ?? 0],
    ['From monsters', sources?.monsters ?? 0],
  ] as const;
  const earned = rows.filter(([, amount]) => amount > 0);
  const experience = earned.length > 0 || gains.length > 0;
  if (!experience && dead.length === 0) return null;
  return (
    <section aria-labelledby={titleId} data-return-card="">
      <Card className={styles.card}>
        <div className={styles.head}>
          <div>
            {clockRounds !== null && (
              <p className={styles.time}>{formatClockReading(clockRounds, { startHour })}</p>
            )}
            <h2 id={titleId} className={styles.title}>
              {arrived
                ? `${view?.travel == null ? 'Back in' : 'In'} ${view?.town_name || 'town'}`
                : 'Expedition experience'}
            </h2>
          </div>
          <Button size="sm" variant="ghost" icon="close" onClick={onClose}>
            Close
          </Button>
        </div>
        {experience && (
          <div className={styles.part}>
            {arrived && <SectionLabel>Experience</SectionLabel>}
            <dl className={styles.sources}>
              {earned.map(([label, amount]) => (
                <div key={label} className={styles.source}>
                  <dt>{label}</dt>
                  <dd className={styles.amount}>{amount.toLocaleString('en-US')}</dd>
                </div>
              ))}
            </dl>
            <ul className={styles.list}>
              {gains.map((gain) => (
                <GainRow key={gain.memberId} gain={gain} />
              ))}
            </ul>
          </div>
        )}
        {dead.length > 0 && (
          <div className={styles.part}>
            <SectionLabel>Dead on arrival</SectionLabel>
            <ul className={styles.list}>
              {dead.map(({ id, name }) => (
                <li key={id} className={styles.dead}>
                  {company.some((person) => person.id === id) ? (
                    <PersonToken id={id} size={24} />
                  ) : (
                    <TokenPortrait name={name} size={24} decorative />
                  )}
                  {name}
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>
    </section>
  );
}
