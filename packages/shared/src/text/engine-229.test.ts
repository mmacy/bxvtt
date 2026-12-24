import { describe, expect, it } from 'vitest';
import {
  contextFromPlayerView,
  describeEvent,
  describeEvents,
  describeGameEntry,
  describeRejection,
  featureUseLabel,
  emptyContext,
  type LooseEvent,
  type TextContext,
} from './index';

/** Osric, and the groups the context knows. */
function context(groups: TextContext['groups'] = { 'group-0001': goblins }): TextContext {
  const ctx = emptyContext();
  ctx.members['character-0002'] = { name: 'Osric' };
  ctx.members['character-0001'] = { name: 'Wren' };
  ctx.groups = groups;
  return ctx;
}
const goblins = { label: 'goblin', labelPlural: 'goblins', count: 2, size: 2 };
const corrie = { label: 'Mag Corrie', labelPlural: 'Mag Corrie', count: 1, size: 1 };

const event = (fields: Record<string, unknown>) =>
  ({ visibility: 'player', ...fields }) as unknown as LooseEvent;
const line = (fields: Record<string, unknown>, ctx = context()) => describeEvent(event(fields), ctx).text;
const lines = (list: Array<Record<string, unknown>>, ctx = context()) =>
  describeEvents(list.map(event), ctx).map((l) => l.text);

const answered = (stance: string, changed: boolean) => ({
  event_type: 'parley_answered',
  code: 'encounter.parley.answered',
  character_id: 'character-0002',
  stance,
  changed,
  monster_ids: [],
  area_ref: null,
});
const stance = (value: string, cause: string | null) => ({
  event_type: 'stance_changed',
  code: 'encounter.stance.changed',
  stance: value,
  cause,
  monster_ids: [],
  area_ref: null,
});

describe('osrlib 2.29.0 feed lines', () => {
  it('words a parley answer with the speaker, the group, and the answer', () => {
    expect(line(answered('hostile', true))).toBe('Osric talks to the goblins, who turn hostile.');
    expect(line(answered('uncertain', false))).toBe('Osric talks to the goblins, who still seem uncertain.');
    expect(line(answered('friendly', true))).toBe('Osric talks to the goblins, who warm to the party.');
    expect(line(answered('indifferent', true))).toBe(
      'Osric talks to the goblins, who lose interest in the party.',
    );
    expect(line(answered('indifferent', false))).toBe(
      'Osric talks to the goblins, who still take no interest in the party.',
    );
    const one = context({ 'group-0001': corrie });
    expect(line(answered('hostile', false), one)).toBe('Osric talks to Mag Corrie, who stays hostile.');
    expect(line(answered('friendly', false), one)).toBe('Osric talks to Mag Corrie, who stays friendly.');
    expect(line(answered('attacks', true), one)).toBe('Osric talks to Mag Corrie, who attacks.');
    expect(line(answered('uncertain', true), one)).toBe(
      'Osric talks to Mag Corrie, who now seems uncertain.',
    );
    expect(line(answered('wary', true), context({}))).toBe('Osric talks to the monsters, who seem wary.');
  });

  it("leaves out the stance change a parley caused, and words a reroll's or a failed turning's by the group", () => {
    expect(lines([answered('hostile', true), stance('hostile', 'parley')])).toEqual([
      'Osric talks to the goblins, who turn hostile.',
    ]);
    expect(lines([stance('hostile', 'reroll')])).toEqual(['The goblins turn hostile.']);
    expect(lines([stance('attacks', 'turn_failed')])).toEqual(['The goblins attack.']);
    // The opening stance and an older engine's stance keep their sentence.
    expect(line(stance('hostile', 'opened'))).toBe(line(stance('hostile', null)));
  });

  it('gives an answered parley no lead of its own', () => {
    const entry = {
      command_type: 'parley',
      actor_id: 'character-0002',
      events: [event(answered('friendly', true)), event(stance('friendly', 'parley'))],
    };
    expect(describeGameEntry(entry, context()).map((l) => l.text)).toEqual([
      'Osric talks to the goblins, who warm to the party.',
    ]);
  });

  it("shows a used feature's success text alone, and no line without one", () => {
    const used = {
      event_type: 'feature_used',
      code: 'exploration.feature.used',
      feature_id: '',
      feature_handle: 'feature:7c61',
      dungeon_id: 'sluice',
      level_number: 1,
      area_id: 'wheel_room',
      label: 'Pull the lever',
      narrative: null,
    };
    expect(lines([used])).toEqual([]);
    expect(lines([{ ...used, narrative: 'The seal snaps off in the lock, and the winch turns.' }])).toEqual([
      'The seal snaps off in the lock, and the winch turns.',
    ]);
  });

  it('says a member parts with what a toll took, except an iron spike', () => {
    const ctx = context();
    ctx.items['valuable-0001'] = "The miller's seal";
    ctx.valuablePhrases = { 'valuable-0001': "the miller's seal" };
    const consumed = {
      event_type: 'item_consumed',
      code: 'exploration.item.consumed',
      character_id: 'character-0001',
      item_id: 'valuable-0001',
    };
    expect(line(consumed, ctx)).toBe("Wren parts with the miller's seal.");
    expect(line({ ...consumed, item_id: 'iron_spikes' }, ctx)).toMatch(/^Wren uses up /);
  });

  it('counts the turns of a time_elapsed for the referee', () => {
    const elapsed = {
      event_type: 'time_elapsed',
      code: 'session.time.elapsed',
      visibility: 'referee',
      turns: 2,
      since_flag: 'sluice',
      occurrence: 1,
      rounds_total: 240,
    };
    expect(line(elapsed)).toBe('2 turns have passed since sluice was set.');
    expect(line({ ...elapsed, turns: 1, since_flag: null })).toBe('1 turn has passed since play began.');
    const repeated = describeEvent(event({ ...elapsed, occurrence: 3 }), context());
    expect(repeated.text).toBe('6 turns have passed since sluice was set.');
    expect(repeated.detail).toBe('The count repeats every 2 turns.');
    // A long rest that passed the mark hours before the entry's clock says when.
    const rested = describeEvent(event(elapsed), { ...context(), startHour: 8, entryRounds: 240 + 6 * 360 });
    expect(rested.detail).toMatch(/^2 turns had passed at .+\.$/);
    // Without the game's start hour, the reading is the time since play began.
    const unclocked = describeEvent(event(elapsed), { ...context(), entryRounds: 240 + 6 * 360 });
    expect(unclocked.detail).toBe('2 turns had passed 40 minutes in.');
    expect(describeEvent(event(elapsed), { ...context(), entryRounds: 240 }).detail).toBeUndefined();
  });

  it('says which row of a wandering table was absent', () => {
    const check = describeEvent(
      event({
        event_type: 'wandering_check',
        code: 'exploration.wandering.checked',
        visibility: 'referee',
        roll: 2,
        chance: 6,
        encounter: false,
        absent_row: "the miller's rats",
      }),
      context(),
    );
    expect(check.text).toBe('No wandering monsters come.');
    expect(check.detail).toBe(
      "Rolled 2 on d6 against 6 in 6. The table gave \"the miller's rats\", but that row's condition doesn't hold.",
    );
  });
});

describe('osrlib 2.29.0 refusals of a feature', () => {
  const ctx = contextFromPlayerView({
    explored: [
      {
        dungeon_id: 'sluice',
        level_number: 1,
        features: [{ id: 'feature:aa', use_label: 'Wind the winch' }],
      },
    ],
  });
  const refused = (params: Record<string, string>) =>
    describeRejection({ code: 'exploration.feature.gate_refused', params }, ctx);

  it("gives the author's refusal a final period, and otherwise names the act", () => {
    expect(refused({ feature: 'feature:aa', refusal: 'The lever is rusted fast' })).toBe(
      'The lever is rusted fast.',
    );
    expect(refused({ feature: 'feature:aa', refusal: 'It is locked!' })).toBe('It is locked!');
    expect(refused({ feature: 'feature:aa' })).toBe("The party can't wind the winch.");
    expect(refused({ feature: 'feature:zz' })).toBe("The party can't use that.");
  });

  it('words the other refusals of a use', () => {
    expect(describeRejection({ code: 'exploration.feature.nobody_able_to_act' }, ctx)).toBe(
      'No one in the party can act.',
    );
    expect(
      describeRejection({ code: 'exploration.feature.not_usable', params: { feature: 'feature:aa' } }, ctx),
    ).toBe("There's nothing the party can do with that.");
  });
});

describe('the uses of a feature', () => {
  const torch = { item_id: 'torch', name: 'torch', name_plural: 'torches' };

  it('names what a use costs after its label', () => {
    const label = (price: Parameters<typeof featureUseLabel>[0]['price']) =>
      featureUseLabel({ label: 'Light the lamp', price });
    expect(label(null)).toBe('Light the lamp');
    expect(label({ value_cp: 250, items: [] })).toBe('Light the lamp, 2 gp and 5 sp');
    expect(label({ value_cp: 0, items: [{ ...torch, quantity: 1 }] })).toBe('Light the lamp, a torch');
    expect(label({ value_cp: 1000, items: [{ ...torch, quantity: 2 }] })).toBe(
      'Light the lamp, 10 gp and 2 torches',
    );
    // Coins and items are one list, so "and" comes once.
    expect(label({ value_cp: 250, items: [{ ...torch, quantity: 1 }] })).toBe(
      'Light the lamp, 2 gp, 5 sp, and a torch',
    );
  });

  it('words the refusal of one of several uses, in a room and in town', () => {
    const uses = [
      { id: 'use:ask', label: 'Ask about the mill' },
      { id: 'use:buy', label: 'Buy the mill', price: { value_cp: 1000, items: [{ ...torch, quantity: 2 }] } },
    ];
    for (const view of [
      { explored: [{ dungeon_id: 'mill', level_number: 1, features: [{ id: 'feature:aa', uses }] }] },
      { explored: [], town_features: [{ id: 'feature:aa', uses }] },
    ]) {
      const ctx = contextFromPlayerView(view);
      const refused = (code: string, use: string) =>
        describeRejection({ code, params: { feature: 'feature:aa', use } }, ctx);
      expect(refused('exploration.feature.gate_refused', 'use:ask')).toBe(
        "The party can't ask about the mill.",
      );
      expect(refused('exploration.feature.cannot_pay', 'use:buy')).toBe(
        "The party doesn't have 10 gp and 2 torches.",
      );
    }
  });

  it('gives one cause for a thing that monsters stop, and names them', () => {
    const refused = (count: number) =>
      describeRejection(
        { code: 'exploration.feature.not_calm', params: { stance: 'hostile' } },
        contextFromPlayerView({
          encounter: { groups: [{ id: 'group-0001', label: 'goblin', label_plural: 'goblins', count }] },
        } as Parameters<typeof contextFromPlayerView>[0]),
      );
    expect(refused(2)).toBe('The goblins are here.');
    expect(refused(1)).toBe('The goblin is here.');
  });
});
