import type { MemberView } from '@bxvtt/shared/bxapi';
import type { GameEvent } from '@bxvtt/shared/protocol';
import { describe, expect, it } from 'vitest';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import {
  goldAndSilver,
  latestSearch,
  newApplicants,
  offerers,
  owedFor,
  receiptOf,
  receiptSummary,
  retainersInService,
  searchResult,
  settleSummary,
  settleSums,
  tickedBonuses,
  waitingToSettle,
} from './hiring';
import { addRetainer, gameEntry, type RetainerFixture } from './testKit';

const NAMES = ['Ysolde Fenn', 'Wat Reedy', 'Hild', 'Bree'];

/** A party in which Brenna employs a retainer for each fixture. */
function party(...fixtures: RetainerFixture[]): MemberView[] {
  const snapshot = fixtureSnapshot('town', 'player');
  fixtures.forEach((fixture, index) => addRetainer(snapshot, 'Brenna', { name: NAMES[index], ...fixture }));
  return snapshot.game?.view.party ?? [];
}

function events(...list: Array<Record<string, unknown>>): GameEvent[] {
  return list as unknown as GameEvent[];
}

describe('who waits for the party to settle up', () => {
  it('leaves out the dead, those turned to stone, and the deserting', () => {
    const people = party(
      { unsettled: true },
      { unsettled: true, conditions: ['dead'] },
      { unsettled: true, conditions: ['petrified'] },
      { unsettled: true, deserting: true },
    );
    expect(waitingToSettle(people).map((member) => member.name)).toEqual(['Ysolde Fenn']);
  });

  it('says who is owed what, with a count in place of more than three names', () => {
    const owed = { unsettled: true, owed: 1050 };
    const summary = (...fixtures: RetainerFixture[]) => settleSummary(retainersInService(party(...fixtures)));
    expect(summary(owed)).toBe('The party owes Ysolde Fenn 10 gp and 5 sp.');
    expect(summary(owed, owed)).toBe('The party owes Ysolde Fenn and Wat Reedy 21 gp in all.');
    // Someone who is owed nothing isn't named.
    expect(summary(owed, { unsettled: true })).toBe('The party owes Ysolde Fenn 10 gp and 5 sp.');
    expect(summary(owed, owed, owed, owed)).toBe('The party owes 4 retainers 42 gp in all.');
    expect(summary({ unsettled: true })).toBe('The party owes nothing. Ysolde Fenn decides whether to stay.');
    expect(summary({}, {})).toBe('The party owes nothing. Ysolde Fenn and Wat Reedy decide whether to stay.');
    expect(summary({}, {}, {}, {})).toBe('The party owes nothing. 4 retainers decide whether to stay.');
  });
});

describe('what an amount owed is for', () => {
  const line = (fixture: RetainerFixture) => {
    const [retainer] = retainersInService(party(fixture));
    if (retainer === undefined) throw new Error('No retainer.');
    return owedFor(retainer.retainer);
  };

  it('tells the share of this adventure from what was owed before', () => {
    expect(line({ unsettled: true })).toBeNull();
    expect(line({ unsettled: true, owed: 500, adventureShare: 500 })).toBe('share of treasure');
    expect(line({ unsettled: true, owed: 300 })).toBe('back pay');
    expect(line({ unsettled: true, owed: 800, adventureShare: 500 })).toBe('5 gp share, 3 gp back pay');
  });

  it('counts what is left of a share as back pay once the party has settled up', () => {
    expect(line({ unsettled: false, owed: 200, adventureShare: 500 })).toBe('back pay');
  });
});

describe('the sums of a settlement', () => {
  const retainers = retainersInService(
    party(
      { id: 'a', owed: 500, unsettled: true, loyaltyBonus: 505 },
      { id: 'b', owed: 250, unsettled: true },
    ),
  );

  it('adds the bonuses to what the party owes', () => {
    expect(settleSums(retainers, 2000, ['a', 'gone'])).toEqual({
      funds: 2000,
      owed: 750,
      bonuses: 505,
      rest: 745,
      short: false,
      over: false,
    });
  });

  it('counts nothing for a tick when no bonus would make the retainer more loyal', () => {
    expect(settleSums(retainers, 2000, ['b'])).toMatchObject({ bonuses: 0, rest: 1250 });
    expect(tickedBonuses(retainers, ['a', 'b'])).toEqual([{ member_id: 'a', bonus_cp: 505 }]);
  });

  it('gives what the bonuses lack when the party can pay only what it owes', () => {
    expect(settleSums(retainers, 1000, ['a'])).toMatchObject({
      bonuses: 505,
      rest: 255,
      short: false,
      over: true,
    });
  });

  it('drops the bonuses and gives the shortfall when the party lacks coin', () => {
    expect(settleSums(retainers, 600, ['a'])).toMatchObject({ bonuses: 0, rest: 150, short: true });
  });
});

describe('the receipt', () => {
  const people = party({ id: 'ysolde', owed: 1000 }, { id: 'wat', owed: 500 }, { id: 'hild' });
  const paid = (id: string, fields: Record<string, unknown>) => ({
    event_type: 'retainer_paid',
    code: 'town.retainers.paid',
    character_id: id,
    employer_id: 'character-0001',
    bonus_cp: 0,
    owed_cp: 0,
    ...fields,
  });

  it('says whose purses paid, and puts someone who quit first with who has what they left', () => {
    const rows = receiptOf(
      events(
        paid('ysolde', {
          paid_cp: 1000,
          bonus_cp: 200,
          payers: ['character-0001', 'character-0002'],
          payments_cp: [900, 300],
        }),
        paid('wat', { paid_cp: 500, payers: ['character-0001'], payments_cp: [500] }),
        { event_type: 'items_given', character_id: 'wat', recipient_id: 'character-0001' },
        { event_type: 'member_removed', character_id: 'wat', name: 'Wat Reedy', reason: 'quit' },
      ),
      people,
    );
    expect(rows.map((row) => [row.name, row.paid, row.bonus, row.from, row.quit, row.leftWith])).toEqual([
      ['Wat Reedy', 500, 0, "From Brenna's purse", true, 'Brenna'],
      ['Ysolde Fenn', 1200, 200, "Brenna's purse: 9 gp. Wren's purse: 3 gp.", false, null],
      ['Hild', 0, 0, null, false, null],
    ]);
    expect(receiptSummary(rows)).toBe('The party paid 17 gp in all. Wat Reedy quit.');
  });

  it('says that the party had no coin while something is still owed', () => {
    const rows = receiptOf(
      events(paid('ysolde', { paid_cp: 0, owed_cp: 1000, payers: [], payments_cp: [] })),
      people,
    );
    expect(rows[0]).toMatchObject({ from: 'The party had no coin.', owed: 1000, paid: 0 });
    expect(receiptSummary(rows)).toBe('The party paid nothing.');
  });

  it('says that the coin ran out when someone else was paid', () => {
    const rows = receiptOf(
      events(
        paid('ysolde', { paid_cp: 1000, payers: ['character-0001'], payments_cp: [1000] }),
        paid('wat', { paid_cp: 0, owed_cp: 500, payers: [], payments_cp: [] }),
      ),
      people,
    );
    expect(rows.map((row) => row.from)).toEqual(["From Brenna's purse", 'The party ran out of coin.', null]);
  });
});

describe('searches', () => {
  const found = (ids: string[], fresh: string[]) => ({
    event_type: 'applicants_found',
    code: 'town.hiring.applicants_found',
    applicants: ids.map((id) => ({ applicant_id: id, name: id.toUpperCase() })),
    new_applicant_ids: fresh,
  });

  it('reads the newest search of this game', () => {
    const feed = [
      gameEntry(1, 'seek_retainers', [found(['a'], ['a'])]),
      gameEntry(2, 'seek_retainers', [found(['a', 'b'], ['b'])]),
      { ...gameEntry(3, 'seek_retainers', [found([], [])]), session_id: 'ses_other' },
    ];
    expect(latestSearch(feed, 'ses_test')?.new_applicant_ids).toEqual(['b']);
    expect(latestSearch([], 'ses_test')).toBeNull();
  });

  it('marks people as new only beside someone from an earlier search', () => {
    const search = (ids: string[], fresh: string[]) =>
      latestSearch([gameEntry(1, 'seek_retainers', [found(ids, fresh)])], 'ses_test');
    expect([...newApplicants(search(['a', 'b'], ['b']))]).toEqual(['b']);
    expect([...newApplicants(search(['a', 'b'], ['a', 'b']))]).toEqual([]);
    const said = (ids: string[], fresh: string[]) => {
      const result = search(ids, fresh);
      return result === null ? null : searchResult(result);
    };
    expect(said(['a', 'b'], ['a', 'b'])).toBe('Found A and B.');
    expect(said(['a'], [])).toBe('Found no one new.');
    expect(said([], [])).toBe('Found no one.');
  });
});

describe('offers', () => {
  it('come from the living player characters whose orders the viewer gives', () => {
    const people = party({ id: 'ysolde' });
    const mine = ['character-0001', 'character-0002', 'ysolde'];
    expect(offerers(people, mine).map((member) => member.name)).toEqual(['Brenna', 'Wren']);
    const [brenna, wren] = people;
    if (brenna === undefined || wren === undefined) throw new Error('No party.');
    brenna.conditions = ['dead'];
    expect(offerers(people, mine).map((member) => member.name)).toEqual(['Wren']);
    wren.conditions = ['dead'];
    expect(offerers(people, mine).map((member) => member.name)).toEqual(['Brenna', 'Wren']);
  });

  it('start another wage from at least what the person asks', () => {
    expect(goldAndSilver(50)).toEqual({ gold: 0, silver: 5 });
    expect(goldAndSilver(155)).toEqual({ gold: 1, silver: 6 });
    expect(goldAndSilver(195)).toEqual({ gold: 2, silver: 0 });
  });
});
