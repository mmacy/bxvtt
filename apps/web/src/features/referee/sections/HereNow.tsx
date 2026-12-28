/**
 * Here and now: the key for where the party stands. The encounter under way comes first, then the area's
 * description and key, the doors on its walls, and the level block: the level's notes and its wandering monster
 * table. On a first arrival the texts the players are reading come first, and the dungeon's notes sit above the
 * level block. In town it is the town's text, its notes, the hooks, the people, and the places.
 */
import { Travel } from '../wilderness/Travel';
import { levelLabel } from '@bxvtt/shared/text';
import { arrivalPlaces, useArrival } from '@/app';
import { ArrivalSheet, Badge, Banner, EmptyState, Icon, SectionLabel, Skeleton } from '@/ui';
import {
  doorsAround,
  namedPlaces,
  townPeople,
  type Adventure,
  type DungeonSpec,
  type LevelSpec,
  type PlayRecord,
} from '../model/adventure';
import { dungeonLabel, type LevelNames } from '../model/levelNames';
import type { RefereeData } from '../useReferee';
import { AreaDetails, DoorRow } from './AreaDetails';
import { useClampOpen } from './clampMemory';
import { EncounterNow } from './EncounterNow';
import { Hooks } from './Hooks';
import { LevelText } from './LevelText';
import { Companions, PeopleForHire } from './PeopleNow';
import { PlayerTextSlip, RefereeNotesBlock } from './TextMarks';
import { WanderingBlock } from './Wandering';
import styles from './sections.module.css';

/** The players' text and the referee's notes in town are clamped to this many lines, with "Show more". */
const TOWN_CLAMP_LINES = 8;

/** A level's notes, or its narration notes in their place, are clamped to this many lines on Now. */
const LEVEL_CLAMP_LINES = 4;

/** Each place's text for the players on the arrival sheet is clamped to this many lines, as the room's text is. */
const ARRIVAL_CLAMP_LINES = 8;

/** The dungeon's notes during an arrival at the dungeon are clamped to this many lines. */
const DUNGEON_CLAMP_LINES = 4;

/** The town's text for the players, clamped, with its open state kept while the party stays in town. */
function TownSlip({ text }: { text: string }) {
  const [open, setOpen] = useClampOpen('town');
  return (
    <PlayerTextSlip text={text} clampLines={TOWN_CLAMP_LINES} expanded={open} onExpandedChange={setOpen} />
  );
}

/** The town's notes for the referee, clamped, with their open state kept while the party stays in town. */
function TownNotes({ text }: { text: string }) {
  const [open, setOpen] = useClampOpen('town-notes');
  return (
    <RefereeNotesBlock
      text={text}
      marker={{ heading: 3 }}
      clampLines={TOWN_CLAMP_LINES}
      expanded={open}
      onExpandedChange={setOpen}
    />
  );
}

/** The places in town that the adventure names, each with its kind, and then the author's own lines about services. */
function TownServices({ town }: { town: Adventure['town'] }) {
  const places = namedPlaces(town);
  const lines = town.services.filter((service) => service.trim() !== '');
  if (places.length === 0 && lines.length === 0) return null;
  return (
    <section aria-label="Services" className={styles.form}>
      <SectionLabel level={3}>Services</SectionLabel>
      {places.length > 0 && (
        <ul className={styles.featureList}>
          {places.map((place, index) => (
            // Two places can share a name, so the list is keyed by position.
            <li key={index} className={styles.feature}>
              <div className={styles.rowHead}>
                <Icon name={place.icon} size={16} className={styles.rowIcon} />
                <span className={styles.rowTitle}>{place.name}</span>
                <Badge tone="neutral">{place.title}</Badge>
              </div>
              <PlayerTextSlip text={place.description} />
            </li>
          ))}
        </ul>
      )}
      {lines.length > 0 && (
        <ul className={styles.bullets}>
          {lines.map((line, index) => (
            <li key={index}>{line}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The people and things in town, each with what the players read and the referee's notes. */
function TownPeople({ town, record }: { town: Adventure['town']; record: PlayRecord }) {
  const people = townPeople(town);
  if (people.length === 0) return null;
  return (
    <section aria-label="People and places" className={styles.form}>
      <SectionLabel level={3}>People and places</SectionLabel>
      <ul className={styles.featureList}>
        {people.map((feature) => (
          <li key={feature.id} className={styles.feature}>
            <PlayerTextSlip text={record.featureTexts.get(`town:${feature.id}`) ?? feature.description} />
            <RefereeNotesBlock text={feature.referee_notes} marker="label" />
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * The level the party is on: its name, its notes, and its wandering monsters. The notes' open state lasts while the
 * party stays in its room or on its square.
 */
function LevelBlock({ level, dungeon, data }: { level: LevelSpec; dungeon: DungeonSpec; data: RefereeData }) {
  const label = levelLabel(level.name, level.number);
  const [open, setOpen] = useClampOpen('level-notes');
  return (
    <section aria-label={label} className={styles.levelBlock}>
      <SectionLabel level={3}>{label}</SectionLabel>
      <LevelText level={level} clampLines={LEVEL_CLAMP_LINES} expanded={open} onExpandedChange={setOpen} />
      <WanderingBlock level={level} dungeon={dungeon} data={data} showCounter />
    </section>
  );
}

/**
 * The texts the players are reading on a first arrival, the dungeon's and the level's, each under its place's name.
 * It is the sheet the players' scene panel shows, so the referee reads what the players read, for as long as the
 * server states the arrival. Nothing shows outside an arrival or for an arrival with no text.
 *
 * @param closeBelow - Whether a room's own text follows, which sits close under the sheet.
 */
function ArrivalNow({ closeBelow }: { closeBelow: boolean }) {
  const places = arrivalPlaces(useArrival());
  return (
    <ArrivalSheet
      places={places}
      form="dock"
      headingLevel={3}
      showSingleHeading
      clampLines={ARRIVAL_CLAMP_LINES}
      className={closeBelow ? styles.arrivalAbove : undefined}
    />
  );
}

/**
 * The dungeon's notes during an arrival at the dungeon, under the dungeon's name, directly above the level block.
 * Nothing shows when the arrival isn't at a dungeon or the dungeon has no notes.
 */
function DungeonBlock({ dungeon, names }: { dungeon: DungeonSpec; names: LevelNames }) {
  const arrival = useArrival();
  const [open, setOpen] = useClampOpen('dungeon-notes');
  const arrived = arrival?.dungeon;
  const notes = dungeon.referee_notes ?? '';
  if (!arrived || arrived.id !== dungeon.id || notes.trim() === '') return null;
  const name = dungeonLabel(names, dungeon.id);
  return (
    <section aria-label={name} className={styles.levelBlock}>
      <SectionLabel level={3}>{name}</SectionLabel>
      <RefereeNotesBlock
        text={notes}
        marker="none"
        clampLines={DUNGEON_CLAMP_LINES}
        expanded={open}
        onExpandedChange={setOpen}
      />
    </section>
  );
}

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
  const travel = state.journey && <Travel journey={state.journey} />;

  if (place.kind === 'town') {
    const town = adventure.setting?.towns.find((t) => t.id === state.journey?.town)?.town ?? adventure.town;
    // The status strip names the town and says the party is in it, so Now starts with the town's text.
    return (
      <div className={styles.section}>
        {travel}
        {encounter && <EncounterNow encounter={encounter} state={state} adventure={adventure} ctx={ctx} />}
        <TownSlip text={town.description} />
        {/* A save made before towns had notes can lack them. */}
        <TownNotes text={town.referee_notes ?? ''} />
        <Hooks hooks={adventure.hooks} inJournal={state.hooks_in_journal} />
        <PeopleForHire data={data} />
        <Companions data={data} />
        <TownPeople town={town} record={record} />
        <TownServices town={town} />
      </div>
    );
  }

  if (place.kind === 'wilderness') {
    return (
      <div className={styles.section}>
        {travel}
        {encounter && <EncounterNow encounter={encounter} state={state} adventure={adventure} ctx={ctx} />}
        <Companions data={data} />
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
          <EncounterNow encounter={encounter} state={state} adventure={adventure} ctx={ctx} />
        </section>
      )}

      {travel}
      {!area && <p className={styles.secondaryLine}>The party isn&apos;t in a keyed area.</p>}

      <ArrivalNow closeBelow={(area?.description ?? '').trim() !== ''} />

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
            <SectionLabel level={3}>Nearby doors</SectionLabel>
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

      <Companions data={data} waitingOnly />

      <DungeonBlock dungeon={dungeon} names={data.names} />
      <LevelBlock level={level} dungeon={dungeon} data={data} />
    </div>
  );
}
