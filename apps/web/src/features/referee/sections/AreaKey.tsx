/**
 * The whole adventure key: every area on every level, searchable, each with its full key, a button that
 * centers the map on it, and a button that places the party there.
 */
import type { StockingRoom } from '@bxvtt/shared/protocol';
import { roomNameAfterKey } from '@bxvtt/shared/text';
import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  checksOff,
  useAdventureBook,
  useAdventureKeyRequest,
  useGameStocking,
  type GameStocking,
} from '@/app';
import { areaKeyLabel } from '@/map/model';
import {
  Accordion,
  Badge,
  Button,
  EmptyState,
  findTerms,
  foldText,
  matchesEveryTerm,
  SearchInput,
  SectionLabel,
  Skeleton,
  type FoldedText,
} from '@/ui';
import {
  allLevels,
  areaCenter,
  areaRef,
  featureRef,
  partyAreaRef,
  areaVisited,
  levelFeaturesOn,
  type Adventure,
  type AreaSpec,
  type DungeonSpec,
  type LevelSpec,
  type PlayRecord,
} from '../model/adventure';
import { encounterText } from '../model/describe';
import { keyLevelHeading } from '../model/levelNames';
import { CommandOutcome, useRefereeCommand } from '../RefereeCommand';
import { useCommandReason } from '../useCommandReason';
import type { RefereeData } from '../useReferee';
import { AreaDetails, ShowOnMapButton } from './AreaDetails';
import { ArrivalFollowUps } from './FollowUps';
import { LevelText, levelNotes } from './LevelText';
import { WanderingBlock } from './Wandering';
import { stockingBadges, type RowBadge } from './StockingBadges';
import { MarkedText, type FindTerms } from './TextMarks';
import styles from './sections.module.css';

/** Follows the level's heading or its muted line when the party is on the level (N-21). */
const PARTY_HERE = ' · the party is here';

/**
 * The section's accessible name: the heading and its muted line, joined (N-20). After the comma the line's "Level"
 * is lower case, so the name reads as a phrase: "The Drowned Belfry, level 3". The visible line is unchanged.
 */
function levelAria(heading: string, muted: string | null): string {
  return muted === null ? heading : `${heading}, ${muted.replace(/^Level /, 'level ')}`;
}

function stockingRoom(
  stocking: GameStocking | null,
  dungeonId: string,
  levelNumber: number,
  area: AreaSpec,
): StockingRoom | null {
  return stocking?.room(dungeonId, levelNumber, area.id) ?? null;
}

/** What the Key's find reads for an area, folded when the game changes so a keystroke folds nothing. */
interface FindEntry {
  /** The room's ID and name. A match here lists the room and marks its name, or for the ID alone marks nothing. */
  head: FoldedText;
  /**
   * What the room's opened key shows with marks: the text the players read, its referee notes, its monsters as the
   * key names them, its features' text and notes, and its example trap. Each part is on its own line, so no term
   * matches across two of them. A match here opens the room during a find.
   */
  body: FoldedText;
}

function findEntry(
  adventure: Adventure,
  record: PlayRecord | null,
  dungeonId: string,
  level: LevelSpec,
  area: AreaSpec,
  room: StockingRoom | null,
): FindEntry {
  const features = [...area.features, ...levelFeaturesOn(level, area.cells)];
  const body = [
    record?.areaTexts.get(areaRef(dungeonId, level.number, area.id)) ?? area.description,
    // A save from before referee notes on rooms can lack them.
    area.referee_notes ?? '',
    area.encounter ? encounterText(area.encounter, adventure) : '',
    ...features.flatMap((f) => [
      record?.featureTexts.get(featureRef(dungeonId, level.number, f.id)) ?? f.description,
      f.referee_notes,
    ]),
    room?.trap_example?.name ?? '',
  ].join('\n');
  return { head: foldText(`${area.id}\n${area.name}`), body: foldText(body) };
}

/**
 * The badges a room's row prints, in order, and the words the find matches them by, so the two can't differ. A
 * match on a badge needs no mark: the badge is the reason the room is listed.
 */
function rowBadges(
  record: PlayRecord,
  dungeonId: string,
  level: LevelSpec,
  area: AreaSpec,
  room: StockingRoom | null,
  isHere: boolean,
): RowBadge[] {
  const ref = areaRef(dungeonId, level.number, area.id);
  const badges: RowBadge[] = [];
  if (isHere) badges.push({ label: 'Party', tone: 'info' });
  if (area.encounter !== null && area.encounter !== undefined) {
    badges.push(
      record.resolvedEncounters.has(ref)
        ? { label: 'Cleared', tone: 'neutral' }
        : { label: 'Monsters', tone: 'danger' },
    );
  }
  if (area.features.some((f) => f.kind === 'treasure_cache') || Boolean(area.treasure))
    badges.push({ label: 'Treasure', tone: 'gold' });
  if (Boolean(area.trap) || area.features.some((f) => f.trap))
    badges.push({ label: 'Trap', tone: 'warning' });
  badges.push(...stockingBadges(room));
  return badges;
}

/**
 * A find that lists more rooms than this opens none of them itself. A broad find is a list to scan, and 12 closed rows
 * fill the dock at 1440 by 900.
 */
const FIND_OPENS_AT_MOST = 12;

/** The text that marks a room the party hasn't seen, after its badges. The find matches it as a badge. */
const UNVISITED = 'Unvisited';

function PlaceHereButton({
  dungeonId,
  level,
  area,
  data,
}: {
  dungeonId: string;
  level: LevelSpec;
  area: AreaSpec;
  data: RefereeData;
}) {
  const { run, busy, outcome, clear } = useRefereeCommand();
  const { available, reason } = useCommandReason('place_party');
  const [placed, setPlaced] = useState<{ wasInside: boolean } | null>(null);
  const [x, y] = areaCenter(area);
  return (
    <div className={styles.keyActions}>
      <div className={styles.rowActions}>
        <ShowOnMapButton dungeonId={dungeonId} levelNumber={level.number} area={area} />
        <Button
          size="sm"
          variant="ghost"
          icon="footprints"
          disabled={busy || !available}
          disabledReason={reason}
          onClick={async () => {
            setPlaced(null);
            const before = partyAreaRef(data.adventure, data.state);
            const ok = await run({
              command_type: 'place_party',
              location: {
                kind: 'dungeon',
                dungeon_id: dungeonId,
                level_number: level.number,
                position: [x, y],
                facing: 'north',
              },
            });
            if (ok) setPlaced({ wasInside: before === areaRef(dungeonId, level.number, area.id) });
          }}
        >
          Place party here
        </Button>
      </div>
      <CommandOutcome outcome={outcome} onDismiss={clear} />
      {placed && (
        <ArrivalFollowUps
          data={data}
          dungeonId={dungeonId}
          levelNumber={level.number}
          area={area}
          wasInside={placed.wasInside}
        />
      )}
    </div>
  );
}

/**
 * The level's closed block under its heading: its notes, or its narration notes when it has none, and its wandering
 * monster check and table. A level with checks off and text has the block with the text and then "No wandering
 * monsters on this level." A level with checks off and no text has no block.
 */
function LevelNotesBlock({
  level,
  dungeon,
  data,
}: {
  level: LevelSpec;
  dungeon: DungeonSpec;
  data: RefereeData;
}) {
  // A sample read from its file before any table plays it can lack `wandering`, and then it has no checks to show.
  const wandering: LevelSpec['wandering'] | undefined = level.wandering;
  const hasText = levelNotes(level) !== null;
  const hasChecks = wandering !== undefined && !checksOff(wandering);
  if (!hasText && !hasChecks) return null;
  const summary = !hasText
    ? 'Wandering monsters'
    : hasChecks
      ? 'Level notes and wandering monsters'
      : 'Level notes';
  return (
    <details className={styles.details}>
      <summary>{summary}</summary>
      <LevelText level={level} />
      <WanderingBlock level={level} dungeon={dungeon} data={data} showCounter={false} />
    </details>
  );
}

/** Every area of every level. */
export function AreaKey({ data }: { data: RefereeData }) {
  const { adventure, record, ctx, here } = data;
  const [query, setQuery] = useState('');
  const deferred = useDeferredValue(query);
  // The find's words, in one array while the query stays the same, so the marks aren't worked out again on each render.
  const terms: FindTerms = useMemo(() => {
    const words = deferred.split(/\s+/).filter((word) => word !== '');
    return words.length === 0 ? undefined : words;
  }, [deferred]);
  const termsKey = terms?.join(' ') ?? '';
  // The rooms the referee opened outside a find. A find leaves them alone, and clearing it shows them again.
  const [open, setOpen] = useState<string[]>(() => {
    const pending = useAdventureKeyRequest.getState().request;
    return pending === null ? [] : [`${pending.dungeonId}:${pending.levelNumber}:${pending.areaId}`];
  });
  // The rooms open during a find, once the referee opens or closes one, for the terms they did it under.
  const [findOpen, setFindOpen] = useState<{ terms: string; open: string[] } | null>(null);
  const levels = useMemo(() => (adventure ? allLevels(adventure) : []), [adventure]);
  const stocking = useGameStocking();

  // A request to show a room, such as from the adventure module, clears the find and opens the room. A request made
  // before the Key mounted is still pending, so the Key starts from it. Once the module has closed, the room's
  // heading takes focus, and the request is done only when it has.
  const keyRequest = useAdventureKeyRequest((s) => s.request);
  const keyRequestDone = useAdventureKeyRequest((s) => s.done);
  const bookOpen = useAdventureBook((s) => s.open);
  const requested =
    keyRequest === null ? null : `${keyRequest.dungeonId}:${keyRequest.levelNumber}:${keyRequest.areaId}`;
  const [seenRequest, setSeenRequest] = useState(keyRequest);
  if (keyRequest !== seenRequest) {
    setSeenRequest(keyRequest);
    if (requested !== null) {
      setQuery('');
      setFindOpen(null);
      if (!open.includes(requested)) setOpen([...open, requested]);
    }
  }
  useEffect(() => {
    if (requested === null || bookOpen) return;
    // The room's row appears once the panel shows the Key and the adventure has loaded, so look for it on each
    // frame for a while.
    let frame = 0;
    let tries = 0;
    const attempt = () => {
      const marker = Array.from(document.querySelectorAll<HTMLElement>('[data-area-key]')).find(
        (element) => element.dataset['areaKey'] === requested,
      );
      const trigger = marker?.closest('button');
      const visible =
        trigger !== null &&
        trigger !== undefined &&
        (typeof trigger.checkVisibility !== 'function' || trigger.checkVisibility());
      if (trigger && visible) {
        trigger.scrollIntoView({ block: 'start' });
        trigger.focus({ preventScroll: true });
        if (document.activeElement === trigger) {
          keyRequestDone();
          return;
        }
      }
      tries += 1;
      if (tries < 120) frame = requestAnimationFrame(attempt);
    };
    attempt();
    return () => cancelAnimationFrame(frame);
  }, [requested, bookOpen, keyRequest, keyRequestDone]);
  const entries = useMemo(() => {
    const byArea = new Map<string, FindEntry>();
    if (!adventure) return byArea;
    for (const { dungeon, level } of allLevels(adventure)) {
      for (const area of level.areas) {
        const room = stockingRoom(stocking, dungeon.id, level.number, area);
        byArea.set(
          `${dungeon.id}:${level.number}:${area.id}`,
          findEntry(adventure, record, dungeon.id, level, area, room),
        );
      }
    }
    return byArea;
  }, [adventure, record, stocking]);
  if (!adventure || !record) {
    return data.adventureError ? (
      <EmptyState
        icon="warning"
        size="compact"
        title="Couldn't load adventure"
        description={data.adventureError.detail}
      />
    ) : (
      <Skeleton lines={8} />
    );
  }
  // Every room of every level with its row, its find entry, and whether the find lists it and opens it. The find,
  // its marks, and the rooms it lists all use the kit's one matcher. A room listed for its name or a badge shows the
  // mark or the badge in its row, and a room listed for its body opens on the mark. A room's ID alone lists it with no
  // mark.
  const rows = levels.map(({ dungeon, level }) => {
    const partyHere = here?.dungeon.id === dungeon.id && here.level.number === level.number;
    const areas = level.areas.map((area, index) => {
      const value = `${dungeon.id}:${level.number}:${area.id}`;
      const isHere = partyHere && here.area?.id === area.id;
      const room = stockingRoom(stocking, dungeon.id, level.number, area);
      const badges = rowBadges(record, dungeon.id, level, area, room, isHere);
      const unvisited = !areaVisited(record, dungeon.id, level.number, area) && !isHere;
      const entry = entries.get(value);
      const words = [...badges.map((badge) => badge.label), ...(unvisited ? [UNVISITED] : [])].join('\n');
      const listed =
        terms === undefined ||
        terms.every(
          (term) =>
            (entry !== undefined &&
              (matchesEveryTerm(entry.head, [term]) || matchesEveryTerm(entry.body, [term]))) ||
            matchesEveryTerm(words, [term]),
        );
      const bodyMatch = terms !== undefined && entry !== undefined && findTerms(entry.body, terms).length > 0;
      return { area, value, label: areaKeyLabel(index), isHere, room, badges, unvisited, listed, bodyMatch };
    });
    return { dungeon, level, partyHere, areas: areas.filter((row) => row.listed) };
  });
  const total = rows.reduce((sum, { areas }) => sum + areas.length, 0);
  // While a find is active, the rooms open before it stay open while it lists them, and the rooms with a match in
  // their body open too, unless the find lists so many that it is a list to scan. Once the referee opens or closes a
  // room, their choice stands until the terms change.
  const listed = rows.flatMap(({ areas }) => areas);
  const findOwnOpen =
    listed.length > FIND_OPENS_AT_MOST ? [] : listed.filter((row) => row.bodyMatch).map((row) => row.value);
  const shownOpen =
    terms === undefined
      ? open
      : findOpen?.terms === termsKey
        ? findOpen.open
        : listed
            .map((row) => row.value)
            .filter((value) => open.includes(value) || findOwnOpen.includes(value));
  const changeOpen = (next: string[]) => {
    if (terms === undefined) setOpen(next);
    else setFindOpen({ terms: termsKey, open: next });
  };
  const stockedDungeon = stocking
    ? levels.find(({ dungeon }) => dungeon.id === stocking.stocking.dungeon_id)?.dungeon
    : undefined;
  return (
    <div className={styles.section}>
      <SearchInput
        value={query}
        onValueChange={setQuery}
        placeholder="Find in the key"
        aria-label="Find in the adventure key"
        clearLabel="Clear"
      />
      {total === 0 && <p className={styles.secondaryLine}>No matching areas.</p>}
      {stocking && stockedDungeon && (
        <p className={styles.secondaryLine}>Setting: {stocking.stocking.setting.name}</p>
      )}
      {rows.map(({ dungeon, level, partyHere, areas }) => {
        if (areas.length === 0) return null;
        const { heading, muted } = keyLevelHeading(data.names, {
          dungeonId: dungeon.id,
          levelNumber: level.number,
        });
        return (
          <section key={`${dungeon.id}:${level.number}`} aria-label={levelAria(heading, muted)}>
            <SectionLabel level={3}>
              {heading}
              {muted === null && partyHere ? PARTY_HERE : ''}
            </SectionLabel>
            {muted !== null && (
              <p className={styles.secondaryLine}>
                {muted}
                {partyHere ? PARTY_HERE : ''}
              </p>
            )}
            {deferred === '' && <LevelNotesBlock level={level} dungeon={dungeon} data={data} />}
            <Accordion
              type="multiple"
              value={shownOpen}
              onValueChange={changeOpen}
              items={areas.map(({ area, value, label, badges, unvisited }) => {
                const name = roomNameAfterKey(label, area.name);
                return {
                  value,
                  // The key label leads the name in the heading's own type, so a screen reader reads "5 Warden's
                  // office". A no-break space keeps the label on the line of the name's first word. A rolled room
                  // named only by the label shows the label alone, and one named by another key reads "2 Room 1-2".
                  title: (
                    <>
                      <span className={styles.keyLabel} data-area-key={value}>
                        {label}
                      </span>
                      {name !== null && (
                        <>
                          {'\u00a0'}
                          <MarkedText text={name} highlight={terms} />
                        </>
                      )}
                    </>
                  ),
                  meta: (
                    <span className={styles.metaRow}>
                      {badges.map((badge) => (
                        <Badge key={badge.label} tone={badge.tone}>
                          {badge.label}
                        </Badge>
                      ))}
                      {unvisited && <span className={styles.secondary}>{UNVISITED}</span>}
                    </span>
                  ),
                  content: shownOpen.includes(value) ? (
                    <div className={styles.areaKeyBody}>
                      <PlaceHereButton dungeonId={dungeon.id} level={level} area={area} data={data} />
                      <AreaDetails
                        adventure={adventure}
                        dungeonId={dungeon.id}
                        level={level}
                        area={area}
                        record={record}
                        ctx={ctx}
                        data={data}
                        stockingBadges={false}
                        surface="key"
                        highlight={terms}
                      />
                    </div>
                  ) : null,
                };
              })}
            />
          </section>
        );
      })}
    </div>
  );
}
