/**
 * The referee's key for one area: what the adventure wrote (description, monsters, treasure, traps, features,
 * doors, and ways out) beside what play has recorded (encounter resolved, trap found or sprung, cache emptied,
 * door opened).
 */
import {
  capitalizeFirst,
  directionLabel,
  formatCoins,
  formatElapsed,
  formatGameClock,
  itemList,
  roomName,
  stripArticle,
  TRANSITION_KIND_LABELS,
  type TextContext,
} from '@bxvtt/shared/text';
import { useMemo, useState } from 'react';
import { useGameStocking, useMapBus, type GameCommand } from '@/app';
import {
  Badge,
  type BadgeTone,
  breakpoints,
  Button,
  Checkbox,
  cx,
  Icon,
  SectionLabel,
  SegmentedControl,
  useCloseDock,
  useMediaQuery,
} from '@/ui';
import {
  areaAt,
  areaCenter,
  findLevel,
  areaRef,
  doorNow,
  doorsAround,
  featureRef,
  levelFeaturesOn,
  transitionsOn,
  trapBelief,
  trapState,
  trapStatus,
  transitionRef,
  type Adventure,
  type AreaSpec,
  type DoorFacts,
  type FeatureSpec,
  type LevelSpec,
  type PlayRecord,
  type TrapSpec,
  type TrapState,
  type TrapStatus,
  type TransitionSpec,
} from '../model/adventure';
import {
  clauseRich,
  conditionRich,
  encounterTags,
  encounterText,
  trapText,
  trapTriggerText,
} from '../model/describe';
import { levelNamesOf, wayOutPlace, type LevelNames } from '../model/levelNames';
import { IdMark } from '../details';
import { CommandOutcome, useRefereeCommand } from '../RefereeCommand';
import type { RefereeData } from '../useReferee';
import { RunTriggerButton, SpawnKeyedButton } from './FollowUps';
import { useButtons } from './formParts';
import { RichText } from './RichText';
import { StockingBadges } from './StockingBadges';
import { useClampOpen } from './clampMemory';
import { MarkedText, PlayerTextSlip, RefereeNotesBlock, type FindTerms } from './TextMarks';
import styles from './sections.module.css';
import { useShowMap } from '../book/pane';

const TRAP_BADGE: Record<TrapStatus, { label: string; tone: BadgeTone }> = {
  hidden: { label: 'Not found', tone: 'neutral' },
  found: { label: 'Found', tone: 'warning' },
  sprung: { label: 'Sprung', tone: 'danger' },
  removed: { label: 'Disarmed', tone: 'success' },
};

/** Which trap a referee's ruling names: a room trap by its area, or a treasure trap by its cache. */
type TrapTarget = { area_id: string } | { feature_id: string };

const TRAP_STATES: Array<{ value: TrapState; label: string }> = [
  { value: 'armed', label: 'Armed' },
  { value: 'disarmed', label: 'Disarmed' },
  { value: 'sprung', label: 'Sprung' },
];

function TrapBlock({
  trap,
  title,
  name,
  dungeonId,
  levelNumber,
  target,
  record,
  trapRef,
  highlight,
}: {
  trap: TrapSpec;
  title: string;
  /** The trap's name in the state control and the checkbox, so both name the same trap. */
  name: string;
  dungeonId: string;
  levelNumber: number;
  target: TrapTarget;
  record: PlayRecord;
  trapRef: string;
  /** The terms of the Key's find, marked in the example trap's name. */
  highlight?: FindTerms;
}) {
  const status = trapStatus(record, trapRef);
  const state = trapState(record, trapRef);
  const badge = TRAP_BADGE[status];
  const { run, busy, outcome, clear } = useRefereeCommand();
  // The SRD's example for a rolled trap room, which only the referee's stocking holds.
  const example =
    useGameStocking()?.room(dungeonId, levelNumber, 'area_id' in target ? target.area_id : '')
      ?.trap_example ?? null;
  // A thumb needs the taller segments in the dock drawer.
  const phone = useMediaQuery(`(max-width: ${breakpoints.phone - 1}px)`);
  // Whether the party sees the next ruling. It goes back to seen after each ruling.
  const [witnessed, setWitnessed] = useState(true);
  // What the party last saw, in the words of the control, while it differs from what the control shows.
  const believed = trapBelief(record, trapRef);
  const stale = believed !== null && believed !== state;
  return (
    <div className={styles.trap}>
      <div className={styles.rowHead}>
        <Icon name="trap" size={16} className={styles.trapIcon} />
        <span className={styles.rowTitle}>{title}</span>
        <Badge tone={badge.tone}>{badge.label}</Badge>
      </div>
      <p className={styles.prose}>{trapTriggerText(trap)}</p>
      <p className={styles.prose}>{trapText(trap)}</p>
      {example && (
        <p className={styles.secondaryLine}>
          Example trap: <MarkedText text={example.name} highlight={highlight} />
        </p>
      )}
      <SegmentedControl
        size={phone ? 'md' : 'sm'}
        aria-label={`Trap state: ${name}`}
        value={state}
        busy={busy}
        onValueChange={(next) =>
          void run({
            command_type: 'set_trap_state',
            dungeon_id: dungeonId,
            level_number: levelNumber,
            ...target,
            state: next,
            witnessed,
          }).then((ok) => {
            if (ok) setWitnessed(true);
          })
        }
        options={TRAP_STATES}
      />
      <Checkbox
        label="The party sees it"
        aria-label={`The party sees it: ${name}`}
        checked={witnessed}
        onCheckedChange={setWitnessed}
      />
      {stale && <p className={styles.secondaryLine}>The party last saw it {believed}.</p>}
      {witnessed && status !== 'hidden' && state !== 'armed' && (
        <p className={styles.secondaryLine}>Arming it again makes the party forget they found it.</p>
      )}
      <CommandOutcome outcome={outcome} onDismiss={clear} />
    </div>
  );
}

/**
 * A hidden cache's or way's state: whether the party has found it, and the button that sets it found or hides it
 * again. The party's map and scene follow at once, with no line for the players.
 */
function HiddenControl({
  found,
  reveal,
  hide,
  change,
}: {
  found: boolean;
  /** What **Reveal** does, as a tooltip. */
  reveal: string;
  /** What **Hide** does, as a tooltip. */
  hide: string;
  /** The command that sets the thing found or hidden. */
  change: (found: boolean) => GameCommand;
}) {
  const { run, busy, outcome, clear } = useRefereeCommand();
  return (
    <div className={styles.keyActions}>
      <div className={styles.rowActions}>
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          tooltip={found ? hide : reveal}
          onClick={() => void run(change(!found))}
        >
          {found ? 'Hide' : 'Reveal'}
        </Button>
      </div>
      <CommandOutcome outcome={outcome} onDismiss={clear} />
    </div>
  );
}

/** The badge for a hidden cache or way: **Hidden** until the party finds it, then **Hidden, found**. */
function HiddenBadge({ found }: { found: boolean }) {
  return found ? <Badge tone="info">Hidden, found</Badge> : <Badge tone="referee">Hidden</Badge>;
}

function cacheContents(feature: FeatureSpec, ctx: TextContext): string[] {
  const lines: string[] = [];
  const coins = formatCoins(feature.coins, 'long');
  if (coins !== 'no coins') lines.push(capitalizeFirst(coins));
  const items = itemList([...feature.item_ids, ...feature.magic_item_ids], ctx);
  lines.push(...items.map((entry) => capitalizeFirst(stripArticle(entry).replace(/^suit of /i, ''))));
  for (const valuable of feature.valuables) lines.push(`${valuable.name} (${valuable.value_gp} gp)`);
  return lines;
}

/**
 * A treasure trap's name in its controls' accessible names. A treasure has no name, so with two or more treasures
 * in the room the trap takes the treasure's place among them, in the order of the **Treasure** rows.
 */
function treasureTrapName(features: FeatureSpec[], feature: FeatureSpec): string {
  const caches = features.filter((entry) => entry.kind === 'treasure_cache');
  if (caches.length < 2) return 'Treasure trap';
  return `Trap on treasure ${caches.indexOf(feature) + 1}`;
}

function FeatureBlock({
  feature,
  trapName,
  dungeonId,
  levelNumber,
  record,
  ctx,
  look,
}: {
  feature: FeatureSpec;
  /** The name of the feature's trap in its controls' accessible names. */
  trapName: string;
  dungeonId: string;
  levelNumber: number;
  record: PlayRecord;
  ctx: TextContext;
  look: TextLook;
}) {
  const ref = featureRef(dungeonId, levelNumber, feature.id);
  const isCache = feature.kind === 'treasure_cache';
  const emptied = record.emptiedCaches.has(ref);
  const hidden = isCache && feature.hidden;
  const foundHidden = record.foundCaches.has(ref);
  const trick = feature.kind === 'construction_trick';
  const contents = isCache ? cacheContents(feature, ctx) : [];
  return (
    <li className={styles.feature}>
      <div className={styles.rowHead}>
        <Icon name={isCache ? 'chest' : trick ? 'search' : 'info'} size={16} className={styles.rowIcon} />
        <look.Heading className={cx(styles.rowTitle, styles.featureTitle)}>
          {isCache ? 'Treasure' : trick ? 'Construction trick' : 'Feature'}
        </look.Heading>
        <IdMark className={styles.idMark}>{feature.id}</IdMark>
        {isCache && <Badge tone={emptied ? 'neutral' : 'gold'}>{emptied ? 'Emptied' : 'Still here'}</Badge>}
        {hidden && <HiddenBadge found={foundHidden} />}
        {trick && (
          <Badge tone={record.foundTricks.has(ref) ? 'warning' : 'neutral'}>
            {record.foundTricks.has(ref) ? 'Found' : 'Not found'}
          </Badge>
        )}
        {feature.cell && <IdMark className={styles.idMark}>cell {feature.cell.join(', ')}</IdMark>}
      </div>
      <AreaTextSlip text={feature.description} look={look} memoryKey={`feature:${ref}`} />
      <RefereeNotesBlock text={feature.referee_notes} marker="label" highlight={look.highlight} />
      {hidden && (
        <HiddenControl
          found={foundHidden}
          reveal="Mark this treasure as found by the party"
          hide="Mark this treasure as not found"
          change={(found) => ({
            command_type: 'set_hidden_state',
            dungeon_id: dungeonId,
            level_number: levelNumber,
            feature_id: feature.id,
            found,
          })}
        />
      )}
      {contents.length > 0 && (
        <ul className={styles.contents} aria-label="Contents">
          {contents.map((line, index) => (
            <li key={index}>{line}</li>
          ))}
        </ul>
      )}
      {feature.trap && (
        <TrapBlock
          trap={feature.trap}
          title="Trapped"
          name={trapName}
          dungeonId={dungeonId}
          levelNumber={levelNumber}
          target={{ feature_id: feature.id }}
          record={record}
          trapRef={ref}
          highlight={look.highlight}
        />
      )}
    </li>
  );
}

function doorLabel(door: DoorFacts): string {
  const where = directionLabel(door.direction).toLowerCase();
  const beyond = door.beyond ? `to ${roomName(door.beyond.name)}` : 'to a corridor';
  return `${capitalize(where)} wall, ${beyond}`;
}

function capitalize(text: string): string {
  return text.length === 0 ? text : `${text[0]?.toUpperCase() ?? ''}${text.slice(1)}`;
}

/** One door with its facts and the changes a referee makes most. */
export function DoorRow({
  door,
  dungeonId,
  levelNumber,
  ctx,
  adventure = null,
}: {
  door: DoorFacts;
  dungeonId: string;
  levelNumber: number;
  ctx: TextContext;
  adventure?: Adventure | null;
}) {
  const now = doorNow(door);
  const { run, busy, outcome, clear } = useRefereeCommand();
  const buttons = useButtons(busy);
  /** Runs one button's change. The name tells the buttons apart, so the one you press keeps keyboard focus. */
  const set = (button: string, change: Record<string, boolean | number>, { quiet = false } = {}) =>
    void buttons.press(button, async () => {
      const done = await run({
        command_type: 'set_door_state',
        dungeon_id: dungeonId,
        level_number: levelNumber,
        x: door.x,
        y: door.y,
        direction: door.direction,
        ...change,
      });
      if (done && quiet) clear();
    });
  const tags: Array<{ label: string; tone: BadgeTone }> = [];
  tags.push(now.open ? { label: 'Open', tone: 'success' } : { label: 'Closed', tone: 'neutral' });
  if (now.secret)
    tags.push(now.found ? { label: 'Secret, found', tone: 'info' } : { label: 'Secret', tone: 'referee' });
  if (now.locked) tags.push({ label: 'Locked', tone: 'warning' });
  else if (door.spec.locked) tags.push({ label: 'Unlocked', tone: 'neutral' });
  if (now.stuck) tags.push({ label: 'Stuck', tone: 'warning' });
  else if (door.spec.stuck) tags.push({ label: 'Unstuck', tone: 'neutral' });
  if (now.wedged) tags.push({ label: 'Wedged', tone: 'warning' });
  if (now.gated) tags.push({ label: 'Gated', tone: 'magic' });
  // A hold or lock the party knows of reads as magic, and one it doesn't know of reads as the referee's secret.
  if (now.heldUntilRound !== null) tags.push({ label: 'Held', tone: now.knownHeld ? 'magic' : 'referee' });
  if (now.wizardLocked)
    tags.push({ label: 'Wizard locked', tone: now.knownWizardLocked ? 'magic' : 'referee' });
  const gate = door.spec.requires;
  const label = doorLabel(door);
  return (
    <li className={styles.door}>
      <div className={styles.rowHead}>
        <Icon
          name={now.secret ? 'door-secret' : now.locked ? 'door-locked' : now.open ? 'door-open' : 'door'}
          size={16}
          className={styles.rowIcon}
        />
        <span className={styles.rowTitle}>{label}</span>
        <IdMark className={styles.idMark}>
          cell {door.x}, {door.y}, {door.direction} side
        </IdMark>
      </div>
      <div className={styles.doorBar}>
        <div className={styles.tags}>
          {tags.map((tag) => (
            <Badge key={tag.label} tone={tag.tone}>
              {tag.label}
            </Badge>
          ))}
        </div>
        <div className={styles.rowActions} role="group" aria-label={`Change the door: ${label}`}>
          <Button
            size="sm"
            variant="secondary"
            {...buttons.state('open')}
            onClick={() => set('open', { open: !now.open })}
          >
            {now.open ? 'Close' : 'Open'}
          </Button>
          {door.spec.locked && (
            <Button
              size="sm"
              variant="ghost"
              {...buttons.state('lock')}
              onClick={() => set('lock', { unlocked: now.locked })}
            >
              {now.locked ? 'Unlock' : 'Lock'}
            </Button>
          )}
          {door.spec.stuck && (
            <Button
              size="sm"
              variant="ghost"
              {...buttons.state('stuck')}
              // The badge and the button's own words show the change, so a success adds no message.
              onClick={() => set('stuck', { unstuck: now.stuck }, { quiet: true })}
            >
              {now.stuck ? 'Unstick' : 'Make it stick'}
            </Button>
          )}
          {now.secret && (
            <Button
              size="sm"
              variant="ghost"
              {...buttons.state('secret')}
              tooltip={
                now.found
                  ? 'Mark this secret door as not found'
                  : 'Mark this secret door as found by the party'
              }
              onClick={() => set('secret', { discovered: !now.found })}
            >
              {now.found ? 'Hide' : 'Reveal'}
            </Button>
          )}
          {now.wedged && (
            <Button
              size="sm"
              variant="ghost"
              {...buttons.state('spike')}
              onClick={() => set('spike', { wedged: false })}
            >
              Remove spike
            </Button>
          )}
          {now.heldUntilRound !== null && (
            <Button
              size="sm"
              variant="ghost"
              {...buttons.state('hold')}
              onClick={() => set('hold', { held_turns: 0 })}
            >
              End hold
            </Button>
          )}
          {now.wizardLocked && (
            <Button
              size="sm"
              variant="ghost"
              {...buttons.state('wizard')}
              onClick={() => set('wizard', { wizard_lock_level: 0 })}
            >
              Lift wizard lock
            </Button>
          )}
        </div>
      </div>
      {now.heldUntilRound !== null && (
        <p className={styles.secondaryLine}>
          Held until{' '}
          {ctx.startHour === null || ctx.startHour === undefined
            ? (formatElapsed(now.heldUntilRound)?.concat(' in') ?? 'the start')
            : formatGameClock(now.heldUntilRound, { startHour: ctx.startHour })}
          .
        </p>
      )}
      {gate && (
        <div className={styles.gate}>
          <p className={styles.prose}>
            <strong>Opens when </strong>
            <RichText parts={conditionRich(gate.condition, ctx, adventure)} />.
          </p>
          {gate.narrative?.refusal && <p className={styles.quote}>{gate.narrative.refusal}</p>}
        </div>
      )}
      <CommandOutcome outcome={outcome} onDismiss={clear} />
    </li>
  );
}

/** Where a transition leads, in words (N-28): `The Pan Halls, Stair foot`. */
function transitionDestination(
  adventure: Adventure,
  names: LevelNames,
  t: TransitionSpec,
  dungeonId: string,
): string {
  const level = findLevel(adventure, t.to_dungeon_id, t.to_level_number);
  const area = level ? areaAt(level, t.to_position[0], t.to_position[1]) : null;
  return wayOutPlace(
    names,
    dungeonId,
    { dungeonId: t.to_dungeon_id, levelNumber: t.to_level_number },
    area ? area.name : null,
  );
}

/**
 * How a surface sets an area's texts: the level of the headings directly under the area, the clamp on the text the
 * players read, and the terms of a find to mark.
 */
interface TextLook {
  Heading: 'h3' | 'h4';
  headingLevel: 3 | 4;
  clampLines: number | undefined;
  highlight: FindTerms;
}

/** The text the players read is clamped to this many lines on Now, and the referee opens the rest with "Show more". */
const NOW_CLAMP_LINES = 8;

/** A clamped slip whose open state the table remembers while the party stays in its place. */
function RememberedSlip({
  text,
  clampLines,
  memoryKey,
}: {
  text: string;
  clampLines: number;
  memoryKey: string;
}) {
  const [open, setOpen] = useClampOpen(memoryKey);
  return <PlayerTextSlip text={text} clampLines={clampLines} expanded={open} onExpandedChange={setOpen} />;
}

/** The text the players read in an area or a feature: clamped and remembered on Now, and whole in the Key. */
function AreaTextSlip({ text, look, memoryKey }: { text: string; look: TextLook; memoryKey: string }) {
  if (look.clampLines === undefined) return <PlayerTextSlip text={text} highlight={look.highlight} />;
  return <RememberedSlip text={text} clampLines={look.clampLines} memoryKey={memoryKey} />;
}

export interface AreaDetailsProps {
  adventure: Adventure;
  dungeonId: string;
  level: LevelSpec;
  area: AreaSpec;
  record: PlayRecord;
  ctx: TextContext;
  /** Hides the description, when the caller already shows it. */
  hideDescription?: boolean;
  /** Shows the doors with their controls. */
  showDoors?: boolean;
  /** The referee data, for the buttons that spawn the keyed monsters and run the area's triggers. */
  data?: RefereeData;
  /** Shows a rolled room's stocking badges, which the key's row already shows. Defaults to true. */
  stockingBadges?: boolean;
  /**
   * Where the area shows. On `now` (the default) its headings are `h3` under the tab's title, and the text the
   * players read is clamped to eight lines. In the `key` its headings are `h4` under the room's heading, and every
   * text shows whole.
   */
  surface?: 'now' | 'key';
  /** The terms of the Key's find, marked wherever they match. */
  highlight?: FindTerms;
}

/** Everything the adventure keys in one area, with its state in play. */
export function AreaDetails({
  adventure,
  dungeonId,
  level,
  area,
  record,
  ctx,
  hideDescription = false,
  showDoors = true,
  data,
  stockingBadges = true,
  surface = 'now',
  highlight,
}: AreaDetailsProps) {
  const look: TextLook =
    surface === 'now'
      ? { Heading: 'h3', headingLevel: 3, clampLines: NOW_CLAMP_LINES, highlight }
      : { Heading: 'h4', headingLevel: 4, clampLines: undefined, highlight };
  const names = useMemo(() => levelNamesOf(adventure), [adventure]);
  const stocked = useGameStocking()?.room(dungeonId, level.number, area.id) ?? null;
  const ref = areaRef(dungeonId, level.number, area.id);
  const encounter = area.encounter;
  const resolved = record.resolvedEncounters.has(ref);
  const alerted = record.alertedAreas.has(ref);
  const features = [...area.features, ...levelFeaturesOn(level, area.cells)];
  const doors = showDoors ? doorsAround(level, area.cells, record.doors, dungeonId) : [];
  const transitions = transitionsOn(level, area.cells);
  const triggers = adventure.triggers.filter(
    (t) =>
      t.when.pattern_type === 'area_entered' &&
      t.when.area_id === area.id &&
      t.when.level_number === level.number &&
      t.when.dungeon_id === dungeonId,
  );
  return (
    <div className={styles.areaDetails}>
      {stocked &&
        stockingBadges &&
        (stocked.contents === 'special' || stocked.contents === 'lair' || stocked.hidden) && (
          <div className={cx(styles.metaRow, styles.metaRowStart)}>
            <StockingBadges room={stocked} />
          </div>
        )}
      {stocked?.contents === 'special' && <p className={styles.secondaryLine}>You describe this room.</p>}
      {!hideDescription && <AreaTextSlip text={area.description} look={look} memoryKey={`area:${ref}`} />}
      {/* A save from before referee notes on rooms can lack them. */}
      <RefereeNotesBlock
        text={area.referee_notes ?? ''}
        marker={{ heading: look.headingLevel }}
        highlight={highlight}
      />

      {encounter && (
        <section className={styles.block} aria-label="Monsters">
          <div className={styles.rowHead}>
            <Icon name="skull" size={16} className={styles.dangerIcon} />
            <span className={styles.rowTitle}>
              <MarkedText text={encounterText(encounter, adventure)} highlight={highlight} />
            </span>
            <Badge tone={resolved ? 'success' : 'danger'}>{resolved ? 'Resolved' : 'Unresolved'}</Badge>
            {alerted && !resolved && <Badge tone="warning">Alerted</Badge>}
          </div>
          {encounterTags(encounter).length > 0 && (
            <div className={styles.tags}>
              {encounterTags(encounter).map((tag) => (
                <Badge key={tag} tone="neutral" appearance="outline">
                  {tag}
                </Badge>
              ))}
            </div>
          )}
          {encounter.hoard && record.generatedLairHoards.has(ref) && (
            <p className={styles.secondaryLine}>The lair hoard has been rolled.</p>
          )}
          {data && (
            <SpawnKeyedButton
              encounter={encounter}
              adventure={adventure}
              resolved={resolved}
              spawn={!data.state?.encounter}
              clearRoom={{ dungeonId, levelNumber: level.number, area }}
            />
          )}
        </section>
      )}

      {area.treasure && (
        <section className={styles.block} aria-label="Treasure by type">
          <div className={styles.rowHead}>
            <Icon name="coins" size={16} className={styles.goldIcon} />
            <span className={styles.rowTitle}>
              {area.treasure.unguarded
                ? 'Unguarded treasure'
                : `Treasure type ${area.treasure.letters.join(', ')}`}
            </span>
            <Badge tone={record.generatedTreasureAreas.has(ref) ? 'neutral' : 'gold'}>
              {record.generatedTreasureAreas.has(ref) ? 'Rolled' : 'Not rolled yet'}
            </Badge>
          </div>
          <p className={styles.secondaryLine}>Rolled automatically when the party first enters.</p>
        </section>
      )}

      {area.trap && (
        <TrapBlock
          trap={area.trap}
          title="Room trap"
          name="Room trap"
          dungeonId={dungeonId}
          levelNumber={level.number}
          target={{ area_id: area.id }}
          record={record}
          trapRef={ref}
          highlight={highlight}
        />
      )}

      {features.length > 0 && (
        <ul className={styles.featureList} aria-label="Features and treasure">
          {features.map((feature) => (
            <FeatureBlock
              key={featureRef(dungeonId, level.number, feature.id)}
              feature={feature}
              trapName={treasureTrapName(features, feature)}
              dungeonId={dungeonId}
              levelNumber={level.number}
              record={record}
              ctx={ctx}
              look={look}
            />
          ))}
        </ul>
      )}

      {transitions.length > 0 && (
        <ul className={styles.plainList} aria-label="Ways out">
          {transitions.map((t, index) => (
            <li key={index} className={styles.wayOut}>
              <div className={styles.rowHead}>
                <Icon name="stairs" size={16} className={styles.rowIcon} />
                <span className={styles.rowTitle}>{TRANSITION_KIND_LABELS[t.kind] ?? 'Way out'}</span>
                <span className={styles.secondary}>
                  {transitionDestination(adventure, names, t, dungeonId)}
                </span>
                <IdMark className={styles.idMark}>cell {t.position.join(', ')}</IdMark>
                {t.hidden && (
                  <HiddenBadge
                    found={record.foundTransitions.has(transitionRef(dungeonId, level.number, t))}
                  />
                )}
              </div>
              {t.requires && (
                <p className={styles.secondaryLine}>
                  Needs: <RichText parts={conditionRich(t.requires.condition, ctx, adventure)} />.
                </p>
              )}
              {t.hidden && (
                <HiddenControl
                  found={record.foundTransitions.has(transitionRef(dungeonId, level.number, t))}
                  reveal="Mark this way as found by the party"
                  hide="Mark this way as not found"
                  change={(found) => ({
                    command_type: 'set_hidden_state',
                    dungeon_id: dungeonId,
                    level_number: level.number,
                    x: t.position[0],
                    y: t.position[1],
                    ...(t.side ? { side: t.side } : {}),
                    found,
                  })}
                />
              )}
            </li>
          ))}
        </ul>
      )}

      {triggers.length > 0 && (
        <ul className={styles.plainList} aria-label="Triggers here">
          {triggers.map((trigger) => (
            <li key={trigger.id} className={styles.triggerNote}>
              <div className={styles.rowHead}>
                <Icon name="flag" size={16} className={styles.rowIcon} />
                <span className={styles.rowTitle}>
                  <RichText
                    parts={clauseRich(
                      { pattern: trigger.when, conditions: trigger.conditions },
                      ctx,
                      adventure,
                    )}
                  />
                </span>
              </div>
              {trigger.narrative?.fired && <p className={styles.prose}>{trigger.narrative.fired}</p>}
              {data && <RunTriggerButton trigger={trigger} data={data} />}
            </li>
          ))}
        </ul>
      )}

      {doors.length > 0 && (
        <section aria-label="Doors">
          <SectionLabel level={look.headingLevel}>Doors</SectionLabel>
          <ul className={styles.doorList}>
            {doors.map((door) => (
              <DoorRow
                key={door.key}
                door={door}
                dungeonId={dungeonId}
                levelNumber={level.number}
                ctx={ctx}
                adventure={adventure}
              />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/** A button that centers the map on an area. */
export function ShowOnMapButton({
  dungeonId,
  levelNumber,
  area,
  label = 'Show on map',
}: {
  dungeonId: string;
  levelNumber: number;
  area: AreaSpec;
  label?: string;
}) {
  const requestFocus = useMapBus((s) => s.requestFocus);
  const closeDock = useCloseDock();
  const showMap = useShowMap();
  const [x, y] = areaCenter(area);
  return (
    <Button
      size="sm"
      variant="ghost"
      icon="target"
      onClick={() => {
        showMap();
        requestFocus({ kind: 'cell', dungeon_id: dungeonId, level_number: levelNumber, x, y });
        closeDock();
      }}
    >
      {label}
    </Button>
  );
}
