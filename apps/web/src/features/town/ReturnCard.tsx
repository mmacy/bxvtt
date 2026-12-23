import { formatClockReading } from '@bxvtt/shared/text';
import { useId, useState } from 'react';
import { PersonToken, useParty, usePlayerView } from '@/app';
import { Badge, Button, Card, Icon, SectionLabel } from '@/ui';
import { LevelGainRows } from '@/features/sheet';
import type { Homecoming, MemberGain } from './homecoming';
import { memberStatus } from './members';
import styles from './ReturnCard.module.css';

/** One member's experience. The badge of a member who gained a level opens what the level brought. */
function GainRow({ gain }: { gain: MemberGain }) {
  const [open, setOpen] = useState(false);
  const detailId = useId();
  return (
    <li className={styles.gain}>
      <div className={styles.gainLine}>
        <span aria-hidden="true">{gain.name}</span>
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
        <span className={styles.amount} aria-hidden="true">{`+${gain.gained}`}</span>
        <span className="visually-hidden">{`${gain.name} gains ${gain.gained} experience points.`}</span>
      </div>
      {open && gain.level !== null && (
        <div id={detailId}>
          <LevelGainRows gains={[gain.level]} />
        </div>
      )}
    </li>
  );
}

/**
 * What the party's return to town brought: the experience and where it came from, the levels, and the dead. It's the first
 * thing on the square until the reader closes it or the party sets out. A return that brought none of these has no card.
 * The checklist on the same page says who is hurt or has a condition, beside the way to the temple.
 */
export function ReturnCard({ homecoming, onClose }: { homecoming: Homecoming; onClose: () => void }) {
  const view = usePlayerView();
  const party = useParty();
  const titleId = useId();
  const { sources, gains, clockRounds, startHour } = homecoming;
  const fallen = party.filter((member) => memberStatus(member).dead);
  const rows = [
    ['From treasure', sources?.treasure ?? 0],
    ['From monsters', sources?.monsters ?? 0],
  ] as const;
  const earned = rows.filter(([, amount]) => amount > 0);
  const experience = earned.length > 0 || gains.length > 0;
  if (!experience && fallen.length === 0) return null;
  return (
    <section aria-labelledby={titleId} data-return-card="">
      <Card className={styles.card}>
        <div className={styles.head}>
          <div>
            {clockRounds !== null && (
              <p className={styles.time}>{formatClockReading(clockRounds, { startHour })}</p>
            )}
            <h2 id={titleId} className={styles.title}>{`Back in ${view?.town_name || 'town'}`}</h2>
          </div>
          <Button size="sm" variant="ghost" icon="close" onClick={onClose}>
            Close
          </Button>
        </div>
        {experience && (
          <div className={styles.part}>
            <SectionLabel>Experience</SectionLabel>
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
        {fallen.length > 0 && (
          <div className={styles.part}>
            <SectionLabel>Fallen</SectionLabel>
            <ul className={styles.list}>
              {fallen.map((member) => (
                <li key={member.id} className={styles.fallen}>
                  <PersonToken id={member.id} size={24} />
                  {member.name}
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>
    </section>
  );
}
