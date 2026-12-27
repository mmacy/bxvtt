/**
 * What the order strip shows, from `encounter.tactical` and nothing else: the combatants in the round's order under
 * individual initiative, or the two sides, with the phases of the party's turn, under side initiative. Nothing here
 * decides whose turn it is. The view says that, and a referee's grid adds the monsters that the party can't see.
 */
import type { TacticalBattle, TacticalView } from '@bxvtt/shared/bxapi';
import type { GameEvent, GameState } from '@bxvtt/shared/protocol';
import { PHASES, asPhase, type Phase } from './tactics';

/** Where a combatant or a side stands in the round. */
export type PlaceState = 'acting' | 'done' | 'waiting' | 'delayed';

/** The visible words of a phase, as B/X's combat sequence names them. */
export const PHASE_NAMES: Record<Phase, string> = {
  movement: 'Movement',
  missiles: 'Missile fire',
  spells: 'Spells',
  melee: 'Melee',
};

/** The words a screen reader hears for a state. */
export const PLACE_WORDS: Record<PlaceState, string> = {
  acting: 'acting',
  done: 'done',
  waiting: 'waiting',
  delayed: 'delayed',
};

/** One combatant in the order. */
export interface OrderEntry {
  id: string;
  side: 'party' | 'monsters';
  state: PlaceState;
  /** Whether the party can't see the combatant, which only a referee with the lens on sees. */
  unseen: boolean;
}

/** One step of the party's turn under phases. */
export interface PhaseStep {
  phase: Phase;
  state: 'past' | 'current' | 'later';
}

/** One side's segment of the strip under side initiative. */
export interface Segment {
  side: 'party' | 'monsters';
  /** `acting` for the side the view names, and `null` otherwise: the view states no more. */
  state: 'acting' | null;
  /** The phases of the party's turn, on the party's segment when the table plays them. */
  phases: PhaseStep[] | null;
}

export type Strip =
  | { kind: 'order'; label: string; entries: OrderEntry[] }
  | { kind: 'sides'; label: string; segments: Segment[] }
  | { kind: 'none'; label: string };

export interface StripInput {
  view: TacticalView;
  /** The referee's `battle.grid`, for a referee with the lens on. */
  grid?: TacticalBattle | null;
  /** The monsters the referee's grid has that the party can't see and that still stand. */
  unseen?: ReadonlySet<string>;
  /** Whether the table gives every combatant a turn of their own. */
  individual: boolean;
  /** Whether the party's turn goes through phases. */
  phases: boolean;
  /** The monster whose turn is playing now, or the confused member whose turn the game plays, or `null`. */
  playing?: string | null;
}

/** A combatant that isn't a party member is on the monsters' side, as an NPC adventurer is. */
const sideOf = (id: string): 'party' | 'monsters' => (id.startsWith('character-') ? 'party' : 'monsters');

/** The most lines of places that the strip shows where it wraps. It scrolls beyond them. */
export const STRIP_LINES = 3;

/**
 * How tall the wrapped places may be: as tall as all of them, or as the first {@link STRIP_LINES} lines.
 *
 * @param places - The top and the bottom of each place, in the order they show.
 */
export function placesHeight(places: readonly { top: number; bottom: number }[]): number {
  const first = places[0]?.top ?? 0;
  const lines = [...new Set(places.map(({ top }) => top))].sort((a, b) => a - b).slice(0, STRIP_LINES);
  const last = lines.at(-1);
  return Math.max(0, ...places.filter(({ top }) => top === last).map(({ bottom }) => bottom - first));
}

/**
 * How the strip is clipped: whether it scrolls, which edges hide places, and how wide the sticky label is. The start and
 * the end are the left and the right edge, or the top and the bottom where the places wrap.
 */
export interface Clip {
  scrolls: boolean;
  start: boolean;
  end: boolean;
  /** Whether a strip of one line cuts a name off at its start, which happens only while a person scrolls it. */
  cut: boolean;
  labelWidth: number;
}

export const NOT_CLIPPED: Clip = { scrolls: false, start: false, end: false, cut: false, labelWidth: 0 };

/** Where the strip is clipped, from its scroll position and size. Places under the sticky label count as clipped. */
export function clipOf(scrolled: number, room: number, content: number, labelWidth = 0, cut = false): Clip {
  const scrolls = content > room + 1;
  if (!scrolls) return { ...NOT_CLIPPED, labelWidth };
  return {
    scrolls,
    start: scrolled > 1,
    end: scrolled + room < content - 1,
    cut,
    labelWidth,
  };
}

/** A name in two parts, so that a name cut short keeps the number that tells a monster from the others of its kind. */
export function numberedName(name: string): { words: string; number: string } {
  const [, words = name, number = ''] = /^(.*\S)( \d+)$/.exec(name) ?? [];
  return { words, number };
}

/** A strip of one line, in pixels from the left end of what it scrolls. */
export interface StripLine {
  /** How wide the part that shows is, the label included. */
  room: number;
  /** How wide everything in the strip is, without the space from {@link lineTail}. */
  content: number;
  /** How wide the label is, which stays over the left edge. */
  label: number;
  /** The names in the strip: the combatants, or the sides with each phase of the party's turn. */
  names: readonly { left: number; right: number }[];
}

/** The scroll that puts each name first in view, as far from the label as the first name is when nothing has scrolled. */
function snapsOf({ names }: StripLine): number[] {
  const [first] = names;
  return first === undefined ? [] : names.map(({ left }) => left - first.left);
}

/** The space after the last name that lets the strip scroll to its end and still have a whole name first in view. */
export function lineTail(line: StripLine): number {
  const most = line.content - line.room;
  if (most <= 1) return 0;
  const snap = snapsOf(line).find((at) => at >= most);
  return snap === undefined ? 0 : snap - most;
}

/**
 * Where a strip of one line scrolls for the name that acts: near the middle of the room beside the label, with a whole
 * name first in view and the name that acts next in view too. It is `null` when nothing scrolls or no name acts.
 *
 * @param acting - The index of the name that acts.
 * @param fade - How wide the fade over the right edge is while more names are beyond it.
 */
export function lineScroll(line: StripLine, acting: number, fade: number): number | null {
  const { room, content, label, names } = line;
  const now = names[acting];
  const most = content - room;
  if (now === undefined || most <= 1) return null;
  const middle = now.left - label - (room - label - (now.right - now.left)) / 2;
  const least = Math.min(Math.max(0, middle), most);
  const next = names[acting + 1] ?? now;
  const beyond = acting + 2 < names.length ? fade : 0;
  const snaps = snapsOf(line).slice(0, acting + 1);
  return snaps.find((at) => at >= least && next.right + beyond <= at + room) ?? snaps.at(-1) ?? null;
}

/** Whether a strip of one line cuts a name off beside its label. */
export function cutsName({ names }: StripLine, scrolled: number): boolean {
  const [first] = names;
  if (first === undefined) return false;
  const start = scrolled + first.left;
  return names.some(({ left, right }) => left < start - 1 && right > start + 1);
}

/** The label over the strip: the round in progress, or the one that starts next. */
export function stripLabel(view: TacticalView): string {
  return view.round_open ? `Round ${view.round}` : `Before round ${view.round + 1}`;
}

/**
 * The combatants on the field in the round's order. One who fell or left keeps a place in the game's order, and has none
 * here.
 *
 * @param grid - The referee's `battle.grid`, for a referee with the lens on, whose order has every monster.
 * @param unseen - The monsters on that grid that the party can't see and that still stand.
 */
export function fieldOrder(
  view: TacticalView,
  grid: TacticalBattle | null = null,
  unseen: ReadonlySet<string> = new Set(),
): string[] {
  const present = new Set(view.combatants.map((combatant) => combatant.id));
  const ids = grid?.round?.order?.length ? grid.round.order : view.order;
  return ids.filter((id) => !view.left.includes(id) && (present.has(id) || unseen.has(id)));
}

/** The order of combatants under individual initiative. */
function orderEntries(input: StripInput): OrderEntry[] {
  const { view, grid, unseen, playing } = input;
  const present = new Map(view.combatants.map((combatant) => [combatant.id, combatant]));
  const finished = new Set(grid?.round?.finished ?? []);
  // While a turn plays, it is that one's turn alone, whoever the view says may act.
  const acting = playing ? [playing] : view.acting;
  return fieldOrder(view, grid, unseen).map((id): OrderEntry => {
    const combatant = present.get(id);
    let state: PlaceState = 'waiting';
    if (acting.includes(id)) state = 'acting';
    else if (combatant ? combatant.turn_over : finished.has(id)) state = 'done';
    else if (view.delayed.includes(id)) state = 'delayed';
    return { id, side: combatant?.side ?? sideOf(id), state, unseen: !combatant };
  });
}

/**
 * The two sides under side initiative, Party then Monsters. The view names the side that acts and says nothing of
 * the order or of the side that is waiting, so a segment is highlighted when it acts and has no state otherwise.
 */
function sideSegments(input: StripInput): Segment[] {
  const { view, playing } = input;
  const acting: 'party' | 'monsters' | null = playing ? sideOf(playing) : (view.side_acting ?? null);
  return (['party', 'monsters'] as const).map((side): Segment => {
    const state = acting === side ? 'acting' : null;
    let phases: PhaseStep[] | null = null;
    if (side === 'party' && input.phases) {
      const at = state === 'acting' ? PHASES.indexOf(asPhase(view.phase) ?? 'movement') : -1;
      phases = PHASES.map((phase, position): PhaseStep => ({
        phase,
        state: position < at ? 'past' : position === at ? 'current' : 'later',
      }));
    }
    return { side, state, phases };
  });
}

/** The strip for the view. A round that hasn't opened has no order of its own, so it has the label alone. */
export function buildStrip(input: StripInput): Strip {
  const label = stripLabel(input.view);
  if (!input.view.round_open) return { kind: 'none', label };
  if (input.individual) {
    // While the round opens on the board, its initiative isn't rolled yet.
    const entries = orderEntries(input);
    return entries.length === 0 ? { kind: 'none', label } : { kind: 'order', label, entries };
  }
  return { kind: 'sides', label, segments: sideSegments(input) };
}

/** The turns of an entry that the board has played so far. */
export interface PlayedTurns {
  /** The round that opened in the entry, or `null` when none did. */
  opened: number | null;
  /** The order that was rolled for that round. */
  order: readonly string[];
  /** The party's members whose turns started. */
  started: readonly string[];
  ended: readonly string[];
  delayed: readonly string[];
}

const NO_TURNS: PlayedTurns = { opened: null, order: [], started: [], ended: [], delayed: [] };

/** The turns played so far once an event has played too, or the same ones when it changes no turn. */
export function playedTurn(before: PlayedTurns | null, event: GameEvent): PlayedTurns | null {
  const played = before ?? NO_TURNS;
  switch (event.event_type) {
    case 'tactical_round':
      return event.code === 'tactical.round.opened' ? { ...NO_TURNS, opened: event.round } : before;
    case 'tactical_initiative_rolled':
      return { ...played, order: event.order };
    case 'tactical_turn': {
      const id = event.combatant_id;
      if (event.code === 'tactical.turn.ended') return { ...played, ended: [...played.ended, id] };
      if (event.code === 'tactical.turn.delayed') return { ...played, delayed: [...played.delayed, id] };
      return sideOf(id) === 'party' ? { ...played, started: [...played.started, id] } : before;
    }
    default:
      return before;
  }
}

/** The view from before an entry with the turns that the board has played since, so the strip keeps up with the board. */
export function viewSoFar(view: TacticalView, played: PlayedTurns | null): TacticalView {
  if (played === null) return view;
  const { opened, started, ended, delayed } = played;
  const opens = opened !== null;
  const over = new Set([...ended, ...delayed]);
  const acting = [...new Set([...(opens ? [] : view.acting), ...started])].filter((id) => !over.has(id));
  const order = opens ? played.order : view.order;
  return {
    ...view,
    round: opened ?? view.round,
    round_open: opens || view.round_open,
    order: [...order.filter((id) => !delayed.includes(id)), ...delayed.filter((id) => order.includes(id))],
    acting,
    side_acting: started.length > 0 ? 'party' : opens ? null : view.side_acting,
    delayed: [...(opens ? [] : view.delayed), ...delayed],
    combatants: view.combatants.map((combatant) => ({
      ...combatant,
      turn_over: ended.includes(combatant.id) || (!opens && combatant.turn_over),
    })),
  };
}

/** The game from before some turns, with the turns that the board has played since, so the next turn starts from there. */
export function gameSoFar(game: GameState, played: PlayedTurns | null): GameState {
  const { encounter } = game.view;
  if (played === null || !encounter?.tactical) return game;
  const tactical = viewSoFar(encounter.tactical, played);
  return { ...game, view: { ...game.view, encounter: { ...encounter, tactical } } };
}

/** What a screen reader hears for an entry of the strip: "Wren, acting". */
export function placeName(name: string, state: PlaceState): string {
  return `${name}, ${PLACE_WORDS[state]}`;
}
