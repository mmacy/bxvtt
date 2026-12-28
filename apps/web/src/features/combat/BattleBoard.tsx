import type { EncounterView } from '@bxvtt/shared/bxapi';
import { BxvttProblemError } from '@bxvtt/shared/client';
import { partyMovesAbout } from '@bxvtt/shared/protocol';
import {
  PROBLEM_CODES,
  type DeclarationBody,
  type DeclarationsState,
  type GameEntry,
  type ResolveFailure,
} from '@bxvtt/shared/protocol';
import {
  capitalizeFirst,
  conditionLabel,
  contextFromPlayerView,
  joinList,
  memberName,
  type TextContext,
} from '@bxvtt/shared/text';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import {
  battleRound,
  describeProblem,
  formatShortcut,
  kindPhrase,
  PersonToken,
  useCaller,
  useAway,
  useCanDeclare,
  useCanResolveRound,
  useAwayPeople,
  useDeclarations,
  useEncounter,
  useFeed,
  playedFeed,
  useFullEquipmentCatalog,
  useIsReferee,
  useIsYours,
  useMember,
  useNoReferee,
  useParty,
  usePlayerView,
  usePreferences,
  useReduceMotion,
  useRefereeLens,
  useRefereeState,
  useRevision,
  useSendDeclaration,
  useTableSettings,
  useTableStoreApi,
  useTextContext,
  YoursBadge,
} from '@/app';
import {
  Avatar,
  Badge,
  Banner,
  breakpoints,
  Button,
  ConfirmDialog,
  cx,
  DropdownMenu,
  HpBar,
  Icon,
  IconButton,
  useMediaQuery,
  toast,
  Tooltip,
  type IconName,
} from '@/ui';
import { memberCasts } from './casting';
import { useSpellScene } from './companionSpells';
import { CONFUSED } from './confusion';
import { Composer } from './Composer';
import { closeEncounter, gameGaveWay, openEncounter } from './encounterEnd';
import { distanceLine, useLaneRows } from './lane';
import { rememberDeclarations, useCombatMemory } from './memory';
import {
  declarationBody,
  describeDeclaration,
  catalogItemKinds,
  fallenCreatures,
  repeatableDeclaration,
  memberGear,
  blockedNote,
  blockedReason,
  blockingMembers,
  ROUND_REFUSED_REASON,
  refusalTexts,
  stealthLists,
  currentProjection,
  DISTANCE_REFUSALS,
  rangeFacts,
  type ItemKind,
  type MemberGear,
} from './model';
import { opensWithFreeRound, useOpening } from './opening';
import { useBattlePeople, useCombatPeople, type BattlePerson, type CombatPeople } from './people';
import { useViewportWidth } from './phoneView';
import { PlaybackStrip, stripHasContent } from './PlaybackStrip';
import { trackFromView, type TrackMember } from './playback';
import {
  deserterCandidates,
  isPlainClose,
  quickCandidates,
  standingAttacks,
  useQuickActions,
  type OfferInput,
  type QuickAction,
  type QuickAnswer,
} from './quick';
import { RangeTrack } from './RangeTrack';
import { useRowOrder } from './rowOrder';
import { MonsterRoster, RefereeActions } from './RefereeTools';
import { useCombatUi } from './state';
import { usePlayback, usePlaybackStory, usePublishPlayback } from './usePlayback';
import { FightLastStanding } from './FightLastStanding';
import { useOrderGiver, useRoundWaitLine, useWaitingFor, waitingNames } from './waiting';
import { useMemorySession, useRecordSnapshots } from './useSnapshots';
import styles from './combat.module.css';

const BATTLE_EVENTS = new Set([
  'battle_round',
  'attack_rolled',
  'damage_dealt',
  'monster_fled',
  'encounter_group_joined',
]);

/** A resolved round, or anything else that happens in the fight, such as the monsters' free round. */
function isRound(entry: GameEntry): boolean {
  return (
    entry.command_type === 'resolve_battle_round' ||
    entry.events.some((e) => BATTLE_EVENTS.has(e.event_type)) ||
    opensWithFreeRound(entry.events)
  );
}

export type { QuickAction } from './quick';

/** The kind of each equipment catalog entry that a declaration words by its kind, once the catalog has loaded. */
function useCatalogItemKinds(): ReadonlyMap<string, ItemKind> | undefined {
  const catalog = useFullEquipmentCatalog().data;
  return useMemo(() => (catalog ? catalogItemKinds(catalog.items) : undefined), [catalog]);
}

/**
 * Each offer for the members this user declares for and who haven't declared, and whether bxapi's answer for the
 * current state is still out: last round's action, or a suggestion when this browser's "Suggest actions" setting is
 * on. The board and the action bar build the same lists, so they share one set of preview requests.
 *
 * @param enabled - Whether to ask, such as not once the battle has ended.
 */
export function useBattleQuickActions(enabled: boolean): QuickAnswer {
  const encounter = useEncounter();
  const fighters = useBattlePeople();
  const declarations = useDeclarations();
  const revision = useRevision();
  const ctx = useTextContext();
  const people = useCombatPeople();
  const suggest = usePreferences((s) => s.suggestActions);
  const projection = currentProjection(declarations, revision);
  const { lists, gear } = useMemo(() => {
    const result: Record<string, OfferInput> = {};
    const gearOf: Record<string, MemberGear> = {};
    if (encounter === null) return { lists: result, gear: gearOf };
    const declared = declarations?.declared ?? [];
    const backStab = stealthLists(encounter, projection).canBackStab;
    for (const { person, sheet: member } of fighters) {
      if (
        member === null ||
        !encounter.declarers.includes(member.id) ||
        declared.includes(member.id) ||
        // A deserter's only control is the offer, so someone who stands in for their player has it too.
        !(people.isMine(member.id) || (person.deserting && people.standsIn(member.id)))
      )
        continue;
      if (person.deserting) {
        gearOf[member.id] = memberGear(member, ctx);
        result[member.id] = { previous: null, suggestions: deserterCandidates(member.name) };
        continue;
      }
      const last = declarations?.previous?.[member.id] ?? null;
      const gear = memberGear(member, ctx);
      const previous = last === null ? null : repeatableDeclaration(last, encounter, gear);
      if (previous === null && !suggest) continue;
      gearOf[member.id] = gear;
      const candidates = () =>
        quickCandidates(member, encounter, gear, {
          casts: memberCasts(member),
          canBackStab: backStab.includes(member.id),
        });
      result[member.id] = {
        previous,
        suggestions: suggest ? candidates() : null,
        ...(!suggest && previous !== null && isPlainClose(previous)
          ? { standing: standingAttacks(candidates()) }
          : {}),
      };
    }
    return { lists: result, gear: gearOf };
  }, [encounter, fighters, declarations, projection, people, ctx, suggest]);
  const state = `${revision ?? ''}|${JSON.stringify(declarations?.declarations ?? {})}`;
  const view = usePlayerView();
  const itemKinds = useCatalogItemKinds();
  const scene = useMemo(
    () => ({ fallen: fallenCreatures(encounter), view, encounter, itemKinds }),
    [encounter, view, itemKinds],
  );
  return useQuickActions(lists, gear, ctx, state, enabled && encounter !== null, scene);
}

/** The icon of each kind of suggestion. */
export const QUICK_ICONS: Record<QuickAction['kind'], IconName> = {
  melee: 'weapon-sword',
  missile: 'weapon-bow',
  cast: 'spell',
  close: 'footprints',
  hold: 'pause',
  flee: 'footprints',
};

/**
 * What the offer's button does, for its tooltip: declare last round's action again, declare the suggestion, or open
 * the member's spells. An offer with a note of its own gives that instead: bxapi's reason, for a "Close in on"
 * suggestion that takes the place of a refused close and attack, and what a deserter does.
 */
export function quickTooltip(quick: QuickAction, name: string): string {
  if (quick.source === 'previous') return `Declare last round's action again for ${name}`;
  if (quick.note) return quick.note;
  return quick.body ? `Declare this for ${name}` : `Open ${name}'s spells to choose one to declare`;
}

/** The icon of an offer's button: the repeat icon for last round's action, and the action's icon otherwise. */
export function offerIcon(quick: QuickAction): IconName {
  return quick.source === 'previous' ? 'rotate' : QUICK_ICONS[quick.kind];
}

/** An offer that a member can declare with one press, for **Declare all**. */
export interface ReadyOffer {
  memberId: string;
  label: string;
  body: DeclarationBody;
}

/**
 * The offers that **Declare all** declares, in the given order: each enabled one with an action. A caster's offer that
 * only opens their spells doesn't count.
 *
 * @param quicks - The offers, by member, from {@link useBattleQuickActions}.
 * @param memberIds - The members this user declares for who haven't declared, in marching order.
 */
export function readyOffers(quicks: QuickAnswer, memberIds: readonly string[]): ReadyOffer[] {
  return memberIds.flatMap((memberId) => {
    const offer = quicks.actions?.[memberId];
    return offer?.body && !offer.refused ? [{ memberId, label: offer.label, body: offer.body }] : [];
  });
}

/** The tooltip of **Declare all**: each person and their action, one to a line. */
export function declareAllTooltip(offers: readonly ReadyOffer[], ctx: TextContext): ReactNode {
  return offers.map(({ memberId, label }, index) => (
    <span key={memberId} className={styles.tooltipLine}>
      {index > 0 && ' '}
      {memberName(memberId, ctx)}: {label}.
    </span>
  ));
}

/**
 * Declares several offers, one at a time in their order. bxapi judges each beside the ones saved so far, so a later
 * one can come back refused, and its row then says why. Someone else can declare for one of the members meanwhile, or
 * resolve the round, so the loop leaves out whoever has declared and ends with the round that the offers are for.
 */
export function useDeclareAll(): {
  declareAll: (offers: readonly ReadyOffer[]) => Promise<void>;
  busy: boolean;
} {
  const { declare } = useSendDeclaration();
  const store = useTableStoreApi();
  const [busy, setBusy] = useState(false);
  const declareAll = async (offers: readonly ReadyOffer[]) => {
    setBusy(true);
    const round = store.getState().declarations?.round ?? null;
    try {
      for (const { memberId, body } of offers) {
        const now = store.getState().declarations;
        if (now === null || now.round !== round) return;
        if (now.declared.includes(memberId)) continue;
        const result = await declare(memberId, body, { display: 'inline' });
        if (result.status !== 'error') continue;
        // The round resolved while this declaration was on its way, and the board shows that.
        if (result.problem.code === 'revision_conflict') return;
        toast.error(result.problem.title, {
          description: result.problem.detail,
          id: `problem-${result.problem.code}`,
        });
      }
    } finally {
      setBusy(false);
    }
  };
  return { declareAll, busy };
}

/**
 * The longest a round's playback waits for the next round's declarations after its feed entry and game state have
 * arrived, in milliseconds. They normally follow at once, so a longer wait means they were lost.
 */
export const DECLARATIONS_WAIT_MS = 2000;

/** The encounter while it is a battle by range, which is all the board shows and remembers. */
export function battleOnly(encounter: EncounterView | null): EncounterView | null {
  return encounter?.in_battle && encounter.tactical == null ? encounter : null;
}

/**
 * The battle overlay: the range track, each member's declaration for the round, who the table waits for, the
 * resolve control, and the playback of each resolved round.
 */
export function BattleBoard() {
  const viewEncounter = useEncounter();
  // The battle, while one runs. A pursuit after the party flees is an encounter, not a battle, and a fight that has moved
  // to the grid is another board's.
  const liveEncounter = battleOnly(viewEncounter);
  const sessionId = useMemorySession();
  // When the round that ends the battle resolves, the view has no battle any more, but the shell keeps the board
  // on screen while that round plays back. The board then shows the battle as it last stood.
  const lastBattle = useCombatMemory(
    (s) =>
      s.snapshots
        .filter((snap) => snap.sessionId === sessionId && battleOnly(snap.encounter) !== null)
        .at(-1) ?? null,
  );
  const encounter = liveEncounter ?? lastBattle?.encounter ?? null;
  const party = useParty();
  const view = usePlayerView();
  const refereeState = useRefereeState();
  const declarations = useDeclarations();
  const revision = useRevision();
  const projection = currentProjection(declarations, revision);
  const ctx = useTextContext();
  const reduce = useReduceMotion();
  const lens = useRefereeLens();
  const store = useTableStoreApi();
  const composing = useCombatUi((s) => s.composing);
  const setComposing = useCombatUi((s) => s.setComposing);
  const collapsed = useCombatUi((s) => s.collapsed);
  const setCollapsed = useCombatUi((s) => s.setCollapsed);
  const setPlayback = useCombatUi((s) => s.setPlayback);
  const refereeOpen = useCombatUi((s) => s.refereeOpen);
  const setRefereeOpen = useCombatUi((s) => s.setRefereeOpen);
  const listId = useId();
  const phone = useMediaQuery(`(max-width: ${breakpoints.phone - 1}px)`);

  // A composer belongs to the round it was opened in. When that round resolves, it closes, so the next round never
  // opens with a stale composer. One opened during playback is already for the new round, and it stays.
  const declaringRound = useDeclarations()?.round ?? 0;
  const opened = useRef<{ composing: string | null; round: number }>({ composing, round: declaringRound });
  useEffect(() => {
    const before = opened.current;
    if (composing !== null && composing === before.composing && declaringRound > before.round) {
      opened.current = { composing: null, round: declaringRound };
      setComposing(null);
      return;
    }
    if (composing !== before.composing) opened.current = { composing, round: declaringRound };
  }, [composing, declaringRound, setComposing]);

  // No order for the range track is open once the fight is on the grid.
  const onGrid = viewEncounter?.tactical != null;
  useEffect(() => {
    if (onGrid) {
      setComposing(null);
      setRefereeOpen(false);
    }
  }, [onGrid, setComposing, setRefereeOpen]);

  useRecordSnapshots(battleOnly);

  // The playback of a round reads which group each member aimed at. Last round's declarations come from the server,
  // so a reload still has them.
  useEffect(() => {
    if (!declarations?.active) return;
    // `round` is bxapi's count of resolved rounds, so `previous` is round `round`, and the stored declarations are
    // for round `round + 1`, the one being declared (N-1).
    const round = declarations.round ?? 0;
    if (declarations.previous) rememberDeclarations(sessionId, round, declarations.previous);
    const bodies: Record<string, DeclarationBody> = {};
    for (const [memberId, declaration] of Object.entries(declarations.declarations))
      bodies[memberId] = declarationBody(declaration);
    rememberDeclarations(sessionId, round + 1, bodies);
  }, [declarations, sessionId]);

  const rememberedDeclarations = useCombatMemory((s) => s.declarations);
  const feed = useFeed();
  const battleStart = useMemo(
    () =>
      playedFeed(feed)
        .filter((e) => e.kind === 'game' && e.events.some((ev) => ev.event_type === 'battle_started'))
        .at(-1)?.seq ?? 0,
    [feed],
  );
  const startPaused = usePreferences((s) => s.startPaused);
  // The server sends a round's feed entry, then the game state it produced, then the next round's declarations.
  // The round starts playing only once all three are here, so the board changes once, in one render, when the
  // result arrives: the footer shows the next round, or in the last round the rows lose their controls and the
  // footer goes, in the same render as the first beat.
  // A declaration saved just before the round resolved can answer with an older state afterwards, so the board
  // waits for the newest revision the declarations have reached, and a round that started never stops.
  const declaredAt = declarations?.active ? declarations.revision : null;
  const [declaredHigh, setDeclaredHigh] = useState(declaredAt);
  if (declaredAt !== null && (declaredHigh === null || declaredAt > declaredHigh))
    setDeclaredHigh(declaredAt);
  // Declarations that never come, as when their push fails, hold the round back only briefly.
  useEffect(() => {
    if (declaredAt === null || revision === null || (declaredHigh ?? 0) >= revision) return;
    const timer = setTimeout(() => setDeclaredHigh(revision), DECLARATIONS_WAIT_MS);
    return () => clearTimeout(timer);
  }, [declaredAt, declaredHigh, revision]);
  // A battle that has moved to the grid has no next round by range to wait for.
  const waitForDeclarations = declaredAt !== null && !onGrid;
  const accept = useCallback(
    (entry: GameEntry) =>
      isRound(entry) &&
      entry.session_id === sessionId &&
      (revision === null || entry.revision <= revision) &&
      (!waitForDeclarations || entry.revision <= (declaredHigh ?? 0)),
    [sessionId, revision, waitForDeclarations, declaredHigh],
  );
  const afterSeq = useOpening();
  const playback = usePlayback({
    accept,
    ...(afterSeq === undefined ? {} : { afterSeq }),
    history: true,
    historyFrom: battleStart,
    pauseNew: startPaused,
  });
  // Before paint, so the action bar never shows a control for the next round in the frame a round starts.
  useLayoutEffect(() => {
    setPlayback(playback.playing, playback.playing ? playback.skip : null, playback.fresh);
  }, [playback.playing, playback.skip, playback.fresh, setPlayback]);
  useEffect(() => () => setPlayback(false, null), [setPlayback]);
  // The beat count, for Back to the battle while a phone player looks at the map.
  const setBeatOf = useCombatUi((s) => s.setBeatOf);
  const beatTotal = playback.current?.beats.length ?? 0;
  const beatPlaying = playback.current !== null;
  const beatIndex = playback.beatIndex;
  useEffect(() => {
    setBeatOf(beatPlaying ? { index: beatIndex + 1, total: beatTotal } : null);
  }, [beatPlaying, beatIndex, beatTotal, setBeatOf]);
  useEffect(
    () => () => {
      setBeatOf(null);
      useCombatUi.getState().setMapShown(false);
    },
    [setBeatOf],
  );
  // The shell holds its end screen, the top bar shows the playing round, and the party panel follows the beats.
  usePublishPlayback(playback, party);
  // The story has each line of a round once its beat plays.
  usePlaybackStory(playback, isRound);

  // A collapsed board: while a round plays back, and while the last round of a battle that has ended plays, it never gets
  // shorter than it was at rest before the round, so its top edge doesn't move when the result arrives, between
  // beats, or when the rows lose their controls and the footer goes in the last round. The render that brings the
  // result has already changed the board, so the height comes from the last render at rest. Collapse, Expand, and
  // opening or closing a composer are the player's own changes, so the board follows them. The shell unmounts
  // the board once this viewer's playback of the last round ends.
  const board = useRef<HTMLDivElement>(null);
  const restHeight = useRef<number | null>(null);
  const held = useRef<{ height: number; key: string } | null>(null);
  // The revision the battle ended at. Someone may act before this viewer's playback ends, and the summary is of
  // the battle, not of that command.
  const endRevision = useRef<number | null>(null);
  const ended = liveEncounter === null;
  // A new window width, as when a phone rotates, lays the board out anew, so the held height goes with it.
  const viewportWidth = useViewportWidth();
  const holdKey = `${String(collapsed)}|${composing ?? ''}|${viewportWidth}`;
  useLayoutEffect(() => {
    const node = board.current;
    if (!node) return;
    // An open board fills the stage in every state, so there is no height to hold, and one from before a resize would
    // make it taller than the stage (#136).
    if (phone || !collapsed) {
      node.style.minHeight = '';
      held.current = null;
      restHeight.current = null;
      return;
    }
    if (!playback.playing && !ended) {
      node.style.minHeight = '';
      held.current = null;
      restHeight.current = node.getBoundingClientRect().height;
      return;
    }
    if (held.current !== null && held.current.key !== holdKey) {
      node.style.minHeight = '';
      held.current = null;
      restHeight.current = null;
    }
    const height = Math.max(
      held.current?.height ?? restHeight.current ?? 0,
      node.getBoundingClientRect().height,
    );
    held.current = { height, key: holdKey };
    node.style.minHeight = `${height}px`;
  });
  useLayoutEffect(() => {
    // A pursuit can turn back into a battle while the board is still up, and that battle ends on its own.
    if (!ended) {
      endRevision.current = null;
      return;
    }
    if (endRevision.current === null) endRevision.current = store.getState().game?.revision ?? null;
  }, [ended, store]);

  // When the battle ends and its last round has played, the summary takes the board's place over the map. A battle
  // that ends before a round resolves, as when the referee breaks it off, closes as an encounter with no battle does.
  // A layout cleanup runs while the board is still in the page, so it can tell whether focus was inside it.
  useLayoutEffect(() => {
    const afterSeq = store.getState().modeStartSeq;
    openEncounter();
    return () => {
      useCombatUi.getState().setComposing(null);
      const mode = store.getState().game?.mode;
      if (!gameGaveWay(store, sessionId) && partyMovesAbout(mode))
        closeEncounter(
          store,
          afterSeq,
          document.activeElement?.closest<HTMLElement>('[data-battle-board]') ?? null,
          { played: true, endRevision: endRevision.current },
        );
    };
  }, [store, sessionId]);

  const liveTrack = useMemo(
    () =>
      trackFromView(encounter, party, {
        companions: view?.companions,
        marching_order: view?.marching_order,
        referee: refereeState,
      }),
    [encounter, party, view, refereeState],
  );
  const refusals = useMemo(
    () => refusalTexts(declarations?.refusals ?? [], ctx, declarations?.declarations),
    [declarations, ctx],
  );
  // The board asks for the next round's quick actions while a round plays back, so they are ready when it ends. The
  // rows show them only once the playback ends, since until then they show the beat on screen.
  const quicks = useBattleQuickActions(liveEncounter !== null);
  const laneRows = useLaneRows();
  const setMapShown = useCombatUi((s) => s.setMapShown);
  // Back to the battle hands focus back to Map, which the player left the battle view with.
  const mapShown = useCombatUi((s) => s.mapShown);
  const mapButton = useRef<HTMLButtonElement>(null);
  const wasMapShown = useRef(mapShown);
  useEffect(() => {
    if (wasMapShown.current && !mapShown) mapButton.current?.focus();
    wasMapShown.current = mapShown;
  }, [mapShown]);
  // The board scrolls as one, so each round that starts playing scrolls it to its top, where the track and the strip
  // show together.
  const playingSeq = playback.current?.seq ?? null;
  useEffect(() => {
    if (playingSeq !== null) board.current?.scrollTo?.({ top: 0 });
  }, [playingSeq]);
  // A row's controls go while a round plays back for the first time. When the control a keyboard user was on goes with them, focus
  // moves to the playback strip's first control that works, Play or Pause, rather than to the page.
  const focusInList = useRef(false);
  // The monsters' free round at the start of a battle has no number, and the board shows it as it shows any round.
  const opens = playback.fresh && opensWithFreeRound(playback.current?.events ?? []);
  const roundShown = playback.fresh && (opens || playback.current?.digest.round != null);
  useLayoutEffect(() => {
    if (!roundShown || !focusInList.current) return;
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    focusInList.current = false;
    board.current
      ?.querySelector<HTMLElement>(`.${styles.stripSlot} button:not([aria-disabled='true'])`)
      ?.focus({ preventScroll: true });
  }, [roundShown]);

  // When a round that the reader hadn't seen before comes to rest, whoever had focus in the board, or nowhere, acts next in
  // the rows or the footer: on **Declare all** when it's there, and otherwise on the first member who has yet to declare.
  // The strip gives its focus to Replay as the round rests, so focus moves on from there. A replay keeps it.
  const wasFresh = useRef(false);
  const toAct = useRef(false);
  const offersPending = quicks.pending;
  useLayoutEffect(() => {
    const resting = !playback.playing;
    if (wasFresh.current && resting) toAct.current = liveEncounter !== null;
    wasFresh.current = playback.fresh || (wasFresh.current && !resting);
    if (!toAct.current || !resting) return;
    const active = document.activeElement;
    const node = board.current;
    const free =
      active === null ||
      active === document.body ||
      active === node ||
      active.closest(`.${styles.stripSlot}`) !== null;
    if (!free || node === null) {
      toAct.current = false;
      return;
    }
    const next = node.querySelector<HTMLElement>('[data-declare-all]');
    // The offers for the round are still on their way, and Declare all comes with them.
    if (next === null && offersPending) return;
    toAct.current = false;
    (next ?? node.querySelector<HTMLElement>('[data-to-declare] button:not([aria-disabled="true"])'))?.focus({
      preventScroll: next !== null,
    });
  });

  // A played round's rows read the scene from the round's start: its group counts, its fallen, and each member's
  // gear, so no row says that a monster fell or a flask is gone before the beat that shows it (spec 218, N-13).
  // It's the same round the rows lock to below (`lockedRound`), worked out before the board's early return.
  const roundStart = roundShown && playback.playing ? (playback.current?.before ?? null) : null;
  // The people come from there too, because a retainer who deserts leaves the party in the entry that ends the fight.
  const heldParty = roundStart ?? (liveEncounter === null ? lastBattle : null);
  const people = useCombatPeople(heldParty);
  const fighters = useBattlePeople(heldParty);
  const { short, rows } = useRowOrder(fighters, people.isOwn, battleStart);
  const playedScene = useMemo(() => {
    if (roundStart === null) return null;
    const startCtx = contextFromPlayerView(
      {
        encounter: roundStart.encounter,
        party: roundStart.party,
        companions: [...(roundStart.companions ?? [])],
      },
      ctx,
    );
    return {
      ctx: startCtx,
      fallen: fallenCreatures(roundStart.encounter),
      encounter: roundStart.encounter,
    };
  }, [roundStart, ctx]);
  if (encounter === null) return null;
  // The game ended in this round, and the shell keeps the board up while the round plays back.
  const holding = liveEncounter === null;
  // While a round plays back, the heading names that round, as the top bar does. Then it names the next one.
  const playingRound = playback.playing ? (playback.current?.digest.round ?? null) : null;
  // Until the first playback of a round rests, the rows and the footer show that round: each member's declaration
  // from it, and no count or controls for the next round, so nothing on screen runs ahead of the beats (D-9). A step
  // back or a replay of a round the viewer has watched can't run ahead, so the rows, the footer, and an open
  // composer stay as they were.
  const lockedRound = playback.fresh ? playingRound : null;
  const playedDeclaration = (memberId: string): DeclarationBody | null => {
    if (lockedRound === null) return null;
    if (declarations?.previous && (declarations.round ?? 0) === lockedRound)
      return declarations.previous[memberId] ?? null;
    const remembered = rememberedDeclarations[`${sessionId}:${memberId}`];
    return remembered?.round === lockedRound ? remembered.declaration : null;
  };
  // Who declared in the round on screen in place of a member's own player.
  const playedSeq = lockedRound === null ? null : playback.current?.seq;
  const playedEntry = feed.find((entry) => entry.seq === playedSeq);
  const stoodInRound = playedEntry?.kind === 'game' ? (playedEntry.stood_in ?? []) : [];
  // The monsters' free round is over in the view, which then counts it, so the heading names it by that count.
  const round =
    playingRound ?? (opens && encounter.battle_round ? encounter.battle_round : battleRound(encounter)) ?? 1;
  const declarers = declarations?.declarers ?? encounter.declarers;
  const declared = declarations?.declared ?? [];
  const mine = declarers.filter((id) => people.isMine(id));
  // Once the round that moves the fight to the grid has played, everyone stays where it left them until the grid opens. The
  // view has no distances for the range track any more.
  const left = playback.last?.movesToGrid ? (playback.last.states.at(-1) ?? null) : null;
  const track = playback.track ?? left ?? liveTrack;
  // A phone has no collapsed board: Map takes its place.
  const folded = collapsed && !phone;
  // Every control in the phone battle view is at least the medium size, for touch.
  const size = phone ? 'md' : 'sm';
  // With more than four rows, the last result makes room for a member's open choices, so the rows that wait stay in view.
  const makesRoom = !phone && composing !== null && rows.length > TWO_LINE_ROWS;
  const nextUndeclared = (after: string) => {
    const order = mine.filter((id) => !declared.includes(id) && id !== after);
    return order[0] ?? null;
  };

  return (
    <div
      ref={board}
      // At 640 px and wider the expanded board fills the stage for the whole battle and scrolls as one, so
      // opening a composer or a footer line never changes its size (spec 217, K-16, #118).
      className={cx(styles.board, phone && styles.boardFull, !phone && !collapsed && styles.boardFixed)}
      aria-label={`Battle, round ${round}`}
      role="region"
      tabIndex={-1}
      data-battle-board=""
      onKeyDownCapture={oncePerPress}
    >
      <header className={cx(styles.boardHead, styles.headKeepClose)}>
        <div className={styles.boardTitle}>
          <Icon name="battle" size={18} />
          {/* A phone's top bar is right above the board, and shows the round. */}
          <h2 className={cx(styles.heading, phone && 'visually-hidden')}>Round {round}</h2>
          {!holding && encounter.party_free_round && (
            <Badge tone="success" icon="flag">
              Free round
            </Badge>
          )}
          {lens && (
            <Badge tone="referee" appearance="outline">
              Referee lens
            </Badge>
          )}
        </div>
        {lens && !holding && (
          <Button
            size={size}
            variant={refereeOpen ? 'secondary' : 'ghost'}
            icon="referee"
            aria-expanded={refereeOpen}
            onClick={() => setRefereeOpen(!refereeOpen)}
          >
            Monsters
          </Button>
        )}
        {/* Board options stays during the last round, because a control that goes would give the result away. */}
        <BoardOptions phone={phone} />
        {phone ? (
          <Button ref={mapButton} size="md" variant="ghost" icon="map" onClick={() => setMapShown(true)}>
            Map
          </Button>
        ) : (
          <Button
            size="sm"
            variant="ghost"
            iconEnd={collapsed ? 'chevron-up' : 'chevron-down'}
            aria-label={collapsed ? 'Expand the battle board' : 'Collapse the battle board'}
            aria-expanded={!collapsed}
            // The list is only in the document while the board is expanded, as the kit's disclosures do it.
            aria-controls={collapsed ? undefined : listId}
            onClick={() => setCollapsed(!collapsed)}
          >
            {collapsed ? 'Expand' : 'Collapse'}
          </Button>
        )}
      </header>

      {folded ? (
        // A short track could fit the formation only by rearranging it, so the collapsed board says where each
        // group stands instead. The strip announces each beat, so this line stays quiet.
        <p className={styles.distanceLine} aria-live="off">
          {distanceLine(track)}
        </p>
      ) : (
        <RangeTrack
          wilderness={view?.location.kind === 'wilderness'}
          track={track}
          colors={people.colors}
          focus={playback.beat?.focus}
          pops={playback.beat?.pops}
          popKey={playback.current ? `${playback.current.seq}-${playback.beatIndex}` : undefined}
          selected={composing}
          animate={!reduce}
          laneRows={laneRows}
          planned={playback.track ? null : (projection?.advance_feet ?? null)}
          plannedRanks={playback.track ? null : (projection?.ranks ?? null)}
        />
      )}

      {/* The strip stays while a composer is open, so the last round's result and Replay never leave the board. Its
          slot keeps one height while a round plays, and with no result to show yet there is no slot. On a phone,
          during playback it sticks to the bottom of the view, so the beat stays in sight wherever the player has
          scrolled. */}
      {stripHasContent(playback, ctx) && !(makesRoom && !playback.playing) && (
        <div
          className={cx(
            styles.stripSlot,
            !playback.playing && styles.stripRest,
            phone && playback.playing && styles.stripStuck,
          )}
        >
          <PlaybackStrip playback={playback} ctx={ctx} />
        </div>
      )}

      <FightLastStanding />

      {!folded && (
        <>
          {/* While a round plays back, the rows and the footer show that round, with no controls for the next
              one, and dim so the eye goes to the playback (D-9). */}
          <ul
            id={listId}
            className={cx(
              styles.memberList,
              !phone && rows.length > TWO_LINE_ROWS && styles.lineList,
              lockedRound !== null && styles.playedList,
            )}
            aria-label="Actions this round"
            onFocus={() => {
              focusInList.current = true;
            }}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) focusInList.current = false;
            }}
          >
            {rows.map((fighter) => {
              const { person: member } = fighter;
              return (
                <MemberRow
                  key={member.id}
                  fighter={fighter}
                  short={short && !people.isOwn(member.id)}
                  oneLine={!phone && rows.length > TWO_LINE_ROWS}
                  encounter={encounter}
                  declarations={onGrid ? null : declarations}
                  outdoors={view?.location.kind === 'wilderness'}
                  planned={projection?.advance_feet[member.id]}
                  people={people}
                  ctx={ctx}
                  refusals={refusals.byMember[member.id] ?? []}
                  quick={quicks.actions?.[member.id] ?? null}
                  quickPending={quicks.pending}
                  attackKind={projection?.attack_kinds?.[member.id] ?? null}
                  shown={playback.track?.members[member.id] ?? null}
                  playing={playback.track !== null}
                  playedRound={lockedRound !== null || opens}
                  played={playedDeclaration(member.id)}
                  playedBy={stoodInRound.find((stand) => stand.member_id === member.id)?.user_id ?? null}
                  playedScene={playedScene}
                  ended={holding}
                  composing={composing === member.id}
                  onCompose={(open) => setComposing(open ? member.id : null)}
                  onDeclared={() => setComposing(nextUndeclared(member.id))}
                />
              );
            })}
          </ul>
          {lens && refereeOpen && !holding && (
            <section className={styles.refereeBlock} aria-label="Monsters and referee tools">
              <MonsterRoster encounter={encounter} />
              <RefereeActions />
            </section>
          )}
        </>
      )}

      {!holding && !folded && !opens && (
        <RoundFooter
          phone={phone}
          declarers={declarers}
          declared={declared}
          mine={mine}
          general={refusals.general}
          refused={blockingMembers(declarations?.refusals ?? [], declarers)}
          unchecked={declarations?.preview_unavailable === true}
          failed={declarations?.resolve_failed ?? null}
          ctx={ctx}
          playing={playback.playing}
          playingRound={lockedRound}
          quicks={quicks}
          people={people}
          immobile={encounter.immobile ?? []}
        />
      )}
    </div>
  );
}

/**
 * Lets a held Enter press a button once. Focus moves to the next member's first choice with each declaration, so
 * a held key would declare for everyone, and then resolve the round, before anyone could read what it declares.
 */
function oncePerPress(event: KeyboardEvent<HTMLElement>): void {
  if (!event.repeat || event.key !== 'Enter') return;
  if (event.target instanceof HTMLElement && event.target.closest('button') !== null) event.preventDefault();
}

/** The board's options for this browser: whether the rows suggest actions. A phone gets the larger control. */
function BoardOptions({ phone }: { phone: boolean }) {
  const suggest = usePreferences((s) => s.suggestActions);
  const setPreference = usePreferences((s) => s.set);
  return (
    <DropdownMenu
      align="end"
      trigger={
        <IconButton size={phone ? 'md' : 'sm'} variant="ghost" icon="settings" label="Board options" />
      }
      items={[
        {
          type: 'checkbox',
          label: 'Suggest actions',
          checked: suggest,
          onCheckedChange: (checked: boolean) => setPreference('suggestActions', checked),
        },
      ]}
    />
  );
}

/**
 * Why a member doesn't declare, in the words the party panel uses: "Dead" for a dead member, the condition for a
 * member who is alive but can't act, such as "Asleep", and "Unconscious" at 0 hit points with no condition.
 */
export function outOfActionText(member: { conditions: readonly string[]; current_hp?: number }): string {
  if (member.conditions.includes('dead')) return conditionLabel('dead');
  const conditions = member.conditions.map((c) => conditionLabel(c));
  if (conditions.length > 0) return `${joinList(conditions)}: can't act this round`;
  if (member.current_hp !== undefined && member.current_hp <= 0) return 'Unconscious';
  return "Can't act this round";
}

function WaitingSummary({ waiting, people }: { waiting: string[]; people: CombatPeople }) {
  const groups = useWaitingFor(waiting, people);
  // The note under the progress line says when everyone has declared.
  if (groups.length === 0) return null;
  return (
    <span className={styles.waiting}>
      <span className={styles.waitingLabel}>Waiting for</span>
      {groups.map((group) => (
        <span key={group.key} className={styles.waitingOwner}>
          <Avatar name={group.name} color={group.color} size="xs" decorative />
          <span>
            {group.label}
            <span className={styles.waitingMembers}> ({waitingNames(group.members)})</span>
          </span>
        </span>
      ))}
    </span>
  );
}

interface MemberRowProps {
  fighter: BattlePerson;
  /** Whether the row takes one short line, for someone this user doesn't declare for in a large party. */
  short: boolean;
  /** Whether the row takes one line with every control, in a party too large for two lines each. */
  oneLine: boolean;
  /** The member as the playback shows them now, or `null` outside playback. */
  shown: TrackMember | null;
  /**
   * Whether a resolved round is playing back, so live state that the beats haven't reached yet waits, and the row
   * dims.
   */
  playing: boolean;
  /**
   * Whether the battle has ended and its last round plays back, so the row offers nothing and says only who falls.
   */
  ended?: boolean;
  /**
   * Whether a battle round is playing back, so the row shows that round: the member's declaration from it, and no
   * controls for the next round.
   */
  playedRound?: boolean;
  /** The member's declaration in the round playing back, or `null` for none. */
  played?: DeclarationBody | null;
  /** Who declared the member's action in the round on screen in place of their player, or `null`. */
  playedBy: string | null;
  /**
   * The text context and the fallen creatures from the start of the round playing back, which describe `played`, or
   * `null` when the board has no view from before the round.
   */
  playedScene?: {
    ctx: TextContext;
    fallen: ReadonlySet<string>;
    encounter: EncounterView | null;
  } | null;
  encounter: EncounterView;
  declarations: DeclarationsState | null;
  outdoors: boolean;
  planned?: number;
  people: CombatPeople;
  ctx: TextContext;
  refusals: string[];
  /** The member's quick action, from {@link useBattleQuickActions}, or `null` for none. */
  quick: QuickAction | null;
  /** Whether bxapi's answer for the current state is still out, so `quick` is the previous one and waits. */
  quickPending: boolean;
  /** Whether bxapi's preview judges the member's declared attack a melee or a missile attack, or `null`. */
  attackKind: 'melee' | 'missile' | null;
  composing: boolean;
  onCompose: (open: boolean) => void;
  onDeclared: () => void;
}

/** The largest party whose rows each have the hit points under the name. */
const TWO_LINE_ROWS = 4;

const NO_GEAR: MemberGear = { wielded: [], items: [] };
const NO_REFUSALS: string[] = [];

function MemberRow({
  fighter,
  short,
  oneLine,
  shown,
  playing,
  ended = false,
  playedRound = false,
  played = null,
  playedBy,
  playedScene = null,
  encounter,
  declarations,
  people,
  ctx,
  outdoors,
  planned,
  refusals: given,
  quick: offered,
  quickPending,
  attackKind,
  composing,
  onCompose,
  onDeclared,
}: MemberRowProps) {
  const { person: member, sheet } = fighter;
  const known = member.member ?? member.companion;
  const sceneCtx = playedScene?.ctx ?? ctx;
  // A played round's fighter comes from the round's start, so their gear is what they had then.
  const gear = useMemo(() => (sheet === null ? NO_GEAR : memberGear(sheet, sceneCtx)), [sheet, sceneCtx]);
  const permission = useCanDeclare(member.id);
  const referee = useIsReferee();
  const isYours = useIsYours();
  const { declare, clear, pending } = useSendDeclaration();
  const declarer = encounter.declarers.includes(member.id);
  const { view } = useSpellScene(member.id, ctx);
  const itemKinds = useCatalogItemKinds();
  const scene = {
    fallen: fallenCreatures(encounter),
    view,
    encounter,
    memberId: member.id,
    deserting: member.deserting,
    itemKinds,
  };
  // On a phone every control in the battle view is at least the medium size, for touch (F-9).
  const phone = useMediaQuery(`(max-width: ${breakpoints.phone - 1}px)`);
  const controlSize = phone ? 'md' : 'sm';
  // A referee orders a companion whose sheet they can't see until they turn the lens on, and until then the row reads
  // as it does to the players.
  const lensOff = referee && people.isHidden(member.id) && sheet === null;
  const declaration = lensOff ? undefined : declarations?.declarations[member.id];
  const refusals = lensOff ? NO_REFUSALS : given;
  const owner = people.ownerOf(member.id);
  const awayPeople = useAwayPeople();
  const ownerAway = awayPeople.some((person) => person.user_id === owner?.user_id);
  // Someone who declared in place of the member's own player has the credit.
  const stoodIn = useMember(
    declarations?.declared_for?.[member.id] === undefined ? null : declarations.declared_by[member.id],
  );
  const playedStoodIn = useMember(playedBy);
  const declaredLabel = stoodIn === null ? 'Declared' : `Declared by ${stoodIn.name}`;
  const giver = useOrderGiver(people)(member.id);
  const mine = people.isMine(member.id);
  const deserting = shown ? shown.deserting === true : member.deserting;
  const canAct = permission.allowed && declarer && !ended && !playedRound;
  // During playback the row follows the beat on screen, and lands on the live state when playback ends.
  const hp = sheet === null ? null : shown ? shown.hp : sheet.current_hp;
  const conditions = shown ? shown.conditions : known.conditions;
  const dead = shown ? shown.down && conditions.includes('dead') : member.dead;
  const down = shown ? shown.down : dead || (hp !== null && hp <= 0);
  const confused = !down && conditions.includes(CONFUSED);
  // While a round plays back, the row shows the beat on screen, so it offers nothing to declare yet.
  const quick = (mine || deserting) && canAct && !declaration && !playing ? offered : null;
  const [error, setError] = useState<string | null>(null);
  const reasonId = useId();
  const tooFar =
    outdoors &&
    declaration &&
    !playedRound &&
    declarations?.refusals.some((r) => r.member_id === member.id && DISTANCE_REFUSALS.has(r.code));
  const gap = encounter.groups.find((g) => g.id === declaration?.target_group_id)?.member_distance_feet[
    member.id
  ];
  const facts =
    outdoors && declaration && !playedRound
      ? rangeFacts(gap, encounter.advance_feet[member.id], planned)
      : [];
  const showReason = refusals.length > 0 && !composing;
  // Opening the composer turns a short row into a full one.
  const compact = short && !composing;
  const line = oneLine && !composing;
  const kind = kindPhrase(member);
  // When the composer closes with focus inside it, such as when its round resolves, focus returns to the row's
  // Actions button rather than to the page.
  const actionsButton = useRef<HTMLButtonElement>(null);
  const wasComposing = useRef(composing);
  useEffect(() => {
    const active = document.activeElement;
    if (wasComposing.current && !composing && (active === null || active === document.body))
      actionsButton.current?.focus({ preventScroll: true });
    wasComposing.current = composing;
  }, [composing]);

  const send = async (body: DeclarationBody) => {
    setError(null);
    const result = await declare(member.id, body, { display: 'inline' });
    if (result.status === 'saved' && composing) onDeclared();
    else if (result.status === 'error') setError(result.message);
  };

  let status: React.ReactNode;
  if (ended) {
    // The battle is over, but this viewer is still watching its last round. The row says only who falls, from the
    // beat where they fall, so nothing gives the result away.
    status = shown?.down ? (
      <span className={styles.statusMuted}>
        {shown.conditions.includes('dead') ? conditionLabel('dead') : 'Unconscious'}
      </span>
    ) : null;
  } else if (playedRound) {
    // The round on screen: what the member declared for it, or, once they fall, that they're down.
    status = shown?.down ? (
      <span className={styles.statusMuted}>
        {shown.conditions.includes('dead') ? conditionLabel('dead') : 'Unconscious'}
      </span>
    ) : played && !lensOff ? (
      <span className={styles.statusDeclared}>
        <Icon name="check" size={14} />
        <span>
          <span className={playedStoodIn === null ? 'visually-hidden' : styles.declaredLabel}>
            {playedStoodIn === null ? 'Declared' : `Declared by ${playedStoodIn.name}`}:{' '}
          </span>
          {describeDeclaration(played, sceneCtx, gear, null, {
            ...scene,
            fallen: playedScene?.fallen ?? scene.fallen,
            encounter: playedScene?.encounter ?? encounter,
          })}
        </span>
      </span>
    ) : null;
  } else if (!declarer) {
    // A member who falls this round shows as standing until the beat where they fall.
    status =
      shown && !shown.down ? null : (
        <span className={styles.statusMuted}>
          {outOfActionText({ conditions: known.conditions, ...(sheet && { current_hp: sheet.current_hp }) })}
        </span>
      );
  } else if (declaration && refusals.length > 0) {
    // The words carry the state, and the reason follows in the line below, in reading order.
    status = (
      <span className={styles.statusRefused}>
        {!tooFar && <Icon name="warning" size={14} />}
        <span>
          {tooFar ? (
            <Badge tone="warning">Too far</Badge>
          ) : (
            <span className={styles.declaredLabel}>Won't work: </span>
          )}
          {describeDeclaration(declaration, ctx, gear, attackKind, scene)}
        </span>
      </span>
    );
  } else if (declaration) {
    status = (
      <span className={styles.statusDeclared}>
        <Icon name="check" size={14} />
        <span>
          <span className={styles.declaredLabel}>{declaredLabel}: </span>
          {describeDeclaration(declaration, ctx, gear, attackKind, scene)}
        </span>
      </span>
    );
  } else if (declarations?.declared.includes(member.id)) {
    // Only for a companion whose action the referee keeps to themselves.
    status = (
      <span className={styles.statusDeclared}>
        <Icon name="check" size={14} />
        Declared
      </span>
    );
  } else if (mine && deserting) {
    // The badge says it all.
    status = null;
  } else if (mine || composing) {
    status = composing ? (
      <span className={styles.statusChoosing}>Choosing…</span>
    ) : quick?.reason ? (
      <span className={styles.statusMuted}>Not declared. {quick.reason}</span>
    ) : (
      // The offer beside it shows that the member has yet to declare.
      <span className={quick !== null && !deserting ? 'visually-hidden' : styles.statusChoosing}>
        Not declared
      </span>
    );
  } else if (canAct && ownerAway) {
    // The button beside it offers to declare in the away player's place.
    status = <Badge tone="warning">Away</Badge>;
  } else {
    status = (
      <span className={styles.statusWaiting}>
        <Avatar name={giver.name} color={giver.color} size="xs" decorative />
        Waiting for {giver.label}
      </span>
    );
  }

  const token = (
    <PersonToken
      id={member.id}
      person={member}
      size={compact || line ? 24 : 32}
      state={dead ? 'dead' : down ? 'unconscious' : 'normal'}
      selected={composing}
    />
  );
  return (
    <li
      className={cx(
        styles.memberRow,
        compact && styles.memberShort,
        line && styles.memberLine,
        people.isOwn(member.id) && styles.memberMine,
        refusals.length > 0 && styles.memberRefused,
        (playedRound ? Boolean(shown?.down) : !declarer) && styles.memberOut,
        playing && styles.dimmedForPlayback,
      )}
    >
      <div className={styles.memberMain}>
        {kind === null ? (
          token
        ) : (
          <Tooltip content={capitalizeFirst(kind)} describe={false}>
            <span className={styles.rowToken}>{token}</span>
          </Tooltip>
        )}
        <div className={styles.memberWho}>
          <span className={styles.memberName}>
            <span className={styles.memberNameText}>{member.name}</span>
            {kind !== null && <span className="visually-hidden">, {kind}</span>}
            {isYours(member.id) ? (
              <YoursBadge />
            ) : (
              !compact && !mine && owner && <span className={styles.memberOwner}>{owner.name}</span>
            )}
            {confused && <Badge tone="warning">{conditionLabel(CONFUSED)}</Badge>}
            {/* The view lists who is hiding, never whether the hide worked, and so does the board. During
                playback the badge waits, so it never shows before the hide plays. */}
            {!playing && encounter.hiding.includes(member.id) && (
              <Badge tone="neutral" icon="eye-off">
                Hiding
              </Badge>
            )}
          </span>
          {hp !== null && sheet !== null ? (
            <HpBar
              size="sm"
              className={styles.rowHp}
              current={Math.max(0, hp)}
              max={sheet.max_hp}
              label={`${member.name}'s hit points`}
            />
          ) : (
            // The players see a companion's conditions and no hit points. The status says why someone can't act.
            <span className={cx(styles.rowHp, styles.memberConditions)}>
              {declarer &&
                !down &&
                joinList(
                  [...new Set(conditions)]
                    // The badge beside the name says it.
                    .filter((condition) => condition !== CONFUSED)
                    .map((condition) => conditionLabel(condition)),
                )}
            </span>
          )}
        </div>
        <div
          className={cx(
            styles.memberStatus,
            (!status || (quick !== null && !quick.reason && !composing)) &&
              !deserting &&
              refusals.length === 0 &&
              !error &&
              styles.memberStatusEmpty,
          )}
        >
          {(status || deserting) && (
            <span className={styles.statusLine}>
              {deserting && !down && <Badge tone="danger">Deserting</Badge>}
              {status}
            </span>
          )}
          {declaration && sheet !== null && people.isHidden(member.id) && !playedRound && (
            <span className={styles.privateNote}>
              <Icon name="eye-off" size={12} />
              Players don't see this
            </span>
          )}
          {facts.map((fact) => (
            <span key={fact} className={styles.statusMuted}>
              {fact}
            </span>
          ))}
          {/* A polite live region that stays mounted with its text, so a new refusal is announced once. While the
              composer shows the refusal, the line is only hidden visually, so closing the composer announces
              nothing again. */}
          <span
            id={reasonId}
            className={cx(styles.refusalLine, (composing || tooFar) && 'visually-hidden')}
            aria-live="polite"
            aria-atomic="true"
          >
            {declaration && refusals.length > 0 && !playedRound ? refusals.join(' ') : ''}
          </span>
          {error && <span className={styles.refusalLine}>{error}</span>}
        </div>
        <div
          className={styles.memberActions}
          data-to-declare={canAct && !declaration && mine ? '' : undefined}
        >
          {canAct && !declaration && !composing && quick && (
            <Button
              className={styles.offer}
              size={controlSize}
              variant="secondary"
              icon={offerIcon(quick)}
              loading={pending || quickPending}
              disabled={Boolean(quick.refused)}
              disabledReason={quick.refused ?? undefined}
              tooltip={quickTooltip(quick, member.name)}
              onClick={() => {
                // The previous answer's button stays in place while the new one is out, and can't be used.
                if (quickPending || quick.refused) return;
                if (quick.body) void send(quick.body);
                else onCompose(true);
              }}
            >
              {quick.label}
            </Button>
          )}
          {/* A deserter only flees, so there is nothing to choose. */}
          {canAct && !deserting && (
            <Button
              ref={actionsButton}
              size={controlSize}
              variant={composing ? 'secondary' : 'ghost'}
              iconEnd={composing ? 'chevron-up' : 'chevron-down'}
              // Every row has the same words, so the spoken name says whose they are.
              aria-label={
                declaration && !compact
                  ? `Change ${member.name}'s action`
                  : people.isOwn(member.id)
                    ? `Actions for ${member.name}`
                    : `Declare for ${member.name}`
              }
              aria-expanded={composing}
              aria-describedby={showReason && declaration ? reasonId : undefined}
              disabled={lensOff}
              disabledReason={lensOff ? 'The referee lens is off.' : undefined}
              onClick={() => onCompose(!composing)}
            >
              {declaration && !compact
                ? 'Change'
                : people.isOwn(member.id)
                  ? 'Actions'
                  : `Declare for ${member.name}`}
            </Button>
          )}
          {canAct && declaration && !composing && !compact && (
            <IconButton
              icon="close"
              size={controlSize}
              variant="ghost"
              label={`Clear ${member.name}'s action`}
              loading={pending}
              onClick={() => void clear(member.id)}
            />
          )}
        </div>
      </div>
      {composing && canAct && !deserting && sheet !== null && (
        <Composer
          member={sheet}
          encounter={encounter}
          gear={gear}
          current={declaration ? declarationBody(declaration) : null}
          suggested={
            quick && !quickPending && !quick.refused
              ? (quick.body ?? (quick.kind === 'cast' ? { action: 'cast' } : null))
              : null
          }
          suggestionPending={quickPending}
          refusals={tooFar ? NO_REFUSALS : refusals}
          onDeclared={onDeclared}
          onClose={() => onCompose(false)}
        />
      )}
    </li>
  );
}

/**
 * What the confirm of **Resolve now** says about the people who haven't declared: who holds and who flees.
 *
 * @param holding - The names of those who hold.
 * @param fleeing - The names of the deserters who flee.
 */
export function resolveNowText(holding: readonly string[], fleeing: readonly string[]): string {
  const undeclared = (names: readonly string[], verb: string) =>
    `${joinList([...names])} ${names.length === 1 ? "hasn't" : "haven't"} declared and will ${verb} this round.`;
  if (holding.length === 0) return undeclared(fleeing, 'flee');
  const others = fleeing.length === 0 ? '' : ` ${joinList([...fleeing])} will flee.`;
  return `${undeclared(holding, 'hold')}${others}`;
}

/** What the footer says when bxapi refused the round as a whole, after everyone declared. */
const ONE_REFUSED = "One action won't work. Change it.";

/**
 * What starts the round, for the board's footer: the caller or a referee, or nothing with automatic resolution. A game with
 * no referee has its own line, from `useRoundWaitLine`.
 */
export function roundStartNote(facts: {
  auto: boolean;
  everyone: boolean;
  /**
   * The names of the members whose actions won't work, so the round waits for them to change, or `true` when
   * bxapi refused the round as a whole.
   */
  refused: readonly string[] | boolean;
  /** Whether this user may resolve the round once everyone has declared. */
  canResolve: boolean;
  /** The caller's name, or `null` when the user is the caller or the table has none. */
  caller: string | null;
  /** Whether the server tried to resolve the round and failed, so it waits for someone to try again. */
  failed?: boolean;
}): string | null {
  const { everyone, refused, canResolve, caller, failed = false } = facts;
  const auto = facts.auto && !failed;
  const resolver = caller ? `${caller} (the caller) or the referee` : 'the caller or the referee';
  const blocked = blockedNote(Array.isArray(refused) ? refused : []);
  if (blocked !== null) return blocked;
  if (everyone && refused === true) return ONE_REFUSED;
  if (auto) return null;
  // The banner of the failure says what to do, beside Resolve now.
  if (failed && canResolve) return null;
  if (everyone)
    return canResolve ? 'Everyone has declared.' : `Waiting for ${resolver} to resolve the round.`;
  return canResolve
    ? 'When everyone has declared, you resolve the round.'
    : `When everyone has declared, ${resolver} resolves the round.`;
}

/**
 * What the board says when the server couldn't resolve the round by itself. It scrolls into sight, because a phone's
 * board can be longer than the screen while Resolve now sits in the action bar.
 */
function ResolveFailedBanner({ failure }: { failure: ResolveFailure }) {
  const banner = useRef<HTMLDivElement>(null);
  useEffect(() => {
    banner.current?.scrollIntoView({ block: 'nearest' });
  }, [failure]);
  // Any other failure reads as it does to someone who resolves the round themselves.
  const { title, detail } =
    failure === 'bxapi_error'
      ? {
          title: undefined,
          detail:
            "The round didn't resolve. Change an action or try again. If it keeps happening, tell the server host.",
        }
      : describeProblem(
          new BxvttProblemError({
            type: 'about:blank',
            title: '',
            status: PROBLEM_CODES[failure],
            code: failure,
            detail: '',
          }),
        );
  return (
    <div ref={banner}>
      <Banner tone="danger" title={title} className={styles.footBanner}>
        {detail}
      </Banner>
    </div>
  );
}

function RoundFooter({
  declarers,
  declared,
  mine,
  general,
  refused,
  unchecked,
  failed,
  ctx,
  playing,
  playingRound = null,
  phone = false,
  quicks,
  people,
  immobile,
}: {
  /** Whether the board is the phone battle view, where the action bar already holds the note and Resolve round. */
  phone?: boolean;
  declarers: string[];
  declared: string[];
  mine: string[];
  general: string[];
  /** The members whose actions won't work, from {@link blockingMembers}. */
  refused: string[];
  /** Whether the server couldn't check the declared actions with bxapi, so a refusal may come only on resolve. */
  unchecked: boolean;
  /** Why the server couldn't resolve the round by itself, or `null`. */
  failed: ResolveFailure | null;
  ctx: TextContext;
  /** Whether a resolved round is playing back, which dims the footer. */
  playing: boolean;
  /**
   * The battle round playing back, or `null`. Until its playback rests, the footer names it in place of the next
   * round's count, waiting list, and controls (D-9).
   */
  playingRound?: number | null;
  /** The offers, by member, from {@link useBattleQuickActions}. */
  quicks: QuickAnswer;
  people: CombatPeople;
  /** The people who can't move, who hold even when they desert. */
  immobile: readonly string[];
}) {
  const settings = useTableSettings();
  const canResolve = useCanResolveRound();
  const canResolveEarly = useCanResolveRound({ early: true });
  const { resolve, holdForAway, pending } = useSendDeclaration();
  const away = useAway();
  const all = useDeclareAll();
  const [confirming, setConfirming] = useState(false);
  const caller = useCaller();
  const missing = declarers.filter((id) => !declared.includes(id));
  const everyone = missing.length === 0 && declarers.length > 0;
  // After a failure the round waits for someone to resolve it, as it does at a table that resolves by hand.
  const auto = (settings?.auto_resolve ?? true) && failed === null;
  const offers = readyOffers(
    quicks,
    mine.filter((id) => !declared.includes(id)),
  );
  const flees = (id: string) => people.isDeserting(id) && !immobile.includes(id);
  const noReferee = useNoReferee();
  const waitLine = useRoundWaitLine(missing, people);
  // The wait line beside the button names whom it is for. A deserter has Flee in their row, and never holds.
  const holds =
    noReferee &&
    missing.some(
      (id) => !people.isDeserting(id) && people.standsIn(id) && away.has(people.ownerOf(id)?.user_id ?? ''),
    );
  // With no referee, nobody resolves a round by hand, but for a round that failed or that bxapi refused.
  const early = !noReferee && !everyone && canResolveEarly.allowed && declarers.length > 0;
  const refusedNames = refused.map((id) => memberName(id, ctx));
  const note = noReferee
    ? (blockedNote(refusedNames) ?? (everyone && general.length > 0 ? ONE_REFUSED : waitLine))
    : roundStartNote({
        auto,
        everyone,
        refused: refusedNames.length > 0 ? refusedNames : general.length > 0,
        canResolve: canResolve.allowed,
        caller: caller.isMe ? null : (caller.member?.name ?? null),
        failed: failed !== null,
      });
  // One press declares for everyone, so it's the board's main button once each has last round's action to repeat.
  const undeclared = mine.filter((id) => !declared.includes(id));
  const repeats =
    noReferee &&
    undeclared.length > 0 &&
    undeclared.every((id) => quicks.actions?.[id]?.source === 'previous');
  // The round can't resolve while a declared action won't work. A hold for the members who haven't declared
  // never replaces one.
  const blocked = blockedReason(refusedNames);
  // A refusal of the round as a whole stays until someone changes an action, so resolving again would only fail.
  const resolveBlocked = blocked ?? (general.length > 0 ? ROUND_REFUSED_REASON : null);

  if (playingRound !== null)
    return (
      <footer className={styles.boardFoot}>
        <div className={cx(styles.footRow, styles.dimmedForPlayback)}>
          <div className={styles.progressBlock}>
            <div className={styles.progressLive} aria-live="polite">
              <div className={styles.progressLine}>
                <span className={styles.progress}>Round {playingRound} is playing</span>
              </div>
            </div>
          </div>
        </div>
      </footer>
    );

  return (
    <footer className={cx(styles.boardFoot, noReferee && !playing && styles.footStuck)}>
      {/* The content dims, and the footer's background stays opaque over the rows that scroll under it. */}
      <div className={cx(styles.footContent, playing && styles.dimmedForPlayback)}>
        {general.length > 0 && (
          <Banner tone="danger" title="The round can't resolve" className={styles.footBanner}>
            {general.join(' ')}
          </Banner>
        )}
        {failed !== null && <ResolveFailedBanner failure={failed} />}
        <div className={styles.footRow}>
          <div className={styles.progressBlock}>
            {/* A status, not an alert: nothing is wrong yet, and the round can still resolve. It stays mounted
                while the flag holds, so it is announced once. */}
            {unchecked && !phone && (
              <p role="status" className={cx(styles.progressNote, styles.uncheckedNote)}>
                <Icon name="info" size={14} />
                <span>Actions can&apos;t be checked right now.</span>
              </p>
            )}
            {/* The count and the note share one polite live region, so a new count or a blocked round is
                announced once, without interrupting anyone. */}
            <div className={styles.progressLive} aria-live="polite">
              <div className={styles.progressLine}>
                <span className={styles.progress}>
                  <span className={styles.progressCount}>
                    {declared.length} of {declarers.length}
                  </span>{' '}
                  declared
                </span>
                {!phone && !noReferee && <WaitingSummary waiting={missing} people={people} />}
              </div>
              {(!phone || noReferee) && note !== null && <span className={styles.progressNote}>{note}</span>}
            </div>
          </div>
          <div className={styles.footActions}>
            {/* Like the rows' offers, it waits for the playback to end, so the board doesn't grow between beats when
                the game's checks of the next round's offers come back. */}
            {offers.length > 1 && !playing && (
              <Button
                size={phone ? 'md' : 'sm'}
                variant={repeats && offers.length === undeclared.length ? 'primary' : 'secondary'}
                icon="check"
                data-declare-all=""
                loading={all.busy || quicks.pending}
                tooltip={declareAllTooltip(offers, ctx)}
                // With no referee the action bar leaves the button to the board, so the key shows here.
                shortcut={noReferee && !phone ? formatShortcut('shift+a') : undefined}
                onClick={() => {
                  if (!quicks.pending) void all.declareAll(offers);
                }}
              >
                Declare all {offers.length}
              </Button>
            )}
            {holds && !playing && (
              <Button
                size={phone ? 'md' : 'sm'}
                variant="secondary"
                icon="pause"
                loading={pending}
                onClick={() => void holdForAway()}
              >
                Have them hold
              </Button>
            )}
            {/* On a phone the referee keeps Resolve now here, because the action bar doesn't offer it. */}
            {early && (
              <Button
                size={phone ? 'md' : 'sm'}
                variant="ghost"
                icon="flag"
                disabled={blocked !== null}
                disabledReason={blocked}
                onClick={() => setConfirming(true)}
              >
                Resolve now
              </Button>
            )}
            {/* On a phone the action bar offers Resolve round when the table resolves by hand, so the footer shows it
                only when the bar doesn't. With no referee the board has every control of the round. */}
            {everyone &&
              (canResolve.allowed || canResolveEarly.allowed) &&
              (!auto || general.length > 0 || blocked !== null) &&
              !(
                phone &&
                !noReferee &&
                canResolve.allowed &&
                !auto &&
                general.length === 0 &&
                blocked === null
              ) && (
                <Button
                  size={phone ? 'md' : 'sm'}
                  variant="primary"
                  icon="play"
                  loading={pending}
                  disabled={resolveBlocked !== null}
                  disabledReason={resolveBlocked}
                  onClick={() => void resolve()}
                >
                  {failed === null || noReferee ? 'Resolve round' : 'Resolve now'}
                </Button>
              )}
          </div>
        </div>
      </div>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Resolve round now?"
        description={resolveNowText(
          missing.filter((id) => !flees(id)).map((id) => memberName(id, ctx)),
          missing.filter(flees).map((id) => memberName(id, ctx)),
        )}
        confirmLabel="Resolve now"
        onConfirm={async () => {
          await resolve({ fillWithHold: true });
        }}
      />
    </footer>
  );
}
