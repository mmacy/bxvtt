/**
 * What the order strip shows, from `encounter.tactical` and nothing else: the combatants in the round's order under
 * individual initiative, or the two sides, with the phases of the party's turn, under side initiative. Nothing here
 * decides whose turn it is. The view says that, and a referee's grid adds the monsters that the party can't see.
 */
import type { TacticalBattle, TacticalView } from '@bxvtt/shared/bxapi';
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
  /** `acting` for the side the view names, `done` for a greyed last round, and `null` otherwise: the view states no more. */
  state: 'acting' | 'done' | null;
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
  labelWidth: number;
}

export const NOT_CLIPPED: Clip = { scrolls: false, start: false, end: false, labelWidth: 0 };

/** Where the strip is clipped, from its scroll position and size. Places under the sticky label count as clipped. */
export function clipOf(scrolled: number, room: number, content: number, labelWidth: number): Clip {
  const scrolls = content > room + 1;
  if (!scrolls) return NOT_CLIPPED;
  return {
    scrolls,
    start: scrolled > 1,
    end: scrolled + room < content - 1,
    labelWidth,
  };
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
  if (input.individual) return { kind: 'order', label, entries: orderEntries(input) };
  return { kind: 'sides', label, segments: sideSegments(input) };
}

/** The same strip with every place greyed, for the last round's order before the next one starts. */
export function greyed(
  strip: Strip,
  label: string,
  playing?: string | null,
  /** Whether the lens is on now, which alone shows a monster the party can't see. */
  lens = false,
): Strip {
  if (strip.kind === 'order') {
    return {
      kind: 'order',
      label,
      entries: strip.entries
        .filter((entry) => lens || !entry.unseen)
        .map((entry) => ({ ...entry, state: entry.id === playing ? 'acting' : 'done' })),
    };
  }
  if (strip.kind === 'sides') {
    return {
      kind: 'sides',
      label,
      segments: strip.segments.map((segment) => ({
        ...segment,
        state: playing && segment.side === sideOf(playing) ? 'acting' : 'done',
        phases: segment.phases?.map((step) => ({ ...step, state: 'past' })) ?? null,
      })),
    };
  }
  return { kind: 'none', label };
}

/** What a screen reader hears for an entry of the strip: "Wren, acting". */
export function placeName(name: string, state: PlaceState): string {
  return `${name}, ${PLACE_WORDS[state]}`;
}
