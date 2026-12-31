import { describe, expect, it } from 'vitest';
import { emptyContext, type TextContext } from './context';
import { describeEvents, describeGameEntry } from './events';
import {
  classAndLevel,
  classLevelLabel,
  classShortLabel,
  formatCopper,
  formatCopperSum,
  sharePhrase,
  shareShort,
  termsPhrase,
  wagePhrase,
} from './format';
import { describeRejection } from './rejections';
import { describeRoll } from './rolls';
import type { EventLine, LooseEvent } from './types';

const HILD = 'character-0001';
const BREE = 'character-0002';
const BRENNA = 'character-0003';
const ODO = 'character-0004';
const MIREL = 'character-0005';

const ctx: TextContext = {
  ...emptyContext(),
  members: {
    [HILD]: { name: 'Hild', classId: 'fighter', level: 3 },
    [BREE]: { name: 'Bree', classId: 'thief', level: 2 },
    [BRENNA]: { name: 'Brenna', classId: 'fighter', level: 1 },
    [ODO]: { name: 'Odo', classId: 'normal_human', level: 0 },
    [MIREL]: { name: 'Mirel', classId: 'fighter' },
  },
  applicants: { 'applicant-0001': 'Brenna' },
  cast: { mirel: 'Mirel' },
};

function event(event_type: string, code: string, fields: Record<string, unknown>): LooseEvent {
  return { event_type, code, visibility: 'player', ...fields };
}

const added = (id: string, fields: Record<string, unknown>) =>
  event('member_added', 'session.member.added', {
    character_id: id,
    class_id: 'fighter',
    level: 1,
    controller_id: null,
    shown_class_id: null,
    ...fields,
  });
const removed = (id: string, name: string, reason: string, fields: Record<string, unknown> = {}) =>
  event('member_removed', 'session.member.removed', {
    character_id: id,
    name,
    given_to: null,
    removed_with: null,
    reason,
    ...fields,
  });
const wage = (id: string, paid: number, fields: Record<string, unknown> = {}) =>
  event(
    'wage_paid',
    fields.owed_cp === undefined ? 'session.retainer.wage_paid' : 'session.retainer.wage_owed',
    {
      character_id: id,
      employer_id: HILD,
      wage_cp: 100,
      paid_cp: paid,
      owed_cp: 0,
      payers: paid > 0 ? [HILD] : [],
      payments_cp: paid > 0 ? [paid] : [],
      ...fields,
    },
  );
const eats = (id: string) =>
  event('provisions', 'exploration.provisions.consumed', {
    character_id: id,
    kind: 'food',
    days_without: 0,
    from_id: null,
  });
const terms = (id: string, fields: Record<string, unknown> = {}) =>
  event('retainer_set', 'session.retainer.set', {
    character_id: id,
    employer_id: HILD,
    wage_cp_per_day: 100,
    treasure_share_pct: 50,
    xp_share_pct: 50,
    owed_cp: 0,
    deserting: false,
    ...fields,
  });
const deserting = (id: string, cause: string | null) =>
  event('control_changed', 'session.retainer.deserting', {
    character_id: id,
    controller_id: null,
    previous_controller_id: HILD,
    cause,
  });

const lines = (events: LooseEvent[], context: TextContext = ctx): EventLine[] =>
  describeEvents(events, context);
const texts = (events: LooseEvent[], context: TextContext = ctx) =>
  lines(events, context).map((line) => line.text);

describe('money and terms', () => {
  it.each([
    [0, 'nothing'],
    [100, '1 gp'],
    [50, '5 sp'],
    [250, '2 gp and 5 sp'],
    [135, '1 gp, 3 sp, and 5 cp'],
    [111000, '1,110 gp'],
  ])('words %i copper pieces', (cp, text) => {
    expect(formatCopper(cp)).toBe(text);
  });

  it('words a share and the terms', () => {
    expect([0, 30, 50, 100].map(sharePhrase)).toEqual([
      'no share of treasure',
      '30% of a full share of treasure',
      'a half share of treasure',
      'a full share of treasure',
    ]);
    expect(termsPhrase(100, 50)).toBe('1 gp a day and a half share of treasure');
    expect(termsPhrase(0, 50)).toBe('no wage and a half share of treasure');
  });

  it('has a short form of a share and a wage, and a 0 for a column of amounts', () => {
    expect([0, 30, 50, 100].map(shareShort)).toEqual(['no share', '30% share', 'half share', 'full share']);
    expect([0, 50].map(wagePhrase)).toEqual(['no wage', '5 sp a day']);
    expect([0, 250].map(formatCopperSum)).toEqual(['0 gp', '2 gp and 5 sp']);
  });
});

describe('a level and a class', () => {
  it('leaves the level out for a normal human', () => {
    expect(classLevelLabel(3, 'Fighter')).toBe('Level 3 Fighter');
    expect(classLevelLabel(0, 'Normal Human')).toBe('Normal human');
    expect(classShortLabel(3, 'hollow Knight')).toBe('Hollow Knight 3');
    expect(classShortLabel(0, 'Normal Human')).toBe('Normal human');
    expect(classAndLevel(1, 'fighter')).toBe('level 1 fighter');
    expect(classAndLevel(0, 'normal human')).toBe('normal human');
  });
});

describe('hiring', () => {
  const person = (id: string, name: string, class_id: string, level: number) => ({
    applicant_id: id,
    name,
    class_id,
    level,
    wage_cp_per_day: 100,
    treasure_share_pct: 50,
  });
  const search = (fields: Record<string, unknown>) =>
    event('applicants_found', 'town.hiring.applicants_found', {
      applicants: [],
      new_applicant_ids: [],
      fee_gp: 0,
      payers: [],
      payments_gp: [],
      ...fields,
    });
  const brenna = person('applicant-0001', 'Brenna', 'fighter', 1);
  const odo = person('applicant-0002', 'Odo', 'normal_human', 0);

  it('lists the new people, who is still for hire, and whose purse paid', () => {
    const [line] = lines([
      search({
        applicants: [person('applicant-0000', 'Tomas', 'cleric', 3), brenna, odo],
        new_applicant_ids: ['applicant-0001', 'applicant-0002'],
        fee_gp: 10,
        payers: [HILD, BREE],
        payments_gp: [7, 3],
      }),
    ]);
    expect(line?.text).toBe(
      'The party spends a day looking for retainers and finds Brenna (level 1 fighter) and Odo (normal human).',
    );
    expect(line?.detail).toBe(
      "Tomas is still for hire. The search cost 10 gp, from Hild's and Bree's purses.",
    );
  });

  it('shows what each purse paid for a search down to the copper piece', () => {
    const [line] = lines([search({ fee_gp: 10, payers: [HILD, BREE], payments_cp: [750, 250] })]);
    expect(line?.detail).toBe(
      "The search cost 10 gp. Hild's purse: 7 gp and 5 sp. Bree's purse: 2 gp and 5 sp.",
    );
  });

  it('says when a search finds no one, or no one new', () => {
    expect(texts([search({})])).toEqual(['The party spends a day looking for retainers and finds no one.']);
    expect(texts([search({ applicants: [brenna] })])).toEqual([
      'The party spends a day looking for retainers and finds no one new.',
    ]);
  });

  it('reads a hire as one line, with the class from the new member', () => {
    const hired = event('retainer_hired', 'town.hiring.hired', {
      character_id: BRENNA,
      employer_id: HILD,
      wage_cp_per_day: 100,
      treasure_share_pct: 50,
      xp_share_pct: 50,
    });
    const accepted = event('offer_answered', 'town.hiring.offer_accepted', {
      character_id: HILD,
      applicant_id: 'applicant-0001',
      name: 'Brenna',
      wage_cp_per_day: 100,
      treasure_share_pct: 50,
      member_id: BRENNA,
    });
    const [line, ...rest] = lines([
      accepted,
      added(BRENNA, { name: 'Brenna', kind: 'retainer', controller_id: HILD }),
      hired,
    ]);
    expect(rest).toEqual([]);
    expect(line?.text).toBe(
      'Hild hires Brenna, a level 1 fighter, for 1 gp a day and a half share of treasure.',
    );
    expect(line?.detail).toBe('Brenna keeps 50% of the experience they earn.');
    expect(
      texts([
        added(ODO, { name: 'Odo', kind: 'retainer', class_id: 'normal_human', level: 0 }),
        { ...hired, character_id: ODO, wage_cp_per_day: 10, treasure_share_pct: 0 },
      ]),
    ).toEqual(['Hild hires Odo, a normal human, for 1 sp a day and no share of treasure.']);
  });

  it('says that a retainer who waited in town is back, which no other event says', () => {
    const back = added(BRENNA, { name: 'Brenna', kind: 'retainer', controller_id: HILD, returned: true });
    expect(describeEvents([back], ctx).map((line) => line.text)).toEqual(['Brenna returns to the party.']);
  });

  it('gives the referee the dice of a hiring roll', () => {
    const roll = event('hiring_reaction_rolled', 'retainer.hiring.rolled', {
      visibility: 'referee',
      character_id: HILD,
      applicant_id: 'applicant-0001',
      rolls: [9, 11],
      charisma_modifier: 1,
      offer_modifier: 0,
      reputation_modifier: 0,
      ill_will_modifier: -3,
      modifier: -2,
      total: 9,
      result: 'accepted',
      loyalty_modifier: 1,
    });
    const [line] = lines([roll]);
    expect(line?.text).toBe('Hiring roll for Brenna: 9.');
    expect(line?.detail).toBe(
      'Rolled 9, then 11 on 2d6, −2 = 9. Charisma +1, ill will −3. Brenna starts with +1 loyalty.',
    );
    expect(describeRoll(roll, ctx)).toMatchObject({
      label: 'Hiring roll for Brenna',
      badge: 'Accepts',
      owner: { kind: 'referee' },
      refereeOnly: true,
    });
  });

  it('words a refused search by its command, and a purchase as before', () => {
    const refusal = { code: 'items.purchase.insufficient_funds', params: { cost_gp: 10 } };
    expect(describeRejection(refusal, ctx, { command: 'seek_retainers' })).toBe(
      "The party doesn't have 10 gp.",
    );
    expect(describeRejection(refusal, ctx)).toBe("You don't have 10 gp.");
  });
});

describe('wages', () => {
  it('names one retainer paid for one day, and the purse', () => {
    const [line] = lines([wage(BRENNA, 100)]);
    expect(line?.text).toBe('The party pays Brenna 1 gp for the day.');
    expect(line?.detail).toBe("From Hild's purse.");
  });

  it("merges a week's wages past the day's food, and adds up each purse", () => {
    const days = Array.from({ length: 7 }, () => [
      eats(HILD),
      eats(BRENNA),
      eats(ODO),
      wage(BRENNA, 100),
      wage(ODO, 50, { payers: [HILD, ODO], payments_cp: [30, 20] }),
    ]).flat();
    const paid = lines(days).filter((line) => line.eventType === 'wage_paid');
    expect(paid.map((line) => line.text)).toEqual([
      "The party pays 7 days' wages. Brenna: 7 gp. Odo: 3 gp and 5 sp.",
    ]);
    expect(paid[0]?.detail).toBe("Hild's purse: 9 gp and 1 sp. Odo's purse: 1 gp and 4 sp.");
  });

  it("keeps the days' rations on one line around the wages", () => {
    const drinks = (id: string) => ({ ...eats(id), kind: 'water' });
    const day = [eats(HILD), drinks(HILD), eats(BREE), drinks(BREE), wage(BRENNA, 100)];
    const rationed = texts([...day, ...day, ...day]);
    expect(rationed).toEqual([
      'Hild and Bree eat and drink for 3 days.',
      'The party pays Brenna 3 gp for 3 days.',
    ]);
  });

  describe("the referee's dusks and dawns", () => {
    const drinks = (id: string) => ({ ...eats(id), kind: 'water' });
    const moment = (name: 'dawn' | 'dusk') =>
      event('dawn_dusk', `session.time.${name}`, { visibility: 'referee', moment: name, rounds_total: 0 });
    const meals = [eats(HILD), drinks(HILD), eats(BREE), drinks(BREE)];
    const day = [moment('dusk'), ...meals, wage(BRENNA, 100), wage(ODO, 10), moment('dawn')];

    it('reads a rest of several days as the players do', () => {
      const rest = [...day, ...day, ...day];
      const merged = [
        'Hild and Bree eat and drink for 3 days.',
        "The party pays 3 days' wages: 3 gp to Brenna and 3 sp to Odo.",
      ];
      expect(texts(rest)).toEqual(merged);
      expect(describeEvents(rest, ctx, { only: 'player' }).map((line) => line.text)).toEqual(merged);
    });

    it('keeps the dusk and the dawn of an entry with one dawn', () => {
      expect(texts(day)).toEqual([
        'Dusk falls.',
        'Hild and Bree eat and drink.',
        "The party pays the day's wages: 1 gp to Brenna and 1 sp to Odo.",
        'Dawn breaks.',
      ]);
    });

    it("leaves out the daylight's dusks and dawns too, for everyone, and keeps those of one day", () => {
      const daylight = (name: 'dawn' | 'dusk') =>
        event('light', `exploration.light.${name}`, { character_id: null, source: 'daylight' });
      const outdoors = [
        daylight('dusk'),
        moment('dusk'),
        ...meals,
        wage(BRENNA, 100),
        daylight('dawn'),
        moment('dawn'),
      ];
      const read = (events: LooseEvent[], only?: 'player') =>
        describeEvents(events, ctx, only === undefined ? {} : { only }).map((line) => line.text);
      for (const only of [undefined, 'player'] as const) {
        expect(read([...outdoors, ...outdoors, ...outdoors], only)).toEqual([
          'Hild and Bree eat and drink for 3 days.',
          'The party pays Brenna 3 gp for 3 days.',
        ]);
        expect(read(outdoors, only)).toEqual([
          'Dusk falls.',
          'Hild and Bree eat and drink.',
          'The party pays Brenna 1 gp for the day.',
          'Dawn breaks.',
        ]);
      }
    });

    it('joins two days around one dawn', () => {
      const night = [...meals, wage(BRENNA, 100)];
      expect(texts([...night, moment('dawn'), moment('dusk'), ...night])).toEqual([
        'Hild and Bree eat and drink for 2 days.',
        'The party pays Brenna 2 gp for 2 days.',
        'Dawn breaks.',
        'Dusk falls.',
      ]);
    });
  });

  it('ends a run on a day when the party comes up short, with a line for each retainer', () => {
    expect(
      texts([
        wage(BRENNA, 100),
        wage(ODO, 10),
        wage(BRENNA, 100),
        wage(ODO, 10),
        wage(BRENNA, 40, { owed_cp: 60 }),
        wage(ODO, 0, { owed_cp: 10 }),
      ]),
    ).toEqual([
      "The party pays 2 days' wages: 2 gp to Brenna and 2 sp to Odo.",
      "The party can't pay all of Brenna's wage and now owes them 6 sp.",
      "The party can't pay Odo's wage and now owes them 1 sp.",
    ]);
  });

  it('gives the whole debt after several short days', () => {
    expect(texts([wage(BRENNA, 40, { owed_cp: 60 }), wage(BRENNA, 0, { owed_cp: 160 })])).toEqual([
      "The party can't pay all of Brenna's wages and now owes them 1 gp and 6 sp.",
    ]);
  });

  it('starts a new line when something happens between two days', () => {
    const journal = event('note_recorded', 'session.note.recorded', { text: 'A caravan arrives.' });
    expect(
      texts([wage(BRENNA, 100), journal, wage(BRENNA, 100)]).filter((text) => text.includes('pays')),
    ).toHaveLength(2);
  });
});

describe('settling up', () => {
  const paid = (fields: Record<string, unknown>) =>
    event('retainer_paid', 'town.retainers.paid', {
      character_id: BRENNA,
      employer_id: HILD,
      paid_cp: 0,
      bonus_cp: 0,
      owed_cp: 0,
      payers: [],
      payments_cp: [],
      ...fields,
    });

  it.each([
    [{ paid_cp: 250 }, 'The party pays Brenna 2 gp and 5 sp.'],
    [{ paid_cp: 250, bonus_cp: 100 }, 'The party pays Brenna 2 gp and 5 sp, plus a bonus of 1 gp.'],
    [{ bonus_cp: 100 }, 'The party pays Brenna a bonus of 1 gp.'],
    [{ paid_cp: 250, owed_cp: 50 }, 'The party pays Brenna 2 gp and 5 sp and still owes them 5 sp.'],
    [{ owed_cp: 50 }, "The party can't pay Brenna and still owes them 5 sp."],
  ])('words a payment of %o', (fields, text) => {
    expect(texts([paid(fields)])).toEqual([text]);
  });

  it("states a retainer's terms without saying that they changed", () => {
    expect(texts([terms(BRENNA, { owed_cp: 50 })])).toEqual([
      'Brenna works for Hild for 1 gp a day and a half share of treasure.',
    ]);
  });

  it('says a share, and the whole debt only when it is more', () => {
    const due = (owed_cp: number) =>
      event('treasure_share_due', 'town.retainers.share_due', {
        character_id: BRENNA,
        employer_id: HILD,
        gain_cp: 33300,
        total_shares: 450,
        treasure_share_pct: 50,
        share_cp: 3700,
        owed_cp,
      });
    const [line] = lines([due(3700)]);
    expect(line?.text).toBe("Brenna's share of the treasure is 37 gp.");
    expect(line?.detail).toBe('The party brought back 333 gp, and Brenna gets a half share of treasure.');
    expect(texts([due(4000)])).toEqual([
      "Brenna's share of the treasure is 37 gp. The party now owes them 40 gp in all.",
    ]);
  });

  it('names who stays, and says nothing when nobody does', () => {
    const settled = (character_ids: string[]) =>
      event('retainers_settled', 'town.retainers.settled', { character_ids });
    expect(texts([settled([BRENNA])])).toEqual(['Brenna stays with the party.']);
    expect(texts([settled([BRENNA, ODO])])).toEqual(['Brenna and Odo stay with the party.']);
    expect(texts([settled([])])).toEqual([]);
  });

  it('gives the referee the loyalty check, with its modifier and its cause', () => {
    const [line] = lines([
      event('loyalty_checked', 'retainer.loyalty.failed', {
        visibility: 'referee',
        retainer_id: BRENNA,
        loyalty: 8,
        roll: 11,
        modifier: 2,
        passed: false,
        cause: 'half_fallen',
      }),
    ]);
    expect(line?.text).toBe('Brenna fails a loyalty check.');
    expect(line?.detail).toBe(
      'Loyalty 8, +2 for this check. Rolled 11 on 2d6. At least half the party was out of the fight.',
    );
  });

  it("tells the players a reputation got worse, and only the referee the hiring roll's modifier", () => {
    const [line] = lines([
      event('reputation_changed', 'session.member.reputation_changed', {
        character_id: HILD,
        reputation: -1,
        previous_reputation: 0,
      }),
    ]);
    expect(line).toMatchObject({
      text: "Hild's reputation as an employer gets worse.",
      detail: "People for hire are now less likely to accept Hild's offers.",
      refereeDetail: "Hild's hiring rolls now get −1.",
    });
  });
});

describe('joining and leaving', () => {
  it('says a companion joins by the class the players see, and tells the referee the true one', () => {
    const companion = { name: 'Mirel', kind: 'companion', shown_class_id: 'fighter' };
    const [referee] = lines([added(MIREL, { ...companion, class_id: 'thief', level: 3 })]);
    expect(referee).toMatchObject({
      text: 'Mirel, a fighter, joins the party as a companion.',
      detail: 'The referee controls Mirel.',
      refereeDetail: 'Mirel is really a level 3 thief.',
      importance: 'major',
    });
    const [player] = lines([added(MIREL, { ...companion, class_id: 'fighter', level: 0 })]);
    expect(player?.text).toBe(referee?.text);
    expect(player?.refereeDetail).toBeUndefined();
    expect(JSON.stringify(player)).not.toMatch(/level/);
  });

  it('gives the level of a companion a player controls', () => {
    const [line] = lines([added(MIREL, { name: 'Mirel', kind: 'companion', level: 2, controller_id: HILD })]);
    expect(line?.text).toBe('Mirel, a level 2 fighter, joins the party as a companion.');
    expect(line?.detail).toBe('Mirel takes orders from Hild.');
  });

  it.each([
    ['removed', {}, 'Brenna leaves the party.'],
    ['left', {}, 'Brenna leaves the party.'],
    ['removed', { removed_with: HILD }, 'Brenna leaves with Hild.'],
    ['quit', {}, 'Brenna quits and leaves the party.'],
    ['dismissed', {}, 'The party dismisses Brenna.'],
    ['deserted', {}, 'Brenna deserts the party. Their gear goes with them.'],
  ])('words a member who leaves with the reason %s and %o', (reason, fields, text) => {
    expect(texts([removed(BRENNA, 'Brenna', reason, { given_to: HILD, ...fields })])).toEqual([text]);
  });

  it('leaves a statue behind', () => {
    const entry = {
      command_type: 'dismiss_retainer',
      events: [removed(BRENNA, 'Brenna', 'dismissed')],
      names: { members: {}, groups: {}, monsters: {}, items: {}, petrified: [BRENNA] },
    };
    expect(describeGameEntry(entry, ctx).map((line) => line.text)).toEqual([
      'The party leaves Brenna behind.',
    ]);
  });

  it('takes the goods from a member the referee removes, and gives them from one who leaves', () => {
    const given = event('items_given', 'exploration.items.given', {
      character_id: BRENNA,
      recipient_id: HILD,
      item_ids: [],
      coins: { gp: 3 },
      coins_gp_value: 3,
    });
    expect(texts([given, removed(BRENNA, 'Brenna', 'removed', { given_to: HILD })])).toEqual([
      'Hild takes 3 gold pieces from Brenna.',
      'Brenna leaves the party.',
    ]);
    expect(texts([given, removed(BRENNA, 'Brenna', 'quit', { given_to: HILD })])[0]).toBe(
      'Brenna gives 3 gold pieces to Hild.',
    );
  });
});

describe('desertion and orders', () => {
  it.each([
    ['employer_fell', 'Brenna has lost their employer, Hild, and is deserting.'],
    ['half_fallen', 'At least half the party is out of the fight, and Brenna is deserting.'],
    ['ruling', 'Brenna is deserting.'],
  ])('says once that a retainer deserts during an encounter, for %s', (cause, text) => {
    expect(texts([deserting(BRENNA, cause), terms(BRENNA, { deserting: true })])).toEqual([text]);
  });

  it.each([
    [
      'employer_fell',
      'Brenna has lost their employer, Hild, and deserts the party. Their gear goes with them.',
    ],
    [
      'half_fallen',
      'At least half the party is out of the fight, and Brenna deserts. Their gear goes with them.',
    ],
  ])('says why a retainer who leaves at once deserts, for %s', (cause, text) => {
    const [line, ...rest] = lines([
      deserting(BRENNA, cause),
      terms(BRENNA, { deserting: true, owed_cp: 300 }),
      removed(BRENNA, 'Brenna', 'deserted'),
    ]);
    expect(rest).toEqual([]);
    expect(line?.text).toBe(text);
    expect(line?.detail).toBe('The party owed Brenna 3 gp.');
  });

  it('says who gives the orders now, and nothing when the change of kind says it', () => {
    const control = (controller_id: string | null) =>
      event('control_changed', 'session.member.control_changed', {
        character_id: MIREL,
        controller_id,
        previous_controller_id: HILD,
        cause: null,
      });
    const kind = (fields: Record<string, unknown>) =>
      event('member_kind_changed', 'session.member.kind_changed', {
        character_id: MIREL,
        previous_kind: 'companion',
        employer_id: null,
        ...fields,
      });
    expect(texts([control(BREE)])).toEqual(['Mirel now takes orders from Bree.']);
    expect(texts([control(null)])).toEqual(['The referee now controls Mirel.']);
    expect(texts([control(null)], { ...ctx, noReferee: true })).toEqual(['Mirel has no player.']);
    expect(texts([kind({ kind: 'player_character' }), control(MIREL)])).toEqual([
      'Mirel is now a player character.',
    ]);
    expect(texts([kind({ kind: 'retainer', employer_id: HILD }), terms(MIREL), control(HILD)])).toEqual([
      'Mirel now works for Hild for 1 gp a day and a half share of treasure.',
    ]);
  });

  it('says what a member who flees was doing, and never names the scroll', () => {
    const dropped = (fields: Record<string, unknown>) =>
      event('declaration_dropped', 'tactical.declaration.dropped', {
        character_id: BRENNA,
        cause: 'afraid',
        spell_id: null,
        reversed: false,
        scroll: false,
        ...fields,
      });
    expect(texts([dropped({ spell_id: 'magic_missile' })])).toEqual([
      'Brenna stops casting Magic Missile and flees.',
    ]);
    expect(texts([dropped({ scroll: true })])).toEqual(['Brenna stops reading a scroll and flees.']);
  });

  it('says that a confused member stops the cast, and never that they flee', () => {
    const dropped = (fields: Record<string, unknown>) =>
      event('declaration_dropped', 'tactical.declaration.dropped', {
        character_id: BRENNA,
        cause: 'confused',
        spell_id: null,
        reversed: false,
        scroll: false,
        ...fields,
      });
    expect(texts([dropped({ spell_id: 'magic_missile' })])).toEqual([
      'Brenna is confused and stops casting Magic Missile.',
    ]);
    expect(texts([dropped({ scroll: true })])).toEqual(['Brenna is confused and stops reading a scroll.']);
  });

  it("names the adventure's character in a held arrival", () => {
    expect(
      texts([
        event('command_held', 'session.command.held', { command_type: 'join_party', character_ref: 'mirel' }),
      ]),
    ).toEqual(['Mirel is due to join the party after the encounter.']);
  });
});

describe('a class for a normal human', () => {
  const chosen = (fields: Record<string, unknown>) =>
    event('class_chosen', 'session.member.class_chosen', {
      character_id: ODO,
      class_id: 'magic_user',
      previous_class_id: 'normal_human',
      level: 1,
      xp_before: 100,
      xp_after: 100,
      hp_rolled: 4,
      hp_gained: 2,
      unequipped_item_ids: [],
      ...fields,
    });

  it('says the hit points gained and what the class puts away', () => {
    const [line] = lines([chosen({ unequipped_item_ids: ['sword'], xp_before: 3000, xp_after: 2499 })]);
    expect(line?.text).toBe(
      "Odo becomes a magic-user and gains 2 hit points. Odo puts away the sword, which magic-users can't use.",
    );
    expect(line?.detail).toBe('The new hit die gave 4. Odo keeps 2,499 of their 3,000 experience points.');
  });

  it('says when the die gave no more than the member had', () => {
    const [line] = lines([chosen({ hp_rolled: 1, hp_gained: 0 })]);
    expect(line?.text).toBe('Odo becomes a magic-user.');
    expect(line?.detail).toBe('The new hit die gave 1, no more than Odo already had.');
    expect(describeRoll(chosen({}), ctx)).toMatchObject({ label: "Odo's hit points as a magic-user" });
  });

  it('gives the base award for a trip, because a retainer keeps only part of it', () => {
    const trip = (survivors: string[], share: number) =>
      event('adventure_xp_award', 'session.xp.adventure_award', {
        monster_xp: 0,
        treasure_xp: 1433,
        share,
        survivors,
      });
    expect(texts([trip([HILD, BRENNA], 716)])).toEqual([
      'The party earns 0 XP from monsters and 1,433 XP from treasure. Each of the 2 survivors has a base award of 716 XP.',
    ]);
    expect(texts([trip([HILD], 1433)])).toEqual([
      'The party earns 0 XP from monsters and 1,433 XP from treasure. The base award is 1,433 XP.',
    ]);
  });

  it('says the share of an award a retainer keeps, and nothing for one who keeps none', () => {
    const award = (fields: Record<string, unknown>) =>
      event('xp_awarded', 'session.xp.awarded', {
        character_id: BRENNA,
        award: 100,
        modified_award: 50,
        gained: 50,
        clamped: false,
        ...fields,
      });
    const [line] = lines([award({ xp_share_pct: 50 })]);
    expect(line?.text).toBe('Brenna gains 50 XP.');
    expect(line?.detail).toBe('Base award 100, adjusted to 50. Brenna keeps 50% of each award.');
    expect(texts([award({ xp_share_pct: 0, gained: 0, modified_award: 0 })])).toEqual([]);
  });
});

describe("the numbers on a companion's hidden sheet", () => {
  const attack = (fields: Record<string, unknown>) =>
    event('attack_rolled', 'combat.attack.hit', {
      attacker_id: MIREL,
      defender_id: HILD,
      attack_name: 'Sword',
      roll: 14,
      modifier: 2,
      total: 16,
      required: 12,
      defender_ac: 6,
      natural: null,
      back_stab: false,
      ...fields,
    });

  it.each([
    [{ modifier: null, total: null, required: null }, 'Rolled 14 against armour class 6.'],
    [{ required: null, defender_ac: null }, 'Rolled 14 +2 = 16.'],
    [{ modifier: null, total: null, required: null, defender_ac: null }, 'Rolled 14.'],
    [
      { modifier: null, total: null, required: null, defender_ac: null, natural: 20 },
      'Rolled 14, a natural 20.',
    ],
  ])('leaves out what %o hides', (fields, detail) => {
    expect(lines([attack(fields)])[0]?.detail).toBe(detail);
  });

  it('gives a saving throw its die alone', () => {
    const [line] = lines([
      event('saving_throw_rolled', 'combat.save.failed', {
        target_id: MIREL,
        category: 'death',
        roll: 4,
        modifier: null,
        required: null,
      }),
    ]);
    expect(line?.detail).toBe('Rolled 4.');
  });
});
