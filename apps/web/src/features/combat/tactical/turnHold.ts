/**
 * When the panel, the order strip, and the controls wait for the board. A command that passes the turn shows its result
 * once the board has played up to it, so everything on screen names the same turn. A command that leaves everyone's
 * turn alone, such as a move, holds nothing, so nobody waits for an animation.
 */
import type { GameEvent, GameState } from '@bxvtt/shared/protocol';
import { monsterActed } from './account';

/**
 * Whether the turn passes between two games: someone starts to act, the selected member stops, the round or the phase
 * moves on, or the battle ends. A friend who ends their turn in a phase that goes on passes it to nobody.
 */
export function turnPasses(before: GameState, after: GameState, selected: string | null): boolean {
  if (before.session_id !== after.session_id) return false;
  const was = before.view.encounter?.tactical;
  const now = after.view.encounter?.tactical;
  if (!was) return false;
  if (!now) return true;
  return (
    was.round !== now.round ||
    was.round_open !== now.round_open ||
    was.phase !== now.phase ||
    was.side_acting !== now.side_acting ||
    now.acting.some((id) => !was.acting.includes(id)) ||
    (selected !== null && was.acting.includes(selected) && !now.acting.includes(selected))
  );
}

/**
 * Whether the events of an entry pass the turn, which its game says too, but can say later. Under side initiative a member
 * starts with their first act, while the whole side acts already, and that passes nothing.
 *
 * @param acting - Who acts before the entry.
 */
export function eventsPassTurn(
  events: readonly GameEvent[],
  selected: string | null,
  acting: readonly string[],
): boolean {
  return events.some((event, index) => {
    if (event.event_type !== 'tactical_turn')
      return (
        monsterActed(event) || event.event_type === 'tactical_round' || event.event_type === 'battle_ended'
      );
    if (monsterActed(event)) return true;
    return event.code === 'tactical.turn.started'
      ? !actingAfter(acting, events.slice(0, index)).includes(event.combatant_id)
      : event.combatant_id === selected;
  });
}

/** Who acts once some events have played: whoever acted before or has started, without those whose turns are over. */
export function actingAfter(acting: readonly string[], events: readonly GameEvent[]): readonly string[] {
  return events.reduce((now, event) => {
    if (event.event_type === 'tactical_round') return [];
    if (event.event_type !== 'tactical_turn') return now;
    const others = now.filter((id) => id !== event.combatant_id);
    return event.code === 'tactical.turn.started' ? [...others, event.combatant_id] : others;
  }, acting);
}
