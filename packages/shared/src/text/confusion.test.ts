import { describe, expect, it } from 'vitest';
import { confusedTurns, describeGameEntry, emptyContext, type LooseEvent, type TextContext } from './index';

const WREN = 'character-0001';
const TOMAS = 'character-0002';

function context(): TextContext {
  const ctx = emptyContext();
  ctx.members[WREN] = { name: 'Wren' };
  ctx.members[TOMAS] = { name: 'Tomas' };
  ctx.monsters['monster-0001'] = { label: 'goblin', labelPlural: 'goblins', tableName: 'Goblin 1' };
  return ctx;
}

const event = (event_type: string, code: string, fields: Record<string, unknown> = {}): LooseEvent => ({
  event_type,
  code,
  visibility: 'player',
  ...fields,
});
const started = (id: string) => event('tactical_turn', 'tactical.turn.started', { combatant_id: id });
const ended = (id: string) => event('tactical_turn', 'tactical.turn.ended', { combatant_id: id });
const walks = (id: string) => event('combatant_moved', 'tactical.combatant.moved', { combatant_id: id });
const strikes = (id: string, defender: string) =>
  event('attack_rolled', 'combat.attack.missed', {
    attacker_id: id,
    defender_id: defender,
    attack_name: 'sword',
  });

const lines = (events: LooseEvent[], confused_turns?: string[]) =>
  describeGameEntry(
    {
      command_type: 'end_tactical_turn',
      events,
      ...(confused_turns === undefined ? {} : { confused_turns }),
    },
    context(),
    { only: 'player' },
  );

describe('a turn that the session plays for a confused member', () => {
  it('has a line before what the member did in it', () => {
    const described = lines(
      [ended(TOMAS), started(WREN), walks(WREN), strikes(WREN, TOMAS), ended(WREN)],
      [WREN],
    );
    expect(described.map((line) => line.text)).toEqual([
      'Wren acts in confusion.',
      expect.stringMatching(/^Wren .*Tomas/),
    ]);
    expect(described[0]).toMatchObject({ category: 'battle', tone: 'bad', icon: 'spell', actorIds: [WREN] });
  });

  it('counts a move with no attack as acting, and says when the member does nothing', () => {
    expect(
      lines(
        [
          started(WREN),
          walks(WREN),
          ended(WREN),
          started(TOMAS),
          ended(TOMAS),
          strikes('monster-0001', TOMAS),
        ],
        [WREN, TOMAS],
      ).map((line) => line.text),
    ).toEqual([
      'Wren acts in confusion.',
      'Tomas is confused and does nothing.',
      expect.stringMatching(/^Goblin 1 /),
    ]);
  });

  it('begins at the first deed of a member who had started before the confusion caught them', () => {
    const events = [ended(TOMAS), walks(WREN), strikes(WREN, 'monster-0001'), ended(WREN), ended(TOMAS)];
    expect(confusedTurns(events, [WREN])).toEqual([{ id: WREN, at: 1, acts: true }]);
    expect(confusedTurns([ended(TOMAS), ended(WREN)], [WREN])).toEqual([{ id: WREN, at: 1, acts: false }]);
  });

  it('reads every other turn as it did before, and so an entry from before the server recorded them', () => {
    const events = [started(WREN), strikes(WREN, 'monster-0001'), ended(WREN)];
    expect(lines(events)).toHaveLength(1);
    expect(lines(events, [])).toHaveLength(1);
    expect(lines([started(WREN), ended(WREN)])).toEqual([]);
  });
});
