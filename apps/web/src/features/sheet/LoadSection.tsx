import type { MemberView } from '@bxvtt/shared/bxapi';
import { Accordion, Badge, ProgressBar } from '@/ui';
import { currentBandIndex, isOverloaded, readLoad } from '../town/overload';
import styles from './sheet.module.css';

const coins = (n: number) => n.toLocaleString('en-US');

/**
 * What the member carries against what the member can carry, from `MemberView.encumbrance`. It renders nothing
 * under no encumbrance, when the view states no limit, and for a stored game whose view has no `encumbrance`, so
 * the sheet never shows a number the engine didn't state.
 */
export function LoadSection({ member }: { member: MemberView }) {
  const load = readLoad(member);
  if (load === null) return null;
  const overloaded = isOverloaded(member);
  const detailed = load.mode === 'detailed';
  const current = currentBandIndex(load.bands, load.carried);
  return (
    <section className={styles.section} aria-labelledby="inv-load">
      <div className={styles.sectionHeader}>
        <h3 id="inv-load" className={styles.sectionTitle}>
          Encumbrance
        </h3>
        <span className={styles.itemActions}>
          {overloaded && <Badge tone="danger">Overloaded</Badge>}
          {load.mode === 'basic' && load.carryingTreasure && <Badge tone="info">Carrying treasure</Badge>}
        </span>
      </div>
      <p className={styles.loadLine}>
        {`${detailed ? 'Gear and treasure' : 'Treasure'}: ${coins(load.carried)} of ${coins(load.max)} coins`}
      </p>
      <ProgressBar
        label="Encumbrance"
        value={Math.min(load.carried, load.max)}
        max={load.max}
        tone={load.carried > load.max ? 'danger' : 'accent'}
      />
      {detailed && load.bands.length > 0 && (
        <Accordion
          items={[
            {
              value: 'bands',
              title: 'Movement by load',
              content: (
                <ul className={styles.bands}>
                  {load.bands.map((band, index) => (
                    <li
                      key={band.upToCoins}
                      className={styles.band}
                      aria-current={index === current ? 'true' : undefined}
                    >
                      <span>{`Up to ${coins(band.upToCoins)} coins`}</span>
                      <span className={styles.bandRate}>
                        {`${band.feet}′`}
                        {index === current && <Badge tone="neutral">Current</Badge>}
                      </span>
                    </li>
                  ))}
                </ul>
              ),
            },
          ]}
        />
      )}
    </section>
  );
}
