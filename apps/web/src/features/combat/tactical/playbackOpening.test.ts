import type { FeedEntry, GameEntry, GameEvent, GameState } from '@bxvtt/shared/protocol';
import { beforeEach, describe, expect, it } from 'vitest';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { freeRoundEvents, openingEntry } from './playbackOpening.fixtures';
import { markOpeningPlayed, openingToPlay, sceneBefore, viewerEvents } from './playbackOpening';
import type { Scene } from './usePlayback';

const snapshot = fixtureSnapshot('tactical-declare', 'player');
const game = snapshot.game as GameState;
const feed = snapshot.feed.entries as FeedEntry[];
const nextSeq = (feed.at(-1)?.seq ?? 0) + 1;
const see = (entry: GameEntry) => viewerEvents(entry, false, ['character-0001']);

function scene(): Scene {
  const view = game.view.encounter?.tactical;
  if (!view) throw new Error('The fixture has no battle on the grid.');
  return { view, party: game.view.party, groups: undefined, referee: null };
}

beforeEach(() => sessionStorage.clear());

describe('openingToPlay', () => {
  it('finds the entry that opened the battle with the free round, while the game is still at its revision', () => {
    const entry = openingEntry(game, nextSeq);
    expect(openingToPlay([...feed, entry], game.session_id, game.revision, see)).toBe(entry);
  });

  it('finds it under an entry that is not a game entry, such as an autosave', () => {
    const entry = openingEntry(game, nextSeq);
    const autosave = { kind: 'system', seq: nextSeq + 1, code: 'save_created' } as unknown as FeedEntry;
    expect(openingToPlay([...feed, entry, autosave], game.session_id, game.revision, see)).toBe(entry);
  });

  it('plays nothing once the game has moved past the entry, as in a later round', () => {
    const entry = openingEntry(game, nextSeq);
    expect(openingToPlay([...feed, entry], game.session_id, game.revision + 1, see)).toBeNull();
  });

  it('plays nothing that this tab has played before, as after a reload', () => {
    const entry = openingEntry(game, nextSeq);
    markOpeningPlayed(entry);
    expect(openingToPlay([...feed, entry], game.session_id, game.revision, see)).toBeNull();
  });

  it('remembers every opening it played, so coming back to another table replays nothing', () => {
    const entry = openingEntry(game, nextSeq);
    const elsewhere = openingEntry({ ...game, session_id: 'ses_other' }, nextSeq + 40);
    markOpeningPlayed(entry);
    markOpeningPlayed(elsewhere);
    expect(openingToPlay([...feed, entry], game.session_id, game.revision, see)).toBeNull();
  });

  it('plays nothing for a battle that opened before the monsters acted', () => {
    const acts = new Set(['tactical_turn', 'combatant_moved', 'attack_rolled']);
    const calm = freeRoundEvents().filter((event) => !acts.has(event.event_type));
    expect(
      openingToPlay([...feed, openingEntry(game, nextSeq, calm)], game.session_id, game.revision, see),
    ).toBeNull();
  });

  it('plays nothing for an entry that did not open the battle', () => {
    const later = freeRoundEvents().filter((event) => event.event_type !== 'battle_started');
    expect(
      openingToPlay([...feed, openingEntry(game, nextSeq, later)], game.session_id, game.revision, see),
    ).toBeNull();
  });
});

describe('sceneBefore', () => {
  it('puts each combatant where the entry placed it and gives back the damage it dealt', () => {
    // Flarg stands 2 below his maximum after the bite for 2.
    const settled = scene();
    const after: Scene = {
      ...settled,
      party: settled.party.map((member) =>
        member.id === 'character-0001' ? { ...member, current_hp: member.max_hp - 2 } : member,
      ),
    };
    const before = sceneBefore(after, freeRoundEvents());
    const at = (id: string) => before.view.combatants.find((combatant) => combatant.id === id);
    expect(at('monster-0001')?.square).toEqual([16, 12]);
    expect(at('monster-0002')?.square).toEqual([16, 13]);
    expect(at('character-0001')?.square).toEqual([16, 24]);
    // The members the entry didn't place stay where the view has them.
    expect(at('character-0004')?.square).toEqual([17, 25]);
    const hp = (s: Scene) => s.party.find((member) => member.id === 'character-0001')?.current_hp ?? 0;
    expect(hp(before)).toBe(hp(after) + 2);
    expect(before.view.acting).toEqual([]);
  });

  it('without recorded hit points, starts a member killed past 0 at no more than their maximum hit points', () => {
    const after = scene();
    const flarg = after.party.find((member) => member.id === 'character-0001');
    if (!flarg) throw new Error('The fixture has no Flarg.');
    const dead: Scene = {
      ...after,
      party: after.party.map((member) => (member.id === flarg.id ? { ...member, current_hp: 0 } : member)),
    };
    const bite = (amount: number) =>
      ({
        visibility: 'player',
        event_type: 'damage_dealt',
        code: 'combat.damage.dealt',
        target_id: flarg.id,
        amount,
      }) as unknown as GameEvent;
    const events = [
      ...freeRoundEvents().filter((e) => e.event_type !== 'damage_dealt'),
      bite(flarg.max_hp),
      bite(5),
    ];
    const hp = sceneBefore(dead, events).party.find((member) => member.id === flarg.id)?.current_hp;
    expect(hp).toBe(flarg.max_hp);
  });

  it("without recorded hit points, takes a wounded member's hit points from the referee's report of them", () => {
    const after = scene();
    const flarg = after.party.find((member) => member.id === 'character-0001');
    if (!flarg) throw new Error('The fixture has no Flarg.');
    const dead: Scene = {
      ...after,
      party: after.party.map((member) =>
        member.id === flarg.id ? { ...member, current_hp: 0, max_hp: 8 } : member,
      ),
    };
    const event = (fields: Record<string, unknown>) =>
      ({ visibility: 'player', code: '', target_id: flarg.id, ...fields }) as unknown as GameEvent;
    // Flarg had 5 of 8. The first bite leaves him 2, and the second drops him past 0.
    const events = [
      ...freeRoundEvents().filter((e) => e.event_type !== 'damage_dealt'),
      event({ event_type: 'damage_dealt', amount: 3 }),
      event({ event_type: 'hit_points_reported', visibility: 'referee', current_hp: 2, max_hp: 8 }),
      event({ event_type: 'damage_dealt', amount: 6 }),
      event({ event_type: 'hit_points_reported', visibility: 'referee', current_hp: 0, max_hp: 8 }),
    ];
    const hp = sceneBefore(dead, events).party.find((member) => member.id === flarg.id)?.current_hp;
    expect(hp).toBe(5);
  });

  describe('with the hit points the entry recorded', () => {
    /** The fixture's scene after the entry, with Flarg at `hp` of 8. */
    function flargAt(hp: number): Scene {
      const after = scene();
      return {
        ...after,
        party: after.party.map((member) =>
          member.id === 'character-0001' ? { ...member, current_hp: hp, max_hp: 8 } : member,
        ),
      };
    }

    /** The free round with its bite on Flarg replaced by `amounts`, each followed by the players' report. */
    function bites(start: number, ...amounts: number[]): GameEvent[] {
      const round = freeRoundEvents().filter((event) => event.event_type !== 'damage_dealt');
      const end = round.findIndex((event) => event.event_type === 'tactical_round' && event.round === 1);
      let hp = start;
      const hits = amounts.flatMap((amount) => {
        hp = Math.max(0, hp - amount);
        return [
          { event_type: 'damage_dealt', code: 'combat.damage.dealt', target_id: 'character-0001', amount },
          {
            event_type: 'hit_points_reported',
            code: 'combat.state.hit_points',
            target_id: 'character-0001',
            current_hp: hp,
            max_hp: 8,
          },
        ].map((event) => ({ visibility: 'player', ...event }) as unknown as GameEvent);
      });
      return [...round.slice(0, end), ...hits, ...round.slice(end)];
    }

    const flargHp = (s: Scene) => s.party.find((member) => member.id === 'character-0001')?.current_hp;
    /** What the entry records for a member with `current` of `max` hit points. */
    const had = (current: number, max = 8) => ({ current_hp: current, max_hp: max });

    it('starts each member from them', () => {
      // Flarg had 7 of 8 and the bite took 2. Nothing hurt the other member, and the entry records 1 of 4 for him.
      const after = flargAt(5);
      const other = after.party.find((member) => member.id !== 'character-0001');
      if (!other) throw new Error('The fixture has one member.');
      const before = sceneBefore(after, bites(7, 2), { 'character-0001': had(7), [other.id]: had(1, 4) });
      expect(flargHp(before)).toBe(7);
      expect(before.party.find((member) => member.id === other.id)).toMatchObject(had(1, 4));
    });

    it('starts a wounded member killed past 0 at the hit points he had', () => {
      // Flarg had 5 of 8, and one bite for 6 killed him. Adding the damage back would start him at 6.
      const before = sceneBefore(flargAt(0), bites(5, 6), { 'character-0001': had(5) });
      expect(flargHp(before)).toBe(5);
    });

    it('starts a member killed by one blow at the hit points he had', () => {
      // Flarg had 3 of 8, and one bite for 5 killed him. Adding the damage back would start him at 5.
      const before = sceneBefore(flargAt(0), bites(3, 5), { 'character-0001': had(3) });
      expect(flargHp(before)).toBe(3);
    });

    it('starts a drained member at the maximum he had', () => {
      // Flarg had 14 of 14, and a wight's touch drained a level and left him 8 of 8.
      const after = scene();
      const drained: Scene = {
        ...after,
        party: after.party.map((member) =>
          member.id === 'character-0001' ? { ...member, current_hp: 8, max_hp: 8 } : member,
        ),
      };
      const touch = [
        {
          event_type: 'level_drained',
          code: 'combat.drain.drained',
          target_id: 'character-0001',
          levels_lost: 1,
        },
        {
          event_type: 'hit_points_reported',
          code: 'combat.state.hit_points',
          target_id: 'character-0001',
          current_hp: 8,
          max_hp: 8,
        },
      ].map((event) => ({ visibility: 'player', ...event }) as unknown as GameEvent);
      const events = [...freeRoundEvents().filter((event) => event.event_type !== 'damage_dealt'), ...touch];
      const before = sceneBefore(drained, events, { 'character-0001': had(14, 14) });
      expect(before.party.find((member) => member.id === 'character-0001')).toMatchObject(had(14, 14));
    });

    it('falls back to the damage for an entry without them, or for a member they leave out', () => {
      // Flarg had 5 of 8, and one bite for 6 killed him. The fallback adds the damage back to the 0 he has after
      // it, so it starts him at 6, one too many. The report of 0 can't correct it, because hit points stop at 0
      // and the events don't say how far the bite went past them. Only the recorded hit points know the 5.
      expect(flargHp(sceneBefore(flargAt(0), bites(5, 6)))).toBe(6);
      expect(flargHp(sceneBefore(flargAt(0), bites(5, 6), {}))).toBe(6);
    });
  });

  it('leaves out the body of a creature that died in the entry', () => {
    const after = scene();
    const fallen: Scene = {
      ...after,
      view: { ...after.view, bodies: [{ id: 'character-0001', group_id: '', square: [16, 24] }] },
    };
    const death = {
      visibility: 'player',
      event_type: 'death',
      code: 'combat.death',
      target_id: 'character-0001',
    };
    const before = sceneBefore(fallen, [...freeRoundEvents(), death as unknown as GameEvent]);
    expect(before.view.bodies).toEqual([]);
  });
});
