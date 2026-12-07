/**
 * Here and now: the key for where the party stands. The encounter under way comes first, then the area's
 * description and key, the doors on its walls, and the level's guidance and wandering monster table.
 */
import { UNKEYED_PLACE_PHRASE } from '@/app';
import { Banner, EmptyState, Icon, SectionLabel, Skeleton } from '@/ui';
import { doorsAround } from '../model/adventure';
import type { RefereeData } from '../useReferee';
import { AreaDetails, DoorRow } from './AreaDetails';
import { EncounterNow } from './EncounterNow';
import { WanderingBlock } from './Wandering';
import styles from './sections.module.css';

/** The referee's view of where the party is now. */
export function HereNow({ data }: { data: RefereeData }) {
  const { state, adventure, record, place, here, ctx } = data;
  if (!state || !record || !place) return null;
  if (data.adventureError) {
    return (
      <Banner tone="danger" title="Couldn't load adventure key">
        {data.adventureError.detail}
      </Banner>
    );
  }
  if (!adventure) return <Skeleton lines={6} />;

  const encounter = state.encounter;

  if (place.kind === 'town') {
    const town = adventure.town;
    return (
      <div className={styles.section}>
        {encounter && <EncounterNow encounter={encounter} state={state} adventure={adventure} />}
        <header className={styles.placeHead}>
          <Icon name="town" size={20} className={styles.placeIcon} />
          <div>
            <h3 className={styles.placeName}>{town.name}</h3>
            <p className={styles.secondary}>The party is in town.</p>
          </div>
        </header>
        <p className={styles.description}>{town.description}</p>
        {town.services.length > 0 && (
          <section aria-label="Services">
            <SectionLabel level={4}>Services</SectionLabel>
            <ul className={styles.bullets}>
              {town.services.map((service) => (
                <li key={service}>{service}</li>
              ))}
            </ul>
          </section>
        )}
        {adventure.hooks.length > 0 && (
          <section aria-label="Hooks">
            <SectionLabel level={4}>Rumours and hooks</SectionLabel>
            <ul className={styles.bullets}>
              {adventure.hooks.map((hook) => (
                <li key={hook}>{hook}</li>
              ))}
            </ul>
          </section>
        )}
      </div>
    );
  }

  if (!here) {
    return <EmptyState icon="map" size="compact" title="Level not found in adventure key" />;
  }
  const { dungeon, level, area } = here;
  const cornerDoors = area ? [] : doorsAround(level, [[here.x, here.y]], record.doors, dungeon.id);

  return (
    <div className={styles.section}>
      {encounter && (
        <section className={styles.urgent} aria-label={state.battle ? 'Active battle' : 'Active encounter'}>
          <h3 className={styles.sectionTitle}>
            <Icon name="battle" size={16} /> {state.battle ? 'Battle' : 'Encounter'}
          </h3>
          <EncounterNow encounter={encounter} state={state} adventure={adventure} />
        </section>
      )}

      {!area && (
        <p className={styles.secondaryLine}>The party is {UNKEYED_PLACE_PHRASE}, outside any keyed area.</p>
      )}

      {area ? (
        <AreaDetails
          adventure={adventure}
          dungeonId={dungeon.id}
          level={level}
          area={area}
          record={record}
          ctx={ctx}
          data={data}
        />
      ) : (
        cornerDoors.length > 0 && (
          <section aria-label="Doors">
            <SectionLabel level={4}>Nearby doors</SectionLabel>
            <ul className={styles.doorList}>
              {cornerDoors.map((door) => (
                <DoorRow
                  key={door.key}
                  door={door}
                  dungeonId={dungeon.id}
                  levelNumber={level.number}
                  ctx={ctx}
                  adventure={adventure}
                />
              ))}
            </ul>
          </section>
        )
      )}

      <section aria-label="This level" className={styles.levelBlock}>
        <SectionLabel level={4}>Level {level.number}</SectionLabel>
        {level.guidance && <p className={styles.guidance}>{level.guidance}</p>}
        <WanderingBlock level={level} dungeon={dungeon} data={data} showCounter />
      </section>
    </div>
  );
}
