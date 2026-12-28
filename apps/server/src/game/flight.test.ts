/** What a day of flight across the map does to an act and to a question from before it, on the hex where the party began it. */
import type { CatalogOrder, Command, PlayerView } from '@bxvtt/shared/protocol';
import { describe, expect, it } from 'vitest';
import { CrossedActs } from './crossed';
import { flightOf } from './flight';
import { situationOf } from './order-questions';
import type { LiveGame } from './service';

interface State {
  days?: number | null;
  pursuing?: string[];
  clock?: number;
  met?: boolean;
}

/** A party that starts its games at 08:00 and is met by a wolf and an ogre on hex 0404. */
const viewOf = ({ days = null, pursuing = [], clock = 0, met = true }: State): PlayerView =>
  ({
    mode: met ? 'encounter' : 'traveling',
    location: { kind: 'wilderness' },
    travel: { at: '0404', crossed_percent: 0 },
    encounter: met
      ? {
          stance: 'hostile',
          pursuit_gap_feet: null,
          flight_days: days,
          groups: ['wolf', 'ogre'].map((id) => ({
            id,
            count: 1,
            fled: false,
            pursuing: pursuing.includes(id),
          })),
        }
      : null,
    town_recruit: null,
    clock_rounds: clock,
    start_hour: 8,
    party: [],
  }) as unknown as PlayerView;

const live = (revision: number, state: State): LiveGame => {
  const view = viewOf(state);
  return { tableId: 't', sessionId: 's', revision, mode: view.mode, view } as unknown as LiveGame;
};

const order = (command_type: string): CatalogOrder => ({
  command_type,
  kind: 'play',
  order: 'member',
  order_fields: ['character_id'],
});

/** Whether a friend's late gift still goes through after an order that took the game from one state to another. */
const goesOn = (before: State, after: State): boolean => {
  const crossed = new CrossedActs();
  const friends: Command = { command_type: 'equip_item', character_id: 'b' };
  const late: Command = { command_type: 'give_items', character_id: 'a' };
  crossed.note(live(1, before), order('equip_item'), friends, 2);
  return crossed.stillFits(live(2, after), 1, order('give_items'), late);
};

describe.each<[string, State, State]>([
  ['a day of flight', {}, { days: 1 }],
  ['another day of it', { days: 1, pursuing: ['wolf'] }, { days: 2, pursuing: ['wolf'] }],
  ['a group that stops following', { days: 1, pursuing: ['wolf', 'ogre'] }, { days: 1, pursuing: ['wolf'] }],
  // The day changes at midnight, 16 hours after a start at 08:00.
  ['another day of the calendar', { clock: 5759 }, { clock: 5760 }],
])('%s', (_, before, after) => {
  it('refuses the act and ends the question from before it', () => {
    expect(goesOn(before, after)).toBe(false);
    expect(situationOf(viewOf(before))).not.toBe(situationOf(viewOf(after)));
  });
});

it('lets an act and a question stand while the hours of one day pass', () => {
  expect(goesOn({ clock: 0 }, { clock: 5759 })).toBe(true);
  expect(situationOf(viewOf({ clock: 0 }))).toBe(situationOf(viewOf({ clock: 5759 })));
});

it('lets two people act at the same moment on the road, and not across a night', () => {
  expect(goesOn({ met: false, clock: 0 }, { met: false, clock: 60 })).toBe(true);
  expect(goesOn({ met: false, clock: 5700 }, { met: false, clock: 5820 })).toBe(false);
});

it('says nothing of a party that is not on the map', () => {
  const view = { ...viewOf({ days: 1 }), location: { kind: 'dungeon' } } as unknown as PlayerView;
  expect(flightOf(view)).toBeNull();
});
