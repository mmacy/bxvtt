import type { EncounterGroupView, EncounterView, MemberView, PlayerView } from '@bxvtt/shared/bxapi';
import {
  conditionLabel,
  audienceClause,
  describeEvent,
  describeRejection,
  formatFeet,
  joinList,
  signed,
  spellName,
  stanceLabel,
  capitalizeFirst,
  type TextContext,
} from '@bxvtt/shared/text';
import { partyMovesAbout, type GameEntry } from '@bxvtt/shared/protocol';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  formatShortcut,
  isChaseEntry,
  noCharacterReason,
  useEncounter,
  useEncounterHeld,
  useGame,
  useParty,
  usePartyLocation,
  usePermissionContext,
  usePlayerView,
  usePreferences,
  useRefereeLens,
  useSpellDetail,
  useTableId,
  useTableStore,
  useTableStoreApi,
  useTextContext,
  useUnsaidReason,
  toParamMap,
} from '@/app';
import {
  Badge,
  breakpoints,
  Banner,
  Button,
  ConfirmDialog,
  ConditionChip,
  cx,
  fadesClass,
  Icon,
  List,
  ListItem,
  Parchment,
  Popover,
  Prose,
  SectionLabel,
  TokenPortrait,
  useMediaQuery,
  useMoreEdge,
  useScrolls,
  type IconName,
} from '@/ui';
import { ThingsMenu } from '@/features/explore';
import { flightLoss } from './flight';
import { closeEncounter, gameGaveWay, lineTellsEnd, openEncounter, usePanelFocus } from './encounterEnd';
import { playbackStart, rememberPlayedTo, snapshotBefore, useCombatMemory } from './memory';
import { turningRejections } from './model';
import { PlaybackStrip } from './PlaybackStrip';
import { gapAtBeat, type AnyEvent } from './playback';
import { MonsterRoster, RefereeActions } from './RefereeTools';
import {
  NO_SPEAKER,
  speakerGroups,
  useEncounterCommands,
  useEncounterOpening,
  type EncounterCommands,
  type Speaker,
} from './useEncounterCommands';
import { whoTakeOrders } from './people';
import { StanceBadge } from './StanceBadge';
import { useCombatUi } from './state';
import { usePlayback, usePlaybackStory, usePublishPlayback, type PlaybackView } from './usePlayback';
import { EncounterResult } from './EncounterResult';
import { useRecordSnapshots } from './useSnapshots';
import styles from './combat.module.css';
import fleeStyles from './flee.module.css';
import { countBadge, groupHeading, isAre, theGroup, viewLabels } from './names';

/** The encounter as the panel records it, whatever it is. */
function anyEncounter(encounter: EncounterView | null): EncounterView | null {
  return encounter;
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * The encounter: the author's line about the meeting, who the party has met, how they bear themselves, any surprise or
 * pursuit, and the party's choices.
 *
 * The groups scroll, and the heading and the choices stay in view. In the page column the block takes a shorter form
 * where the height runs out, and **Show more** in its heading has the rest (`columnFit.ts` in the explore feature).
 *
 * @param docked - Whether the panel is the last block of the page column. Without it, the panel is a card over the stage,
 *   as on a phone.
 */
export function EncounterPanel({ docked = false }: { docked?: boolean }) {
  const encounter = useEncounter();
  const party = useParty();
  const tableId = useTableId();
  const ctx = useTextContext();
  const lens = useRefereeLens();
  const store = useTableStoreApi();
  const opening = useEncounterOpening();
  const onMap = useOnMap();
  const commands = useEncounterCommands();
  // Entries since the encounter began on this client are news, so a result that arrives while the panel's code
  // loads still plays (#29). `usePlayback` reads `afterSeq` once, when the panel mounts.
  // In the page column a result is the newest line of the story above, so only a chase plays here.
  const told = docked;
  const accept = useCallback(
    (entry: GameEntry) => isChaseEntry(entry) || (!told && !lineTellsEnd(store.getState(), entry)),
    [told, store],
  );
  const startPaused = usePreferences((s) => s.startPaused);
  const newestChase = useTableStore((s) => {
    const entry = s.feed.findLast((each) => each.kind === 'game');
    return entry?.kind === 'game' && isChaseEntry(entry);
  });
  const playback = usePlayback({
    accept,
    afterSeq: playbackStart(tableId, store.getState().modeStartSeq),
    pauseNew: startPaused && newestChase,
    untilBattle: true,
  });
  const newest = useTableStore((s) => s.feed.at(-1)?.seq);
  // A result that the story told doesn't play when the column folds and the card moves over the map.
  const played = !told ? playback.last?.seq : playback.fresh ? playback.done : newest;
  useEffect(() => {
    if (played !== undefined) rememberPlayedTo(tableId, played);
  }, [tableId, played]);
  const titleId = useId();
  const body = useRef<HTMLDivElement>(null);
  const bodyId = useId();
  const [opened, setOpened] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const tools = useRef<HTMLDetailsElement>(null);
  // The column scrolls to what the reader opens.
  useLayoutEffect(() => {
    if (docked && opened) panel.current?.scrollIntoView({ block: 'start' });
  }, [docked, opened]);
  useLayoutEffect(() => {
    if (docked && toolsOpen) tools.current?.scrollIntoView({ block: 'start' });
  }, [docked, toolsOpen]);
  const scrolls = useScrolls(body);
  useMoreEdge(body);

  useRecordSnapshots(anyEncounter);

  const { onFocus, lastFocused } = usePanelFocus();

  // An encounter that ends with no battle in a parley, an evasion, a departure, a turning, or an escape closes, and
  // the page goes back to the room. Every other end, such as a battle that turned into a chase or a victory with
  // no battle, shows its summary.
  const sessionId = useGame()?.session_id ?? null;
  const chasePlays = usePlayingChase(playback, party);
  const flight = useCombatUi((s) => s.flight);
  const held = useEncounterHeld();
  // Nothing for the party to choose shows until this screen has the round it would answer.
  const waits = held || flight || chasePlays;
  useFocusBetweenChoices(waits);
  // Someone may act before this viewer's playback ends, and the close is of the encounter, not of that command.
  const endRevision = useRef<number | null>(null);
  const playedEnd = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (!held) endRevision.current = null;
    else endRevision.current ??= store.getState().game?.revision ?? null;
  }, [held, store]);
  const playing = playback.current;
  useLayoutEffect(() => {
    if (chasePlays) playedEnd.current = playing?.revision ?? null;
  }, [chasePlays, playing]);
  useLayoutEffect(() => {
    const afterSeq = store.getState().modeStartSeq;
    openEncounter();
    return () => {
      const { game } = store.getState();
      if (gameGaveWay(store, sessionId)) return;
      if (!partyMovesAbout(game?.mode)) return;
      const ended = endRevision.current;
      closeEncounter(store, afterSeq, lastFocused(), {
        endRevision: ended,
        played: ended !== null && ended === playedEnd.current,
      });
    };
  }, [store, sessionId, lastFocused]);

  // While a round plays back, the heading, the cards, and the banners show the encounter as it stood before that
  // round, so nothing here runs ahead of the playback. The party's choices read the live view, so the table can act.
  const before = playing !== null ? snapshotBefore(sessionId ?? '', playing.revision) : null;
  const beatGap = playing?.chase === true ? gapAtBeat(playing.beats, playback.beatIndex) : null;
  // The flight itself turns the meeting into a chase at its first round.
  const joined = useCombatMemory((s) =>
    beatGap === null || before?.encounter?.pursuit_gap_feet != null
      ? null
      : (s.snapshots.find(
          (snapshot) => snapshot.sessionId === sessionId && snapshot.revision === playing?.revision,
        )?.encounter ?? null),
  );
  const now =
    playing !== null
      ? ((joined?.pursuit_gap_feet != null ? joined : before?.encounter) ?? encounter)
      : held
        ? null
        : encounter;
  // Between the last beat and the screen that follows, the panel stays as that beat left it.
  const [last, setLast] = useState<{ encounter: EncounterView; gap: number | null } | null>(null);
  // A flight that pursuers catch in its first round never leaves the meeting, whose groups say nothing of a pursuit.
  const nowGap = now?.pursuit_gap_feet == null ? null : (beatGap ?? now.pursuit_gap_feet);
  if (now !== null && (last?.encounter !== now || last.gap !== nowGap))
    setLast({ encounter: now, gap: nowGap });
  const shown = now ?? last?.encounter ?? null;
  if (shown === null) return null;
  const gap = now === null ? (last?.gap ?? null) : nowGap;
  const chase = gap !== null;
  // On the map, the view says who is still surprised, and a badge beside each says so. Nothing plays there round by round.
  const surprised = onMap
    ? { party: shown.party_surprised, monsters: shown.monsters_surprised }
    : { party: false, monsters: false };
  const stance = shown.stance;
  // A view recorded before osrlib 2.38 has no line.
  const description: string | undefined = shown.description;
  const line = description?.trim() ?? '';

  return (
    <div
      ref={panel}
      className={docked ? styles.met : cx(styles.board, styles.metCard)}
      data-encounter-panel=""
      data-opened={docked && opened ? 'all' : docked && toolsOpen ? 'tools' : undefined}
      onFocus={onFocus}
      role="region"
      aria-label="Encounter"
    >
      <header className={docked ? styles.metHead : styles.boardHead}>
        <h2
          id={titleId}
          className={docked ? styles.metTitle : styles.heading}
          tabIndex={-1}
          data-encounter-title=""
        >
          {chase ? chaseTitle(shown.groups) : 'The party meets'}
        </h2>
        {stance && !chase && <StanceBadge stance={stance} />}
        {!docked && !chase && <ThingsMenu />}
        {lens && (
          <Badge tone="referee" appearance="outline">
            Referee lens
          </Badge>
        )}
        {docked && (
          <Button
            variant="ghost"
            size="sm"
            icon={opened ? 'chevron-up' : 'chevron-down'}
            className={styles.metMore}
            aria-expanded={opened}
            aria-controls={bodyId}
            onClick={() => {
              setOpened(!opened);
              if (opened) setToolsOpen(false);
            }}
          >
            {opened ? 'Show less' : 'Show more'}
          </Button>
        )}
      </header>

      <div
        ref={body}
        id={bodyId}
        className={cx(styles.metBody, fadesClass)}
        tabIndex={scrolls ? 0 : undefined}
        role={scrolls ? 'group' : undefined}
        aria-labelledby={scrolls ? titleId : undefined}
      >
        {line !== '' && (
          <Parchment variant="note" className={styles.metLine}>
            <Prose text={line} variant="card" />
          </Parchment>
        )}
        {chase && (
          <Banner tone="warning" title={`The pursuers are ${formatFeet(gap)} behind`} icon="footprints" />
        )}
        {!onMap && !chase && opening.monstersSurprised && opening.partySurprised && (
          <Banner tone="info" title="Both sides are surprised" />
        )}
        {!onMap && !chase && opening.monstersSurprised && !opening.partySurprised && (
          <Banner
            tone="success"
            title={capitalizeFirst(audienceClause(ctx, 'are surprised', 'is surprised'))}
          />
        )}
        {!onMap && !chase && opening.partySurprised && !opening.monstersSurprised && (
          <Banner
            tone="warning"
            title={capitalizeFirst(audienceClause(ctx, 'surprise the party', 'surprises the party'))}
          />
        )}

        {surprised.party && (
          <p className={styles.partySurprise}>
            The party <Badge tone="warning">Surprised</Badge>
          </p>
        )}

        <ul className={styles.groupCards} aria-label="Groups the party meets">
          {shown.groups.map((group) => (
            <GroupCard
              key={group.id}
              group={group}
              behind={chase && leftBehind(group)}
              follows={onMap && pursues(group)}
              surprised={surprised.monsters && !group.fled && group.count > 0}
              // The banner states the distance of the nearest pursuer.
              told={chase && pursues(group) && (beatGap !== null || held || group.distance_feet === gap)}
            />
          ))}
        </ul>
        {onMap && shown.flight_days != null && (
          <p className={styles.flightDay}>Day {shown.flight_days} of the flight</p>
        )}

        {lens && (
          <details
            ref={tools}
            className={styles.refereeBlock}
            open={toolsOpen}
            onToggle={(event) => setToolsOpen(event.currentTarget.open)}
          >
            <summary
              className={styles.refereeSummary}
              onClick={(event) => {
                // The state changes with the click, so the column never measures open tools as shut ones.
                event.preventDefault();
                setToolsOpen(!toolsOpen);
              }}
            >
              <Icon name="referee" size={14} /> Monsters and referee tools
            </summary>
            <RefereeFacts events={opening.refereeEvents} />
            <MonsterRoster encounter={shown} held={before?.referee} />
            <RefereeActions />
          </details>
        )}
      </div>

      <div className={styles.metFoot}>
        {told && <EncounterResult />}
        {(!told || playback.playing) && (
          <PlaybackStrip
            playback={playback}
            ctx={ctx}
            summaryTitle="Result"
            quietText={(item) => quietRound(item.commandType, shown)}
          />
        )}
        {/* bxapi refuses every command that names a deserter, so the choices list only the people who take orders. */}
        {!waits && encounter !== null && (
          <PartyOptions
            encounter={encounter}
            party={whoTakeOrders(party)}
            commands={commands}
            ctx={ctx}
            large={!docked}
          />
        )}
      </div>
    </div>
  );
}

/**
 * Plays a chase as the battle's board plays a round: the story, the top bar, and the party wait for each beat, and the
 * actions wait for the last.
 *
 * @returns Whether a chase plays that this viewer hasn't watched to the end.
 */
function usePlayingChase(playback: PlaybackView, party: readonly MemberView[]): boolean {
  const plays = playback.fresh && playback.current?.chase === true;
  const setPlayback = useCombatUi((s) => s.setPlayback);
  const { skip } = playback;
  useLayoutEffect(() => {
    if (!plays) return;
    setPlayback(true, skip, true);
    return () => setPlayback(false, null);
  }, [plays, skip, setPlayback]);
  usePublishPlayback(plays ? playback : { ...playback, current: null, playing: false }, party);
  usePlaybackStory(playback, isChaseEntry);
  return plays;
}

/**
 * Gives focus to the panel's heading when the choices or the playback's controls go with the focus on them. The heading
 * comes before both.
 */
function useFocusBetweenChoices(waits: boolean): void {
  const was = useRef(waits);
  useEffect(() => {
    if (was.current === waits) return;
    was.current = waits;
    const frame = requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active !== null && active !== document.body) return;
      document.querySelector<HTMLElement>('[data-encounter-title]')?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [waits]);
}

/** What the monsters' bearing looks like after a quiet round, as a verb phrase for one or several. */
const QUIET_BEARING: Record<string, { one: string; many: string }> = {
  indifferent: { one: 'takes no interest in the party', many: 'take no interest in the party' },
  friendly: { one: 'seems friendly', many: 'seem friendly' },
  uncertain: { one: "hasn't decided what to do", many: "haven't decided what to do" },
  hostile: { one: 'glares but holds back', many: 'glare but hold back' },
};

/**
 * What a round said when bxapi reported no events for it, such as a wait while the monsters ignore the party:
 * "The party waits a round. The clerk and the bandit take no interest in the party."
 */
export function quietRound(commandType: string | null, encounter: EncounterView): string {
  const lead = commandType === 'wait' ? 'The party waits a round.' : 'The round passes.';
  const present = encounter.groups.filter((g) => !g.fled && g.count > 0);
  const bearing = encounter.stance ? QUIET_BEARING[encounter.stance] : undefined;
  if (present.length === 0 || !bearing) return lead;
  const names = capitalizeFirst(joinList(present.map((g) => theGroup(viewLabels(g)))));
  const one = present.length === 1 && present[0]?.count === 1;
  return `${lead} ${names} ${one ? bearing.one : bearing.many}.`;
}

/** Whether a group still in the encounter chases the party now. */
function pursues(group: EncounterGroupView): boolean {
  // A view from osrlib 2.12.0 or earlier lacks the field.
  const pursuing: boolean | undefined = group.pursuing;
  return pursuing === true && !group.fled && group.count > 0;
}

/**
 * Whether a group stopped chasing the party and stays behind: in the encounter, with living members, and with
 * `pursuing` false. A view that lacks the field shows no group left behind. Read it only during a chase.
 */
export function leftBehind(group: EncounterGroupView): boolean {
  const pursuing: boolean | undefined = group.pursuing;
  return pursuing === false && !group.fled && group.count > 0;
}

/**
 * The heading of a chase, naming the groups that give chase: "The goblins give chase", "Gashnak One-Ear gives
 * chase", "The goblins and the ogre give chase". When no group pursues, as on a view that lacks `pursuing`, it
 * reads "The party flees".
 *
 * @param groups - The encounter's groups, in the view's order.
 */
export function chaseTitle(groups: readonly EncounterGroupView[]): string {
  const pursuers = groups.filter(pursues);
  const [only] = pursuers;
  if (only === undefined) return 'The party flees';
  const names = capitalizeFirst(joinList(pursuers.map((g) => theGroup(viewLabels(g)))));
  const one = pursuers.length === 1 && isAre(viewLabels(only)) === 'is';
  return `${names} ${one ? 'gives' : 'give'} chase`;
}

/**
 * A monster group's card. A group that stopped chasing the party shows **Left behind**, and stays undimmed. With `told`,
 * the panel states the group's distance above the cards. On the map, a group that follows the party shows **Pursuing**, and
 * a surprised one shows **Surprised**.
 */
function GroupCard({
  group,
  behind,
  follows,
  surprised,
  told,
}: {
  group: EncounterGroupView;
  behind: boolean;
  follows: boolean;
  surprised: boolean;
  told: boolean;
}) {
  const conditions = Object.entries(group.condition_counts);
  const intro = group.intro.trim();
  const facts = [
    group.fled
      ? 'Escaped'
      : group.distance_feet === null
        ? 'Unseen'
        : told
          ? null
          : `${formatFeet(group.distance_feet)} away`,
    // The game's category for a human or a demihuman says nothing about them.
    group.categories
      .filter((category) => category !== 'person')
      .map(capitalize)
      .join(', ') || null,
  ].filter((fact) => fact !== null);
  return (
    <li className={cx(styles.groupCard, group.fled && styles.groupFled)}>
      <TokenPortrait
        name={groupHeading(viewLabels(group))}
        kind="monster"
        size={40}
        state={group.count === 0 ? 'dead' : 'normal'}
        className={styles.groupToken}
        decorative
      />
      <div className={styles.groupInfo}>
        <span className={styles.groupTitle}>
          {groupHeading(viewLabels(group))}
          {countBadge(viewLabels(group)) && (
            <span className={styles.groupCount}>{countBadge(viewLabels(group))}</span>
          )}
          {behind && <Badge tone="neutral">Left behind</Badge>}
          {surprised && <Badge tone="success">Surprised</Badge>}
          {follows && <Badge tone="warning">Pursuing</Badge>}
        </span>
        {facts.length > 0 && <span className={styles.groupMeta}>{facts.join(' · ')}</span>}
        {intro !== '' && <span className={cx(styles.groupMeta, styles.groupIntro)}>{intro}</span>}
        {conditions.length > 0 && (
          <span className={styles.groupConditionsRow}>
            {conditions.map(([condition, count]) => (
              <ConditionChip
                key={condition}
                label={`${count} ${conditionLabel(condition).toLowerCase()}`}
                tone="magic"
              />
            ))}
          </span>
        )}
      </div>
    </li>
  );
}

// The party's options ------------------------------------------------------------------------------------------

interface OptionProps {
  icon: IconName;
  label: string;
  /** The keys that press the button. `CombatActions` registers them. */
  keys?: string;
  disabledReason: string | null;
  primary?: boolean;
  loading?: boolean;
  onClick?: () => void;
  /** How many times the option's key has asked its popover to open. */
  openRequests?: number;
  buttonRef?: RefObject<HTMLButtonElement | null>;
  /** A popover with more choices, instead of `onClick`. A `className` and a `width` fit it to its choices. */
  popover?: { title: string; content: (close: () => void) => ReactNode; className?: string; width?: string };
}

/** One of the party's choices: a button, and nothing beside it. */
function Option({
  icon,
  label,
  keys,
  disabledReason,
  primary,
  loading,
  onClick,
  popover,
  openRequests,
  buttonRef,
  large,
  epoch,
}: OptionProps & {
  large: boolean;
  /** The state of the game that the popover's choices are about. Another one closes it. */
  epoch: number | null;
}) {
  const [openedAt, setOpenedAt] = useState<{ epoch: number | null } | null>(null);
  const open = openedAt !== null && openedAt.epoch === epoch;
  const setOpen = (next: boolean) => setOpenedAt(next ? { epoch } : null);
  // Another request to open adjusts the state while rendering, which React allows for state that follows a prop.
  const [handled, setHandled] = useState(openRequests);
  if (openRequests !== handled) {
    setHandled(openRequests);
    if (disabledReason === null) setOpen(true);
  }
  const button = (
    <Button
      ref={buttonRef}
      size={large ? 'md' : 'sm'}
      block
      variant={primary ? 'primary' : 'secondary'}
      icon={icon}
      iconEnd={popover ? 'chevron-down' : undefined}
      disabled={disabledReason !== null}
      disabledReason={disabledReason}
      loading={loading}
      shortcut={keys === undefined || large ? undefined : formatShortcut(keys)}
      aria-keyshortcuts={keys}
      onClick={popover ? undefined : onClick}
    >
      {label}
    </Button>
  );
  return (
    <li className={styles.option}>
      {popover && disabledReason === null ? (
        <Popover
          open={open}
          onOpenChange={setOpen}
          title={popover.title}
          trigger={button}
          width={popover.width ?? '300px'}
          className={popover.className}
          side="top"
        >
          {popover.content(() => setOpen(false))}
        </Popover>
      ) : (
        button
      )}
    </li>
  );
}

/**
 * Whether no way to flee works: bxapi would refuse running, scattering coins, and dropping food alike. Flee is
 * unavailable only then, and the reason it gives is the one for running.
 *
 * @param fleeing - The refusals from {@link fleeReasons}.
 */
export function noWayToFlee(fleeing: Record<FleeDrop, string | null>): boolean {
  return fleeing.none !== null && fleeing.treasure !== null && fleeing.food !== null;
}

/** The ways to flee, each an `evade` `drop` value. */
export type FleeDrop = 'none' | 'treasure' | 'food';

/**
 * Why bxapi would refuse each way to flee, from the encounter's `evade_rejections`: the text of the first
 * rejection under each `drop` value, or `null` when the session would accept it. An empty map, on a stored view or
 * in a battle, refuses nothing.
 *
 * @param encounter - The encounter view.
 * @param ctx - The text context.
 */
export function fleeReasons(encounter: EncounterView, ctx: TextContext): Record<FleeDrop, string | null> {
  // A view recorded before osrlib 2.11 has no map at all.
  const rejections: EncounterView['evade_rejections'] | undefined = encounter.evade_rejections;
  const reason = (drop: FleeDrop): string | null => {
    const first = rejections?.[drop]?.[0];
    return first ? describeRejection({ code: first.code, params: toParamMap(first.params) }, ctx) : null;
  };
  return { none: reason('none'), treasure: reason('treasure'), food: reason('food') };
}

/**
 * Why bxapi would refuse a fight now, from the encounter's `engage_rejections`: the text of the first rejection, or
 * `null` when the session would accept it. An empty list, on a stored view, refuses nothing.
 *
 * @param encounter - The encounter view.
 * @param ctx - The text context.
 */
export function engageReason(encounter: EncounterView, ctx: TextContext): string | null {
  // A view recorded before osrlib 2.21 has no list.
  const rejections: EncounterView['engage_rejections'] | undefined = encounter.engage_rejections;
  const first = rejections?.[0];
  return first ? describeRejection({ code: first.code, params: toParamMap(first.params) }, ctx) : null;
}

/** The door effects a spell must state for the party to hold a door with it as it flees. */
const DOOR_HOLDS: ReadonlySet<string> = new Set(['hold_portal', 'wizard_lock']);

/**
 * One row for a caster's memorized spell that holds a door, such as "Hold portal (Mazpar)". The rules catalog says
 * which spells do: a spell holds a door when one of its modes has the `door` effect with a `door_effect` of
 * `hold_portal` or `wizard_lock`. Any other spell has no row.
 */
function DoorSpellRow({
  direction,
  caster,
  spellId,
}: {
  direction: string;
  caster: MemberView;
  spellId: string;
}) {
  const ctx = useTextContext();
  const spell = useSpellDetail(spellId).data;
  const holds = spell?.modes.some(
    (mode) =>
      mode.effect?.kind === 'door' &&
      typeof mode.effect.params['door_effect'] === 'string' &&
      DOOR_HOLDS.has(mode.effect.params['door_effect']),
  );
  if (!holds) return null;
  return (
    <ListItem
      value={`spell:${direction}:${caster.id}:${spellId}`}
      title={`${capitalizeFirst(spellName(spellId, ctx))} (${caster.name})`}
    />
  );
}

/** The spells a member has memorized, each once, in memorization order. */
function memorizedSpellIds(member: MemberView): string[] {
  const ids = new Set<string>();
  for (const entry of member.memorized_spells) {
    const id = entry['spell_id'];
    if (typeof id === 'string') ids.add(id);
  }
  return [...ids];
}

/**
 * The choices of the Flee popover. The ways to flee with no door come first, each one click. For each open door on
 * the party's square, a group follows with one click to slam the door shut behind the party, one to wedge it shut,
 * and one for each caster's memorized spell that holds a door. A door row is never unavailable ahead of time,
 * because the view doesn't say whether a spike or a spell would work. bxapi's refusal comes back after the command,
 * as a toast.
 */
function FleeList({
  encounter,
  party,
  fleeing,
  commands,
  close,
  onLose,
}: {
  encounter: EncounterView;
  party: readonly MemberView[];
  fleeing: Record<FleeDrop, string | null>;
  commands: EncounterCommands;
  close: () => void;
  /** On the map, asks before the party loses its coins or its food. `null` in a dungeon. */
  onLose: ((drop: 'treasure' | 'food') => void) | null;
}) {
  const view = usePlayerView();
  // A view recorded before osrlib 2.21 has no list of doors.
  const targets: PlayerView['door_targets'] | undefined = view?.door_targets;
  const doors = (targets ?? []).filter((door) => door.door_open);
  // `EncounterView.declarers` lists the members who are able to act, and bxapi refuses a door spell from a caster
  // who can't (asleep, paralysed, petrified, or confused), so a row for that caster could never work.
  const casters = party
    .filter((member) => encounter.declarers.includes(member.id) && commands.can('evade', member.id).allowed)
    .map((member) => ({ member, spells: memorizedSpellIds(member) }));
  const choose = (value: string) => {
    close();
    const [kind, direction, casterId, spellId] = value.split(':');
    if (direction === undefined) {
      if (onLose !== null && (value === 'treasure' || value === 'food')) onLose(value);
      else commands.flee({ drop: value as FleeDrop });
      return;
    }
    const door = { drop: 'none', through: direction } as const;
    if (kind === 'wedge') commands.flee({ ...door, spike: true });
    else if (kind === 'spell' && spellId !== undefined && casterId !== undefined)
      commands.flee({ ...door, door_spell: spellId, caster_id: casterId });
    else commands.flee(door);
  };
  const rows = (
    <List aria-label="How to flee" onValueChange={choose}>
      {(
        [
          ['none', 'Run'],
          ['treasure', 'Scatter coins'],
          ['food', 'Drop food'],
        ] as const
      ).map(([drop, label]) => {
        const reason = fleeing[drop];
        return (
          <ListItem
            key={drop}
            value={drop}
            title={label}
            disabled={reason !== null}
            disabledReason={reason}
            className={onLose !== null && drop === 'treasure' ? fleeStyles.losses : undefined}
          />
        );
      })}
      {doors.map(({ direction }) => {
        const heading = `Through the ${direction} door`;
        return (
          <li key={direction} role="presentation" className={fleeStyles.door}>
            <div aria-hidden="true">
              <SectionLabel level="none">{heading}</SectionLabel>
            </div>
            <ul role="group" aria-label={heading} className={fleeStyles.doorRows}>
              <ListItem value={`shut:${direction}`} title="Close it" />
              <ListItem value={`wedge:${direction}`} title="Wedge it shut" />
              {casters.flatMap(({ member, spells }) =>
                spells.map((spellId) => (
                  <DoorSpellRow
                    key={`${member.id}:${spellId}`}
                    direction={direction}
                    caster={member}
                    spellId={spellId}
                  />
                )),
              )}
            </ul>
          </li>
        );
      })}
    </List>
  );
  if (onLose === null) return rows;
  return (
    <>
      {rows}
      <p className={fleeStyles.hint}>A failed attempt to escape can cost the party a day.</p>
    </>
  );
}

/** Asks before the party runs with a loss: its coins, or its food. */
function LossDialog({
  drop,
  open,
  onClose,
  onRun,
  returnFocus,
}: {
  drop: 'treasure' | 'food';
  open: boolean;
  onClose: () => void;
  onRun: () => void;
  /** The button that takes focus after the question, when a key opened the menu. */
  returnFocus: RefObject<HTMLElement | null>;
}) {
  const loss = flightLoss(drop, usePlayerView()?.companions ?? []);
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={loss.title}
      description={loss.sentence}
      confirmLabel={loss.act}
      onConfirm={onRun}
      returnFocus={returnFocus}
    />
  );
}

/** Whether the party is on the map of the country, where running takes days and no chase plays round by round. */
function useOnMap(): boolean {
  return usePartyLocation()?.kind === 'wilderness';
}

function reasonFor(commands: EncounterCommands, type: string, memberId?: string): string | null {
  if (!commands.legal(type)) return null;
  const permission = commands.can(type, memberId);
  return permission.allowed ? null : permission.reason;
}

/**
 * The list of who speaks for the party, each with their reaction modifier and the highest first. With friends in a game
 * with no referee, the reader's own members come first, and each friend's members are under the friend's name. Choosing one of
 * those asks the friend.
 */
function SpeakerList({
  speakers,
  onChoose,
}: {
  speakers: readonly Speaker[];
  onChoose: (memberId: string) => void;
}) {
  const row = ({ id, name, reaction, player, refusal }: Speaker) => (
    <ListItem
      key={id}
      value={id}
      title={name}
      description={player !== null && refusal === null ? `Ask ${player.name}` : undefined}
      disabled={refusal !== null}
      disabledReason={refusal}
      trailing={reaction !== null && <span className={styles.popoverMeta}>Reaction {signed(reaction)}</span>}
    />
  );
  const groups = speakerGroups(speakers);
  return (
    <List aria-label="Choose a speaker" onValueChange={onChoose}>
      {groups.length === 1 && groups[0]?.player === null
        ? speakers.map(row)
        : groups.map(({ player, speakers: members }) => {
            const heading = player?.name ?? 'Your characters';
            return (
              <li key={player?.user_id ?? ''} role="presentation" className={fleeStyles.door}>
                <div aria-hidden="true">
                  <SectionLabel level="none">{heading}</SectionLabel>
                </div>
                <ul role="group" aria-label={heading} className={fleeStyles.doorRows}>
                  {members.map(row)}
                </ul>
              </li>
            );
          })}
    </List>
  );
}

function PartyOptions({
  encounter,
  party,
  commands,
  ctx,
  large,
}: {
  encounter: EncounterView;
  party: readonly MemberView[];
  commands: EncounterCommands;
  ctx: TextContext;
  /** Whether the buttons are a size larger, for a thumb, and leave out their keys. */
  large: boolean;
}) {
  // One sentence says why the person can't choose for the party, instead of the same refusal beside every choice. It's
  // here only when the row above the actions doesn't have it. Each button gives its own reason on hover and focus.
  const partyReason = useUnsaidReason(commands.partyPermission.reason);
  const noCharacter = noCharacterReason(usePermissionContext());
  const fleeing = fleeReasons(encounter, ctx);
  // Flee opens the menu while any way to flee works, and says why when none does.
  const cannotFlee = noWayToFlee(fleeing);
  const fleeRequests = useCombatUi((s) => s.fleeMenuRequests);
  const talkRequests = useCombatUi((s) => s.talkMenuRequests);
  // Below 640 pixels, a Flee list that has door rows takes the page's width. With no open door it stays today's list.
  const phone = useMediaQuery(`(max-width: ${breakpoints.phone - 1}px)`);
  const view = usePlayerView();
  const openDoor = (view?.door_targets ?? []).some((door) => door.door_open);
  // On the map, a day can pass in a friend's one order, so another state of the game closes every open choice.
  const onMap = useOnMap();
  const revision = useTableStore((s) => s.game?.revision ?? null);
  const epoch = onMap ? revision : null;
  const fleeButton = useRef<HTMLButtonElement>(null);
  const [asked, setAsked] = useState<{
    drop: 'treasure' | 'food';
    epoch: number | null;
    open: boolean;
  } | null>(null);
  // bxapi's map says who can turn undead and why not (spec 217, C-22). A member whose class never turns is left out.
  // A cleric who can't act this round (asleep, held, or paralysed) is still a turner, with bxapi's reason.
  const living = party.filter((m) => !m.conditions.includes('dead'));
  const turners = living.filter((m) => turningRejections(encounter, m.id) !== null);
  const turnReason = (memberId: string): string | null => {
    const first = turningRejections(encounter, memberId)?.[0];
    return first
      ? describeRejection({ code: first.code, params: toParamMap(first.params ?? {}) }, ctx)
      : null;
  };
  const turnable = turners.filter((m) => turnReason(m.id) === null);
  const ready = turnable.filter((m) => commands.can('turn_undead', m.id).allowed);
  const undead = encounter.groups.some((g) => !g.fled && g.count > 0 && g.categories.includes('undead'));
  const busy = (type: string) => commands.pendingType === type;
  const [speaker] = commands.speakers;
  const hostile = encounter.stance === 'hostile' || encounter.stance === 'attacks';
  const options: OptionProps[] = [];

  if (!commands.pursuit && commands.legal('parley')) {
    options.push({
      icon: 'message',
      label: 'Talk',
      keys: 't',
      disabledReason: reasonFor(commands, 'parley') ?? (speaker === undefined ? NO_SPEAKER : null),
      loading: busy('parley'),
      openRequests: talkRequests,
      popover: {
        title: 'Choose a speaker',
        content: (close) => (
          <SpeakerList
            speakers={commands.speakers}
            onChoose={(id) => {
              commands.talk(id);
              close();
            }}
          />
        ),
      },
    });
  }
  if (commands.legal('wait')) {
    options.push({
      icon: commands.pursuit ? 'footprints' : 'hourglass',
      label: commands.pursuit ? 'Keep running' : 'Wait',
      keys: 'w',
      disabledReason: reasonFor(commands, 'wait'),
      loading: busy('wait'),
      // The party chose to flee, so running on is the next act.
      primary: commands.pursuit,
      onClick: commands.wait,
    });
  }
  if (!commands.pursuit && commands.legal('evade')) {
    options.push({
      icon: 'footprints',
      label: 'Flee',
      keys: 'shift+f',
      disabledReason: reasonFor(commands, 'evade') ?? (cannotFlee ? fleeing.none : null),
      loading: busy('evade'),
      openRequests: fleeRequests,
      buttonRef: fleeButton,
      popover: {
        title: 'Flee',
        // With an open door on the party's square the list is taller, and on a phone it takes the page's width.
        className: fleeStyles.popover,
        width: phone && openDoor ? 'calc(100vw - var(--space-4))' : '300px',
        content: (close) => (
          <FleeList
            encounter={encounter}
            party={party}
            fleeing={fleeing}
            commands={commands}
            close={close}
            onLose={onMap ? (drop) => setAsked({ drop, epoch, open: true }) : null}
          />
        ),
      },
    });
  }
  if (commands.legal('engage_battle')) {
    options.push({
      icon: 'battle',
      label: commands.pursuit ? 'Turn and fight' : 'Fight',
      keys: 'f',
      disabledReason: reasonFor(commands, 'engage_battle') ?? engageReason(encounter, ctx),
      loading: busy('engage_battle'),
      // A calm group has no primary button, because the screen has no opinion of its own.
      primary: hostile && !commands.pursuit,
      onClick: commands.fight,
    });
  }
  if (!commands.pursuit && commands.legal('turn_undead') && undead && turners.length > 0) {
    // The button works when a turner bxapi accepts is one the viewer can act for (spec 217, C-24 and C-25). With
    // none that bxapi accepts, it gives the first turner's reason, and with none the viewer can act for, why not.
    const ownTurner = ready[0];
    options.push({
      icon: 'class-cleric',
      label: 'Turn undead',
      disabledReason:
        noCharacter ??
        (turnable.length === 0
          ? turnReason(turners[0]?.id ?? '')
          : ownTurner
            ? null
            : reasonFor(commands, 'turn_undead', turnable[0]?.id)),
      loading: busy('turn_undead'),
      popover:
        ready.length > 1
          ? {
              title: 'Choose who turns undead',
              content: (close) => (
                <List
                  aria-label="Choose who turns undead"
                  onValueChange={(id) => {
                    commands.turn(id);
                    close();
                  }}
                >
                  {turners.map((member) => {
                    const reason = turnReason(member.id) ?? reasonFor(commands, 'turn_undead', member.id);
                    return (
                      <ListItem
                        key={member.id}
                        value={member.id}
                        title={member.name}
                        disabled={reason !== null}
                        disabledReason={reason}
                      />
                    );
                  })}
                </List>
              ),
            }
          : undefined,
      onClick: () => ownTurner && commands.turn(ownTurner.id),
    });
  }
  const calm = encounter.stance === 'indifferent' || encounter.stance === 'friendly';
  if (calm && !commands.pursuit && commands.legal('part_ways')) {
    options.push({
      icon: 'arrow-left',
      label: 'Part ways',
      disabledReason: reasonFor(commands, 'part_ways'),
      loading: busy('part_ways'),
      onClick: commands.partWays,
    });
  }

  return (
    <div className={styles.optionsBlock}>
      {partyReason && <p className={styles.partyReason}>{partyReason}</p>}
      {onMap && encounter.groups.some(pursues) && (
        <p className={styles.partyReason}>If another order takes a round, the party stops running.</p>
      )}
      <ul className={styles.options} aria-label="Encounter actions">
        {options.map((option) => (
          <Option key={option.label} {...option} large={large} epoch={epoch} />
        ))}
      </ul>
      {asked !== null && (
        <LossDialog
          drop={asked.drop}
          open={asked.open && asked.epoch === epoch}
          onClose={() => setAsked({ ...asked, open: false })}
          onRun={() => commands.flee({ drop: asked.drop })}
          returnFocus={fleeButton}
        />
      )}
    </div>
  );
}

// Referee facts ------------------------------------------------------------------------------------------------

function RefereeFacts({ events }: { events: AnyEvent[] }) {
  const ctx = useTextContext();
  const lines: string[] = [];
  for (const event of events) {
    if (event.event_type === 'reaction_rolled') {
      const roll = typeof event.roll === 'number' ? event.roll : 0;
      const modifier = typeof event.modifier === 'number' ? event.modifier : 0;
      const total = typeof event.total === 'number' ? event.total : roll + modifier;
      const result = typeof event.result === 'string' ? stanceLabel(event.result).toLowerCase() : '';
      lines.push(`Reaction roll: ${roll} ${signed(modifier)} = ${total}, ${result}.`);
    } else if (event.event_type === 'surprise_rolled') {
      const described = describeEvent(event, ctx);
      if (described !== null) lines.push([described.text, described.detail].filter(Boolean).join(' '));
    }
  }
  if (lines.length === 0) return null;
  return (
    <ul className={styles.refereeFacts}>
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}
