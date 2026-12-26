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

/** Whether the events of an entry pass the turn, which its game says too, but can say later. */
export function eventsPassTurn(events: readonly GameEvent[], selected: string | null): boolean {
  return events.some(
    (event) =>
      monsterActed(event) ||
      event.event_type === 'tactical_round' ||
      event.event_type === 'battle_ended' ||
      (event.event_type === 'tactical_turn' &&
        (event.code === 'tactical.turn.started' || event.combatant_id === selected)),
  );
}
