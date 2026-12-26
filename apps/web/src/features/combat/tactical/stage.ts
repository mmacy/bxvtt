/**
 * Shows one game event on the board, as bxarena's `stage` does: a figure walks, strikes, flinches, falls, or fades,
 * and the result of an attack floats up from the defender. The board's own methods animate, and playback calls this
 * for each event of a feed entry in order. Everything the event doesn't say stays as the settled state has it.
 */
import type { GameEvent } from '@bxvtt/shared/protocol';
import type { ConfusedTurn } from '@bxvtt/shared/text';
import type { Board, BoardToken, Square } from './board';
import { FIGHT_MARGIN } from './camera';
import { asFacing } from './tokens';

/** Colours of the floating texts. They are art, as the board's palette is. */
const MUTED = '#c9c5b8';
const HARM = '#ff6b61';
const MAGIC = '#b9a4ff';
const WARN = '#ffd75e';

/** The events that say what a spell or a turning did to the creatures it took. */
const RESULTS = new Set([
  'saving_throw_rolled',
  'damage_dealt',
  'damage_absorbed',
  'hit_points_reported',
  'condition_gained',
  'death',
  'monster_defeated',
]);

/** What playback needs from the screen to name and draw what an event adds. */
export interface StageHelpers {
  /** A figure for a monster that comes into view during playback, or `null` for one it can't draw. */
  spawn: (
    event: Extract<GameEvent, { event_type: 'combatant_moved' | 'combatant_placed' }>,
    square: Square,
  ) => BoardToken | null;
  /** The name of a spell in the form it was cast. */
  spellName: (spellId: string | null | undefined, reversed: boolean | null | undefined) => string;
  /** The words for a condition that a creature gains: "asleep". */
  conditionWord: (condition: string) => string;
  /** The name of a creature, for the body it leaves. */
  nameOf: (id: string) => string | undefined;
  /** How many squares to keep in view around the combatant whose turn starts. */
  turnMargin: (id: string) => number;
}

/** A pause between beats, in milliseconds at normal speed. */
const BEAT = {
  round: 250,
  blocked: 200,
  hit: 60,
  miss: 260,
  hurt: 180,
  cast: 420,
  idle: 900,
  disrupted: 260,
  end: 300,
};

/** Takes a fallen figure off the board and leaves its body where it stood. */
async function fall(board: Board, id: string, nameOf: StageHelpers['nameOf']): Promise<void> {
  const token = board.tokens.get(id);
  const square: Square | null = token ? [token.square[0], token.square[1]] : null;
  await board.remove(id);
  if (square) board.addBody(square, nameOf(id));
}

type Report = Extract<GameEvent, { event_type: 'hit_points_reported' }>;

/** Sets a figure's hit points to the ones a `hit_points_reported` event states. */
function report(board: Board, event: Report): void {
  if (board.tokens.get(event.target_id)?.hp)
    board.patchToken(event.target_id, { hp: { current: event.current_hp, max: event.max_hp } });
}

/**
 * The events that change a creature's hit points, each followed by its own report of them: damage, healing, a level
 * drain, a death, and a monster getting back up.
 */
const HIT_POINT_CHANGES: ReadonlySet<string> = new Set([
  'damage_dealt',
  'healing_applied',
  'level_drained',
  'death',
  'monster_revived',
]);

/**
 * The report of a creature's hit points that follows a change to them at `index`, before another event changes them
 * again, or `undefined` when the events have none, as a player's copy has none about a monster. A later change has
 * its own report, so the search stops there whatever order the engine gives the events.
 */
function reportAfter(events: readonly GameEvent[], index: number, id: string): Report | undefined {
  for (let next = index + 1; next < events.length; next++) {
    const event = events[next];
    if (event === undefined || !('target_id' in event) || event.target_id !== id) continue;
    if (event.event_type === 'hit_points_reported') return event;
    if (HIT_POINT_CHANGES.has(event.event_type)) return undefined;
  }
  return undefined;
}

/**
 * Shows a wound. The figure's hit points are the ones the report that follows the damage states. Without one, they
 * go down by the damage.
 */
function wound(board: Board, id: string, amount: number, after: Report | undefined): void {
  const hurt = board.tokens.get(id);
  // An attack has shown its target already. A spell can come from a caster whom nobody sees.
  if (hurt) board.show(hurt.square, FIGHT_MARGIN);
  board.floater(id, `-${amount}`, HARM);
  if (after !== undefined) {
    report(board, after);
    return;
  }
  if (hurt?.hp) board.patchToken(id, { hp: { ...hurt.hp, current: hurt.hp.current - amount } });
}

/** Shows everything one spell did to many creatures in a single beat. */
async function burst(board: Board, results: readonly GameEvent[], helpers: StageHelpers): Promise<void> {
  const hurt = new Set<string>();
  const dead = new Set<string>();
  results.forEach((result, index) => {
    if (result.event_type === 'damage_dealt') {
      wound(board, result.target_id, result.amount, reportAfter(results, index, result.target_id));
      hurt.add(result.target_id);
    } else if (result.event_type === 'damage_absorbed') board.floater(result.target_id, 'No effect', MUTED);
    else if (result.event_type === 'hit_points_reported') report(board, result);
    else if (result.event_type === 'death') dead.add(result.target_id);
    else if (result.event_type === 'condition_gained' && !result.target_dead) {
      board.floater(result.target_id, helpers.conditionWord(result.condition), MAGIC);
    } else if (result.event_type === 'saving_throw_rolled' && !result.code.endsWith('.failed')) {
      board.floater(result.target_id, 'Saved', MUTED);
    }
  });
  await Promise.all([...hurt].map((id) => board.flinch(id)));
  await board.pause(220);
  await Promise.all([...dead].map((id) => fall(board, id, helpers.nameOf)));
}

/**
 * Shows one event.
 *
 * @param board - The board.
 * @param event - The event.
 * @param helpers - What playback needs from the screen.
 * @param after - For damage, the report of the target's hit points that follows it, if the events have one.
 */
export async function stageEvent(
  board: Board,
  event: GameEvent,
  helpers: StageHelpers,
  after?: Report,
): Promise<void> {
  switch (event.event_type) {
    case 'tactical_round':
      if (event.code === 'tactical.round.opened') await board.pause(BEAT.round);
      break;
    case 'combatant_placed':
    case 'combatant_moved': {
      const path: readonly Square[] = event.event_type === 'combatant_moved' ? event.path : [event.square];
      const first = path[0];
      if (!first) break;
      if (!board.hasToken(event.combatant_id)) {
        const token = helpers.spawn(event, first);
        if (token) board.addToken(token);
      } else if (event.event_type === 'combatant_placed') {
        // A placement puts the figure on its square, wherever the board drew it before.
        board.patchToken(event.combatant_id, { square: first });
      }
      const last = path[path.length - 1];
      // The view goes along with the walk, so the walk doesn't wait for it.
      if (last && event.event_type === 'combatant_moved') board.show(last, FIGHT_MARGIN);
      await board.walk(event.combatant_id, path.slice(1));
      const facing = asFacing(event.facing);
      if (facing) board.patchToken(event.combatant_id, { facing });
      break;
    }
    case 'combatant_faced': {
      const facing = asFacing(event.facing);
      if (facing) board.patchToken(event.combatant_id, { facing });
      break;
    }
    case 'combatant_left':
      await board.remove(event.combatant_id);
      break;
    case 'combatant_blocked':
      board.floater(event.combatant_id, 'Blocked', WARN);
      await board.pause(BEAT.blocked);
      break;
    case 'attack_rolled': {
      // A blow at a helpless creature needs no roll, and its code is `combat.attack.auto_hit`.
      const missed = event.code === 'combat.attack.missed';
      const defender = board.tokens.get(event.defender_id);
      if (defender) board.show(defender.square, FIGHT_MARGIN);
      await board.strike(event.attacker_id, event.defender_id, Boolean(event.missile));
      if (missed) board.floater(event.defender_id, 'Miss', MUTED);
      await board.pause(missed ? BEAT.miss : BEAT.hit);
      break;
    }
    case 'damage_dealt':
      wound(board, event.target_id, event.amount, after);
      await board.flinch(event.target_id);
      await board.pause(BEAT.hurt);
      break;
    case 'damage_absorbed':
      board.floater(event.target_id, 'No effect', MUTED);
      await board.pause(BEAT.miss);
      break;
    case 'hit_points_reported':
      report(board, event);
      break;
    case 'condition_gained':
      if (!event.target_dead) board.floater(event.target_id, helpers.conditionWord(event.condition), MAGIC);
      break;
    case 'saving_throw_rolled':
      if (!event.code.endsWith('.failed')) board.floater(event.target_id, 'Saved', MUTED);
      break;
    case 'death':
      await fall(board, event.target_id, helpers.nameOf);
      break;
    case 'spell_cast':
      if (event.caster_id) {
        board.flare(event.caster_id, MAGIC);
        board.floater(event.caster_id, helpers.spellName(event.spell_id, event.reversed), MAGIC);
      }
      await board.pause(BEAT.cast);
      break;
    case 'spell_disrupted':
      if (event.caster_id) board.floater(event.caster_id, 'Disrupted', HARM);
      await board.pause(BEAT.disrupted);
      break;
    case 'undead_turned':
      await board.pause(BEAT.cast);
      break;
    case 'battle_ended':
      await board.pause(BEAT.end);
      break;
    default:
      break;
  }
}

/**
 * Shows that the turn that starts is the confusion's: the word floats up from the member, as a spell's name does. A turn
 * with nothing else in it holds longer, so there is time to read whose it was.
 */
async function stageConfusedTurn(board: Board, turn: ConfusedTurn): Promise<void> {
  board.flare(turn.id, MAGIC);
  board.floater(turn.id, 'Confused', MAGIC);
  await board.pause(turn.acts ? BEAT.cast : BEAT.idle);
}

/** What playback hears while the events of an entry show. */
export interface StageListeners {
  /** Hears each event as it starts, so the screen knows whose turn is playing. */
  onEvent?: (event: GameEvent) => void;
  /** Hears each turn of a confused member as it starts, after `onEvent` hears the event that the turn starts at. */
  onConfusedTurn?: (turn: ConfusedTurn) => void;
  /** Hears how many of the events have shown, after each one, or after all that show at once. */
  onShown?: (count: number) => void;
}

/** The combatant whose turn starts at an event, or `null`. The turns of a side that acts together start as one. */
function turnStart(event: GameEvent | undefined): string | null {
  return event?.event_type === 'tactical_turn' && event.code === 'tactical.turn.started'
    ? event.combatant_id
    : null;
}

/**
 * Shows the events of one feed entry in order. What a spell or a turning does to many creatures at once shows all
 * at once.
 *
 * @param board - The board.
 * @param events - The events, in the copy the person may see.
 * @param helpers - What playback needs from the screen.
 * @param listeners - What hears the playback.
 * @param confused - The turns in `events` that the session played for confused members.
 */
export async function stageEvents(
  board: Board,
  events: readonly GameEvent[],
  helpers: StageHelpers,
  { onEvent, onConfusedTurn, onShown }: StageListeners = {},
  confused: readonly ConfusedTurn[] = [],
): Promise<void> {
  for (let index = 0; index < events.length; index++) {
    const event = events[index];
    if (!event) continue;
    onEvent?.(event);
    const starts = turnStart(event);
    if (starts !== null && turnStart(events[index - 1]) === null)
      board.startTurn(starts, helpers.turnMargin(starts));
    for (const turn of confused) {
      if (turn.at !== index) continue;
      onConfusedTurn?.(turn);
      await stageConfusedTurn(board, turn);
    }
    const after =
      event.event_type === 'damage_dealt' ? reportAfter(events, index, event.target_id) : undefined;
    await stageEvent(board, event, helpers, after);
    onShown?.(index + 1);
    if (event.event_type !== 'spell_cast' && event.event_type !== 'undead_turned') continue;
    const results: GameEvent[] = [];
    for (let next = events[index + 1]; next && RESULTS.has(next.event_type); next = events[index + 1]) {
      index += 1;
      onEvent?.(next);
      results.push(next);
    }
    const struck = results.filter((r) => r.event_type === 'damage_dealt' || r.event_type === 'death');
    if (struck.length > 2) await burst(board, results, helpers);
    else
      for (const [at, result] of results.entries())
        await stageEvent(
          board,
          result,
          helpers,
          result.event_type === 'damage_dealt' ? reportAfter(results, at, result.target_id) : undefined,
        );
    onShown?.(index + 1);
  }
}
