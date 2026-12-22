import type { PlayerView } from '@bxvtt/shared/bxapi';
import type { GameEvent, RefereeState } from '@bxvtt/shared/protocol';
import { describe, expect, it } from 'vitest';
import { confusedTurnsPlayed } from './tactical';

const [WREN, TOMAS, TAM, MIREL] = ['character-0001', 'character-0002', 'character-0003', 'character-0004'];

/** A player view with three members and a companion, of whom the ones named are confused. */
function viewWith(...confused: string[]): PlayerView {
  const person = (id: string) => ({ id, conditions: confused.includes(id) ? ['confused'] : [] });
  return {
    party: [WREN, TOMAS, TAM].map(person),
    companions: [person(MIREL)],
    marching_order: [WREN, TOMAS, TAM, MIREL],
    encounter: { tactical: { combatants: [WREN, TOMAS, TAM, MIREL].map((id) => ({ id, able: true })) } },
  } as unknown as PlayerView;
}

/** The referee state of an open round, with the members whose saving throw is settled and those it freed. */
const roundWith = (confusion_checked: string[], free_will: string[] = []) =>
  ({ battle: { grid: { round: { confusion_checked, free_will } } } }) as unknown as Pick<
    RefereeState,
    'battle'
  >;

const event = (fields: Record<string, unknown>) => fields as unknown as GameEvent;
const turn = (code: 'started' | 'ended', combatant_id: string) =>
  event({ event_type: 'tactical_turn', code: `tactical.turn.${code}`, combatant_id });

const gains = (target_id: string, condition: string) =>
  event({ event_type: 'condition_gained', code: 'effects.condition.gained', target_id, condition });
const loses = (target_id: string, condition: string) =>
  event({ event_type: 'condition_removed', code: 'effects.condition.removed', target_id, condition });
const walks = (combatant_id: string) =>
  event({ event_type: 'combatant_moved', code: 'tactical.combatant.moved', combatant_id });

describe('confusedTurnsPlayed', () => {
  it('takes the members whose saving throw failed, and leaves out one who made it', () => {
    const view = viewWith(WREN, TOMAS);
    // The party ends its turn together, so Tomas's turn, which somebody else ended, reads like Wren's.
    expect(
      confusedTurnsPlayed(
        { events: [turn('ended', TOMAS), turn('ended', WREN)], actorId: null },
        { view, referee: roundWith([WREN, TOMAS], [TOMAS]) },
        view,
      ),
    ).toEqual([WREN]);
  });

  it('leaves out the member the command names, whose whole turn can be in one command', () => {
    const view = viewWith(WREN);
    const events = [turn('started', MIREL), turn('ended', MIREL), turn('started', WREN), turn('ended', WREN)];
    expect(confusedTurnsPlayed({ events, actorId: MIREL }, { view, referee: null }, view)).toEqual([WREN]);
  });

  it('takes a member whom the command itself confused after their turn began', () => {
    expect(
      confusedTurnsPlayed(
        { events: [turn('ended', TAM), gains(TOMAS, 'confused'), turn('ended', TOMAS)], actorId: TAM },
        { view: viewWith(), referee: roundWith([]) },
        viewWith(TOMAS),
      ),
    ).toEqual([TOMAS]);
  });

  it('leaves out a member who died before their turn, and never takes a monster', () => {
    const view = viewWith(WREN, TOMAS);
    const events = [
      turn('started', WREN),
      event({ event_type: 'death', code: 'combat.death.died', target_id: TOMAS }),
      turn('ended', WREN),
      turn('ended', TOMAS),
      turn('started', 'monster-0001'),
      turn('ended', 'monster-0001'),
    ];
    expect(
      confusedTurnsPlayed({ events, actorId: null }, { view, referee: roundWith([WREN, TOMAS]) }, view),
    ).toEqual([WREN]);
  });

  it("leaves out turns that the party ended before a monster's spell confused them in the same command", () => {
    const events = [
      turn('ended', WREN),
      turn('ended', TOMAS),
      turn('started', 'monster-0001'),
      gains(WREN, 'confused'),
      gains(TOMAS, 'confused'),
      turn('ended', 'monster-0001'),
    ];
    expect(
      confusedTurnsPlayed(
        { events, actorId: null },
        { view: viewWith(), referee: roundWith([]) },
        viewWith(WREN, TOMAS),
      ),
    ).toEqual([]);
  });

  it.each(['asleep', 'paralysed', 'petrified'])(
    'leaves out a confused member who had started a turn and is then %s',
    (condition) => {
      const view = viewWith(WREN, TOMAS);
      const events = [
        turn('ended', TAM),
        gains(WREN, condition),
        turn('ended', WREN),
        walks(TOMAS),
        turn('ended', TOMAS),
      ];
      expect(
        confusedTurnsPlayed({ events, actorId: TAM }, { view, referee: roundWith([WREN, TOMAS]) }, view),
      ).toEqual([TOMAS]);
    },
  );

  it('takes a member who dies or falls asleep in the turn itself, as one who walks into burning oil does', () => {
    const view = viewWith(WREN, TOMAS);
    const events = [
      walks(WREN),
      event({ event_type: 'death', code: 'combat.death.died', target_id: WREN }),
      turn('ended', WREN),
      turn('started', TOMAS),
      walks(TOMAS),
      gains(TOMAS, 'asleep'),
      turn('ended', TOMAS),
    ];
    expect(
      confusedTurnsPlayed({ events, actorId: TAM }, { view, referee: roundWith([WREN, TOMAS]) }, view),
    ).toEqual([WREN, TOMAS]);
  });

  it('takes no turn that starts and ends in one command for a member who is not confused then', () => {
    const events = [
      loses(WREN, 'confused'),
      turn('started', WREN),
      turn('ended', WREN),
      turn('started', TOMAS),
      turn('ended', TOMAS),
      gains(TOMAS, 'confused'),
    ];
    expect(
      confusedTurnsPlayed(
        { events, actorId: null },
        { view: viewWith(WREN), referee: null },
        viewWith(TOMAS),
      ),
    ).toEqual([]);
  });

  it('takes a member who loses one of two confusions, and one whose confusion ends after the turn', () => {
    const events = [
      loses(WREN, 'confused'),
      turn('started', WREN),
      turn('ended', WREN),
      turn('started', TOMAS),
      turn('ended', TOMAS),
      loses(TOMAS, 'confused'),
    ];
    expect(
      confusedTurnsPlayed(
        { events, actorId: null },
        { view: viewWith(WREN, TOMAS), referee: null },
        viewWith(WREN),
      ),
    ).toEqual([WREN, TOMAS]);
  });
});
