import { describe, expect, it } from 'vitest';
import {
  contextFromPlayerView,
  describeEvent,
  describeEvents,
  describeGameEntry,
  emptyContext,
  type LooseEvent,
  type TextContext,
} from './index';

/** A party of three. */
function context(): TextContext {
  const ctx = emptyContext();
  ctx.members['character-0001'] = { name: 'Wren' };
  ctx.members['character-0002'] = { name: 'Osric' };
  ctx.members['character-0003'] = { name: 'Tamsin' };
  return ctx;
}

const event = (fields: Record<string, unknown>) =>
  ({ visibility: 'player', ...fields }) as unknown as LooseEvent;
const texts = (list: LooseEvent[]) => describeEvents(list, context()).map((line) => line.text);
const short = (id: string, kind: 'food' | 'water') => ({
  event_type: 'provisions',
  code: 'exploration.provisions.short',
  character_id: id,
  kind,
  from_id: null,
});
const meal = (id: string, kind: 'food' | 'water', from: string | null = null) => ({
  event_type: 'provisions',
  code: 'exploration.provisions.consumed',
  character_id: id,
  kind,
  from_id: from,
});

describe('osrlib 2.30.0 shared rations in the feed', () => {
  it('names the companion whose ration a member eats, and links both members', () => {
    const shared = describeEvent(event(meal('character-0002', 'food', 'character-0001')), context());
    expect(shared.text).toBe("Osric eats the day's food, shared by Wren.");
    expect(shared.actorIds).toEqual(['character-0002', 'character-0001']);
    expect(describeEvent(event(meal('character-0002', 'food')), context()).text).toBe(
      "Osric eats the day's food.",
    );
    expect(describeEvent(event(meal('character-0002', 'water')), context()).text).toBe(
      "Osric drinks the day's water.",
    );
  });

  it("counts a shared ration in the day's meal line, and adds a line for each giver in marching order", () => {
    const day = [
      meal('character-0001', 'food'),
      meal('character-0001', 'water'),
      meal('character-0002', 'food', 'character-0001'),
      meal('character-0002', 'water'),
      meal('character-0003', 'food', 'character-0001'),
      meal('character-0003', 'water'),
    ].map(event);
    const lines = describeEvents(day, context());
    expect(lines.map((line) => line.text)).toEqual([
      "The party eats and drinks the day's rations.",
      "Wren shares the day's food with Osric and Tamsin.",
    ]);
    expect(lines[1]?.actorIds).toEqual(['character-0001', 'character-0002', 'character-0003']);
  });

  it('leaves the members who were dead out of a new marching order, and keeps everyone in an older entry', () => {
    const order = ['character-0002', 'character-0003', 'character-0001'];
    const read = (dead_members?: string[]) =>
      describeGameEntry(
        {
          command_type: 'reorder_party',
          events: [event({ event_type: 'party_reordered', code: 'exploration.party.reordered', order })],
          ...(dead_members ? { dead_members } : {}),
        },
        context(),
      ).map((line) => line.text);
    expect(read(['character-0001'])).toEqual(['The marching order is Osric and Tamsin.']);
    expect(read()).toEqual(['The marching order is Osric, Tamsin, and Wren.']);
  });

  it('counts no rations in a rest in town, where the town feeds whoever has none', () => {
    const ids = ['character-0001', 'character-0002', 'character-0003'];
    const day = ids.flatMap((id) => [meal(id, 'food'), meal(id, 'water')]).map(event);
    const read = (events: LooseEvent[], rest_in_town?: boolean) =>
      describeGameEntry(
        { command_type: 'rest', events, ...(rest_in_town ? { rest_in_town } : {}) },
        context(),
      ).map((line) => line.text);
    expect(read(day, true)).toEqual(['The party eats and drinks.']);
    expect(read([...day, ...day, ...day], true)).toEqual(['The party eats and drinks for 3 days.']);
    expect(read(day)).toEqual(["The party eats and drinks the day's rations."]);
    expect(read([...day, ...day, ...day])).toEqual(["The party eats and drinks 3 days' rations."]);
    const two = ids
      .slice(0, 2)
      .flatMap((id) => [meal(id, 'food'), meal(id, 'water')])
      .map(event);
    // Tamsin is here and doesn't eat, so the line names those who do.
    const ctx = { ...context(), notEating: ids, restInTown: true };
    expect(describeEvents([...two, ...two], ctx).map((line) => line.text)).toEqual([
      'Wren and Osric eat and drink for 2 days.',
    ]);
  });

  it('names the givers in marching order', () => {
    const day = [
      meal('character-0002', 'food', 'character-0003'),
      meal('character-0002', 'water'),
      meal('character-0003', 'food'),
      meal('character-0003', 'water'),
      meal('character-0001', 'food', 'character-0002'),
      meal('character-0001', 'water'),
    ].map(event);
    expect(texts(day)).toEqual([
      "The party eats and drinks the day's rations.",
      "Osric shares the day's food with Wren.",
      "Tamsin shares the day's food with Osric.",
    ]);
  });

  it('reads a day with no shared ration as one line for the party', () => {
    const day = ['character-0001', 'character-0002', 'character-0003'].flatMap((id) => [
      meal(id, 'food'),
      meal(id, 'water'),
    ]);
    expect(texts(day.map(event))).toEqual(["The party eats and drinks the day's rations."]);
  });
});

describe("a day's meals when a member goes short", () => {
  it('says once what each member got, and keeps the short line bad with its member', () => {
    const day = [
      meal('character-0001', 'food'),
      meal('character-0001', 'water'),
      short('character-0002', 'food'),
      meal('character-0002', 'water'),
      meal('character-0003', 'food', 'character-0001'),
      meal('character-0003', 'water'),
    ].map(event);
    const lines = describeEvents(day, context());
    expect(lines.map((line) => line.text)).toEqual([
      "Wren and Tamsin eat and drink the day's rations.",
      'Osric has no food for the day.',
      "Osric drinks the day's water.",
      "Wren shares the day's food with Tamsin.",
    ]);
    expect(lines[1]).toMatchObject({ tone: 'bad', actorIds: ['character-0002'] });
  });

  it('reads one member short of food among members who eat their own', () => {
    const day = [
      meal('character-0001', 'food'),
      meal('character-0001', 'water'),
      meal('character-0002', 'food'),
      meal('character-0002', 'water'),
      short('character-0003', 'food'),
      meal('character-0003', 'water'),
    ].map(event);
    expect(texts(day)).toEqual([
      "Wren and Osric eat and drink the day's rations.",
      'Tamsin has no food for the day.',
      "Tamsin drinks the day's water.",
    ]);
  });

  it('reads the whole party short of food but watered, and the reverse', () => {
    const hungry = ['character-0001', 'character-0002', 'character-0003'].flatMap((id) => [
      short(id, 'food'),
      meal(id, 'water'),
    ]);
    const lines = describeEvents(hungry.map(event), context());
    expect(lines.map((line) => line.text)).toEqual([
      'The party has no food for the day.',
      "The party drinks the day's water.",
    ]);
    expect(lines[0]).toMatchObject({
      tone: 'bad',
      actorIds: ['character-0001', 'character-0002', 'character-0003'],
    });
    const thirsty = ['character-0001', 'character-0002', 'character-0003'].flatMap((id) => [
      meal(id, 'food'),
      short(id, 'water'),
    ]);
    expect(texts(thirsty.map(event))).toEqual([
      'The party has no water for the day.',
      "The party eats the day's food.",
    ]);
  });

  it("says a companion who went hungry gives the day's food", () => {
    // Osric has gone a day without food, so Wren's one ration feeds him and she goes short.
    const day = [
      short('character-0001', 'food'),
      meal('character-0001', 'water'),
      meal('character-0002', 'food', 'character-0001'),
      meal('character-0002', 'water'),
    ].map(event);
    expect(texts(day)).toEqual([
      'Wren has no food for the day.',
      "Wren drinks the day's water.",
      "Osric eats and drinks the day's rations.",
      "Wren gives the day's food to Osric.",
    ]);
  });
});

describe('several days of meals in one entry', () => {
  it('reads each day on its own', () => {
    const days = [
      ...['character-0001', 'character-0002', 'character-0003'].flatMap((id) => [
        meal(id, 'food'),
        meal(id, 'water'),
      ]),
      meal('character-0001', 'food'),
      meal('character-0001', 'water'),
      short('character-0002', 'food'),
      meal('character-0002', 'water'),
      meal('character-0003', 'food', 'character-0001'),
      meal('character-0003', 'water'),
    ].map(event);
    expect(texts(days)).toEqual([
      "The party eats and drinks the day's rations.",
      "Wren and Tamsin eat and drink the day's rations.",
      'Osric has no food for the day.',
      "Osric drinks the day's water.",
      "Wren shares the day's food with Tamsin.",
    ]);
  });

  const ordinaryDay = (ids: string[]) => ids.flatMap((id) => [meal(id, 'food'), meal(id, 'water')]);
  const all = ['character-0001', 'character-0002', 'character-0003'];

  it('reads ordinary days in a row as one line, with the names and verb of the one-day line', () => {
    const three = [...ordinaryDay(all), ...ordinaryDay(all), ...ordinaryDay(all)].map(event);
    expect(texts(three)).toEqual(["The party eats and drinks 3 days' rations."]);
    // Tamsin is stone, so the day's line names the others.
    const two = [...ordinaryDay(all.slice(0, 2)), ...ordinaryDay(all.slice(0, 2))].map(event);
    expect(texts(two)).toEqual(["Wren and Osric eat and drink 2 days' rations."]);
    const alone = [...ordinaryDay(['character-0003']), ...ordinaryDay(['character-0003'])].map(event);
    expect(texts(alone)).toEqual(["Tamsin eats and drinks 2 days' rations."]);
  });

  describe('with the party from the latest view', () => {
    const members = (conditions: Record<string, string[]> = {}) => [
      { id: 'character-0001', name: 'Wren', conditions: conditions['Wren'] ?? [] },
      { id: 'character-0002', name: 'Osric', conditions: conditions['Osric'] ?? [] },
    ];
    // Tamsin was in the party in an earlier view, so the context still knows the name.
    const after = (party: ReturnType<typeof members>) => contextFromPlayerView({ party }, context());
    const day = (ids: string[], ctx: TextContext) =>
      describeEvents(ordinaryDay(ids).map(event), ctx).map((line) => line.text);

    it('is the party when everyone still in it ate and drank, though someone left', () => {
      const ctx = after(members());
      expect(day(all.slice(0, 2), ctx)).toEqual(["The party eats and drinks the day's rations."]);
      // An entry from before Tamsin left reads the same.
      expect(day(all, ctx)).toEqual(["The party eats and drinks the day's rations."]);
    });

    it('is still the party in an entry from before someone joined', () => {
      const joined = after([...members(), { id: 'character-0004', name: 'Kes', conditions: [] }]);
      expect(day(all.slice(0, 2), joined)).toEqual(["The party eats and drinks the day's rations."]);
    });

    it('names the people who ate when someone in the party is stone, dead, or went without', () => {
      for (const condition of ['petrified', 'dead'])
        expect(day(['character-0001'], after(members({ Osric: [condition] })))).toEqual([
          "Wren eats and drinks the day's rations.",
        ]);
      const run = [
        ...ordinaryDay(['character-0001']),
        short('character-0002', 'food'),
        meal('character-0002', 'water'),
      ].map(event);
      expect(describeEvents(run, after(members())).map((line) => line.text)).toEqual([
        "Wren eats and drinks the day's rations.",
        'Osric has no food for the day.',
        "Osric drinks the day's water.",
      ]);
    });
  });

  it('keeps a day with a short member between ordinary days on its own', () => {
    const days = [
      ...ordinaryDay(all),
      meal('character-0001', 'food'),
      meal('character-0001', 'water'),
      short('character-0002', 'food'),
      meal('character-0002', 'water'),
      meal('character-0003', 'food'),
      meal('character-0003', 'water'),
      ...ordinaryDay(all),
    ].map(event);
    expect(texts(days)).toEqual([
      "The party eats and drinks the day's rations.",
      "Wren and Tamsin eat and drink the day's rations.",
      'Osric has no food for the day.',
      "Osric drinks the day's water.",
      "The party eats and drinks the day's rations.",
    ]);
  });

  it('keeps an ordinary day after a day with a shared ration on its own', () => {
    const shared = [
      meal('character-0001', 'food'),
      meal('character-0001', 'water'),
      meal('character-0002', 'food', 'character-0001'),
      meal('character-0002', 'water'),
      meal('character-0003', 'food'),
      meal('character-0003', 'water'),
    ];
    expect(texts([...shared, ...ordinaryDay(all)].map(event))).toEqual([
      "The party eats and drinks the day's rations.",
      "Wren shares the day's food with Osric.",
      "The party eats and drinks the day's rations.",
    ]);
  });

  it("reads the referee's copy, with effects between members, as the player's copy reads", () => {
    const hunger = (id: string) =>
      event({
        event_type: 'effect_attached',
        code: 'effects.effect.attached',
        visibility: 'referee',
        kind: 'deprivation',
        target_ref: id,
        effect_id: `effect-${id}`,
      });
    const dawn = event({
      event_type: 'dawn_dusk',
      code: 'session.time.dawn',
      visibility: 'referee',
      moment: 'dawn',
    });
    const referee = [
      event(short('character-0001', 'food')),
      event(short('character-0001', 'water')),
      hunger('character-0001'),
      event(meal('character-0002', 'food', 'character-0001')),
      event(short('character-0002', 'water')),
      hunger('character-0002'),
      dawn,
      event(short('character-0001', 'food')),
      event(short('character-0001', 'water')),
      event(short('character-0002', 'food')),
      event(short('character-0002', 'water')),
    ];
    const player = referee.filter((entry) => entry.visibility === 'player');
    const day = [
      'Wren has no food for the day.',
      'Wren has no water for the day.',
      'Osric has no water for the day.',
      "Osric eats the day's food.",
      "Wren gives the day's food to Osric.",
    ];
    const second = ['Wren and Osric have no food for the day.', 'Wren and Osric have no water for the day.'];
    expect(texts(player)).toEqual([...day, ...second]);
    const lines = texts(referee);
    expect(lines.slice(0, day.length)).toEqual(day);
    expect(lines.filter((line) => [...day, ...second].includes(line))).toEqual([...day, ...second]);
  });
});

describe('a rest of several days', () => {
  const day = (heal: number) => [
    ...['character-0001', 'character-0002', 'character-0003'].flatMap((id) => [
      meal(id, 'food'),
      meal(id, 'water'),
    ]),
    {
      event_type: 'healing_applied',
      code: 'combat.healing.applied',
      target_id: 'character-0001',
      amount: heal,
      source: 'natural',
    },
    { event_type: 'rested', code: 'exploration.rest.rested', kind: 'day' },
  ];
  const ended = (reason: string, days: number) => ({
    event_type: 'rest_ended',
    code: 'exploration.rest.ended',
    reason,
    days,
    days_asked: 9,
    rounds_total: 8640 * days,
  });
  const read = (list: Array<Record<string, unknown>>) =>
    describeEvents(list.map(event), { ...context(), startHour: 8 }).map((line) => line.text);

  it('reads as a few lines and one end, whatever each day healed', () => {
    const wage = {
      event_type: 'wage_paid',
      code: 'session.retainer.wage_paid',
      character_id: 'character-0003',
      employer_id: 'character-0001',
      wage_cp: 100,
      paid_cp: 100,
      owed_cp: 0,
      payers: ['character-0001'],
      payments_cp: [100],
    };
    expect(read([...day(2), ...day(3), ...day(0), ended('completed', 3)])).toEqual([
      "The party eats and drinks 3 days' rations.",
      'Wren regains 5 hit points.',
      'The party rests until Day 4, 08:00.',
    ]);
    // The member is whole after the first day, and the later days' rations still join the first's.
    expect(read([...day(2), ...day(0), ...day(0), ended('completed', 3)])).toEqual([
      "The party eats and drinks 3 days' rations.",
      'Wren regains 2 hit points.',
      'The party rests until Day 4, 08:00.',
    ]);
    // The wages of the days join too.
    const paid = read([...day(2), wage, ...day(3), wage, ended('completed', 2)]);
    expect(paid).toHaveLength(4);
    expect(paid.at(-1)).toBe('The party rests until Day 3, 08:00.');
  });

  it("joins the days on which one member's pack feeds the others", () => {
    const fed = ['character-0001', 'character-0002', 'character-0003'].flatMap((id) => [
      id === 'character-0001' ? meal(id, 'food') : meal(id, 'food', 'character-0001'),
      meal(id, 'water'),
    ]);
    const lines = read([...day(2), ...fed, ...fed, ended('completed', 3)]);
    expect(lines[0]).toBe("The party eats and drinks 3 days' rations.");
    expect(lines.filter((line) => /food|rations/.test(line))).toHaveLength(1);
  });

  it("has one report of a member's hit points for the referee", () => {
    const report = (hp: number) => ({
      event_type: 'hit_points_reported',
      code: 'combat.hit_points.reported',
      visibility: 'referee',
      target_id: 'character-0001',
      current_hp: hp,
      max_hp: 9,
    });
    const healed = (amount: number, hp: number) =>
      day(amount).flatMap((entry) =>
        entry.event_type === 'healing_applied' ? [entry, report(hp)] : [entry],
      );
    expect(read([...healed(2, 4), ...healed(3, 7), ...healed(1, 8), ended('completed', 3)])).toEqual([
      "The party eats and drinks 3 days' rations.",
      'Wren regains 6 hit points.',
      'Wren has 8 of 9 hit points.',
      'The party rests until Day 4, 08:00.',
    ]);
  });

  it('is a few lines too when the game ends during it, which has no end of its own', () => {
    expect(read([...day(2), ...day(3)])).toEqual([
      "The party eats and drinks 2 days' rations.",
      'Wren regains 5 hit points.',
      'The party rests for a full day.',
    ]);
  });

  it('says why it ended early', () => {
    const last = (reason: string, days: number) => read([ended(reason, days)]);
    expect(last('interrupted', 0)).toEqual(["The party's rest is interrupted."]);
    expect(last('interrupted', 1)).toEqual(["The party's rest is interrupted after 1 day."]);
    expect(last('death', 2)).toEqual(["A death ends the party's rest after 2 days."]);
    expect(last('death', 0)).toEqual(["A death ends the party's rest."]);
    expect(last('changed', 2)).toEqual(["The party's rest ends after 2 days."]);
    expect(last('food', 2)).toEqual(["The party's food runs out, and its rest ends after 2 days."]);
    expect(last('water', 1)).toEqual(["The party's water runs out, and its rest ends after 1 day."]);
    expect(
      read([
        { event_type: 'rested', code: 'exploration.rest.interrupted', kind: 'day' },
        ended('interrupted', 1),
      ]),
    ).toEqual(["The party's rest is interrupted after 1 day."]);
  });
});
