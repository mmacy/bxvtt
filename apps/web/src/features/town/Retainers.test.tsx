import type { ApplicantView, Rejection } from '@bxvtt/shared/bxapi';
import type { CommandResult, GameState } from '@bxvtt/shared/protocol';
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ShortcutLayer, useTableUi } from '@/app';
import { fixtureSnapshot, type FixtureRole, type Snapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { CharacterSheet } from '../sheet';
import { resetDungeonCache } from './hooks';
import {
  accepted,
  addRetainer,
  allowRetainers,
  gameEntry,
  giveValuables,
  refused,
  stubCatalog,
} from './testKit';
import { TownStage } from './TownStage';
import { useTownUi } from './townUi';

const [BRENNA, WREN] = ['character-0001', 'character-0002'] as const;

const KESTREL: ApplicantView = {
  id: 'applicant-0001',
  name: 'Kestrel',
  class_id: 'thief',
  class_name: 'Thief',
  level: 1,
  wage_cp_per_day: 100,
  treasure_share_pct: 50,
};
const JORUND: ApplicantView = {
  ...KESTREL,
  id: 'applicant-0002',
  name: 'Jorund',
  class_id: 'fighter',
  class_name: 'Fighter',
};

function gameOf(snapshot: Snapshot): GameState {
  if (snapshot.game === null) throw new Error('No game.');
  return snapshot.game;
}

/** A town where the party can hire. Sam plays Brenna and Wren and is the caller, and Ruth plays Osric and Tamsin. */
function town(role: FixtureRole = 'player'): Snapshot {
  const snapshot = fixtureSnapshot('town', role);
  allowRetainers(snapshot);
  return snapshot;
}

/** Puts people up for hire, whom every character can ask. */
function forHire(snapshot: Snapshot, people: ApplicantView[]): void {
  const { view } = gameOf(snapshot);
  view.town_applicants = people;
  view.town_offer_rejections = Object.fromEntries(
    view.party.map((member) => [member.id, Object.fromEntries(people.map((person) => [person.id, []]))]),
  );
}

/** Has bxapi refuse a character's offer to a person for hire. */
function refuse(snapshot: Snapshot, memberId: string, applicantId: string, code: string): void {
  const rejections = gameOf(snapshot).view.town_offer_rejections?.[memberId];
  if (rejections === undefined) throw new Error(`No offers from ${memberId}.`);
  rejections[applicantId] = [{ code, params: { character: memberId, applicant: applicantId, limit: 4 } }];
}

/** The sheet the table shell shows over the town. */
function SheetFromUi() {
  const memberId = useTableUi((s) => s.sheetMemberId);
  const close = useTableUi((s) => s.closeCharacterSheet);
  return <CharacterSheet memberId={memberId} onClose={close} />;
}

function setup(snapshot: Snapshot, section: 'square' | 'retainers' = 'retainers') {
  const api = createFakeApi();
  stubCatalog(api, { items: [] });
  useTownUi.setState({ section });
  const rendered = renderWithTable(
    <>
      <ShortcutLayer />
      <TownStage />
      <SheetFromUi />
    </>,
    { snapshot, api },
  );
  return { ...rendered, api, snapshot };
}

function panel(title: string): HTMLElement {
  const section = screen.getByRole('heading', { name: title }).closest('section');
  if (section === null) throw new Error(`No ${title} panel.`);
  return section;
}

function answered(answer: 'accepted' | 'refused' | 'ill_will'): CommandResult['events'] {
  return [
    {
      event_type: 'offer_answered',
      code: `town.hiring.offer_${answer}`,
      visibility: 'player',
      character_id: BRENNA,
      applicant_id: KESTREL.id,
      name: 'Kestrel',
      wage_cp_per_day: 200,
      treasure_share_pct: 50,
      member_id: answer === 'accepted' ? 'character-0005' : null,
    },
  ] as unknown as CommandResult['events'];
}

afterEach(() => {
  vi.restoreAllMocks();
});

beforeEach(() => {
  useTownUi.getState().reset();
  resetDungeonCache();
});

describe('the square', () => {
  it('has a card for the retainers, and returns focus to it from their page', async () => {
    const { user } = setup(town(), 'square');
    await user.click(screen.getByRole('button', { name: 'Visit people for hire' }));
    expect(screen.getByRole('heading', { level: 2, name: 'Retainers' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Back to the town square' }));
    expect(screen.getByRole('button', { name: 'Visit people for hire' })).toHaveFocus();
  });

  it('says whom to settle up with and opens the page', async () => {
    const snapshot = town();
    addRetainer(snapshot, 'Brenna', { owed: 300, unsettled: true });
    gameOf(snapshot).view.town_settle_rejections = [];
    const { user } = setup(snapshot, 'square');
    expect(screen.getByText('Settle up before you leave town')).toBeInTheDocument();
    expect(screen.getByText('Ysolde Fenn is owed 3 gp.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Settle up' }));
    expect(screen.getByRole('heading', { name: 'Settle up' })).toBeInTheDocument();
  });

  it('closes the question about leaving when the party has to settle up first', async () => {
    const snapshot = town();
    const { store } = setup(snapshot, 'square');
    act(() => useTownUi.getState().setLeaveOpen(true));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    const unsettled: Rejection = { code: 'town.retainers.unsettled', params: { retainers: [] } };
    act(() =>
      store
        .getState()
        .receiveGame(accepted(gameOf(snapshot), [], { town_enter_dungeon_rejections: [unsettled] }).game),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});

describe('looking for people', () => {
  it('states the day and the fee, sends the search, and says who came', async () => {
    const snapshot = town();
    const { api, user } = setup(snapshot);
    expect(
      screen.getByText('Looking takes a day and costs 5 gp, and you might find no one.'),
    ).toBeInTheDocument();
    expect(screen.getByText('No one yet')).toBeInTheDocument();
    const event = {
      event_type: 'applicants_found',
      code: 'town.hiring.applicants_found',
      visibility: 'player',
      applicants: [{ applicant_id: KESTREL.id, name: 'Kestrel' }],
      new_applicant_ids: [KESTREL.id],
    };
    api.sendCommand.mockResolvedValue(
      accepted(gameOf(snapshot), [event] as unknown as CommandResult['events'], {
        town_applicants: [KESTREL],
      }),
    );
    const button = screen.getByRole('button', { name: 'Look for retainers' });
    await user.click(button);
    expect(api.sendCommand.mock.calls[0]?.[1]).toEqual({ command_type: 'seek_retainers' });
    expect(await screen.findByText('Found Kestrel.')).toBeInTheDocument();
    expect(button).toHaveFocus();
    expect(
      screen.getByText("Looking again takes a day and costs 5 gp. Anyone you haven't hired might leave."),
    ).toBeInTheDocument();
  });

  it('tells a search that found nobody from a list that everyone left', () => {
    const search = (ids: string[]) => ({
      event_type: 'applicants_found',
      code: 'town.hiring.applicants_found',
      applicants: ids.map((id) => ({ applicant_id: id, name: id })),
      new_applicant_ids: ids,
    });
    const after = (ids: string[]) => {
      const snapshot = town();
      const entry = gameEntry(9, 'seek_retainers', [search(ids)]);
      snapshot.feed.entries = [{ ...entry, session_id: gameOf(snapshot).session_id } as typeof entry];
      return setup(snapshot);
    };
    const first = after([]);
    expect(screen.getByText('No one found')).toBeInTheDocument();
    first.unmount();
    after([KESTREL.id]);
    expect(screen.getByText('No one left')).toBeInTheDocument();
  });

  it("doesn't say that nobody has looked when the feed here might leave the search out", () => {
    const snapshot = town();
    snapshot.feed.has_more = true;
    const first = setup(snapshot);
    expect(screen.getByText('No one for hire')).toBeInTheDocument();
    expect(screen.queryByText('No one yet')).not.toBeInTheDocument();
    first.unmount();
    // A restored save is another session, and the feed keeps the entries of the one before.
    const restored = town();
    restored.feed.entries = [gameEntry(9, 'seek_retainers', [])];
    setup(restored);
    expect(screen.getByText('No one for hire')).toBeInTheDocument();
  });

  it('gives the reason when the party cannot pay for a search', () => {
    const snapshot = town();
    gameOf(snapshot).view.town_seek_retainers_rejections = [
      { code: 'items.purchase.insufficient_funds', params: { cost_gp: 5 } },
    ];
    setup(snapshot);
    expect(screen.getByRole('button', { name: 'Look for retainers' })).toHaveAccessibleDescription(
      "Looking for retainers costs 5 gp, and the party doesn't have enough.",
    );
  });

  it('lists whom each person refused, and why nobody of yours can ask', () => {
    const snapshot = town();
    forHire(snapshot, [KESTREL, JORUND]);
    refuse(snapshot, BRENNA, KESTREL.id, 'town.hiring.offer_already_refused');
    refuse(snapshot, BRENNA, JORUND.id, 'town.hiring.offer_already_refused');
    refuse(snapshot, WREN, JORUND.id, 'town.hiring.retainer_limit_reached');
    setup(snapshot);
    const rows = within(screen.getByRole('list', { name: 'For hire' })).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('Refused Brenna');
    expect(rows[0]).toHaveTextContent('1 gp a day');
    expect(rows[0]).toHaveTextContent('half share of treasure');
    expect(screen.getByRole('button', { name: 'Make an offer to Kestrel' })).toBeEnabled();
    const jorund = screen.getByRole('button', { name: 'Make an offer to Jorund' });
    expect(jorund).toHaveAttribute('aria-disabled', 'true');
    expect(jorund).toHaveAccessibleDescription('None of your characters can hire Jorund now.');
  });

  it('makes no offers while the party is full, unless the player has nobody to make them', () => {
    const snapshot = town();
    forHire(snapshot, [KESTREL]);
    const game = gameOf(snapshot);
    game.max_party_size = game.view.marching_order.length;
    const first = setup(snapshot);
    const offer = () => screen.getByRole('button', { name: 'Make an offer to Kestrel' });
    expect(offer()).toHaveAttribute('aria-disabled', 'true');
    expect(offer()).toHaveAccessibleDescription('The party is full.');
    first.unmount();
    game.seats = game.seats.filter((seat) => seat.member_id !== BRENNA && seat.member_id !== WREN);
    setup(snapshot);
    expect(offer()).toHaveAccessibleDescription('You need a character in the party to make an offer.');
  });

  it('names everyone who was refused when the names fit, and else counts them and opens the list', async () => {
    const snapshot = town('referee');
    forHire(snapshot, [KESTREL]);
    for (const id of [BRENNA, WREN, 'character-0003'])
      refuse(snapshot, id, KESTREL.id, 'town.hiring.offer_already_refused');
    const all = 'Refused Brenna, Wren, and Osric';
    const wide = setup(snapshot);
    expect(screen.queryByRole('button', { name: /^Refused/ })).not.toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'For hire' })).toHaveTextContent(all);
    wide.unmount();
    vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockReturnValue(200);
    const { user } = setup(snapshot);
    const badge = screen.getByRole('button', { name: 'Refused Brenna and 2 more' });
    expect(badge).toHaveTextContent('Refused Brenna and 2 more');
    await user.click(badge);
    expect(screen.getByRole('dialog', { name: 'Refused' })).toHaveTextContent(all);
  });

  it('says that your only character is dead or turned to stone', () => {
    for (const [condition, reason] of [
      ['dead', 'Brenna is dead.'],
      ['petrified', 'Brenna is turned to stone.'],
    ] as const) {
      const snapshot = town();
      const { view } = gameOf(snapshot);
      gameOf(snapshot).seats = gameOf(snapshot).seats.filter((seat) => seat.member_id !== WREN);
      forHire(snapshot, [KESTREL]);
      refuse(snapshot, BRENNA, KESTREL.id, 'items.give.unable_to_act');
      for (const member of view.party) if (member.id === BRENNA) member.conditions = [condition];
      const { unmount } = setup(snapshot);
      expect(screen.getByRole('button', { name: 'Make an offer to Kestrel' })).toHaveAccessibleDescription(
        reason,
      );
      unmount();
    }
  });
});

describe('an offer', () => {
  async function openOffer(snapshot: Snapshot) {
    const rendered = setup(snapshot);
    await rendered.user.click(screen.getByRole('button', { name: 'Make an offer to Kestrel' }));
    return { ...rendered, dialog: screen.getByRole('dialog', { name: 'Make an offer' }) };
  }

  function hiring(): Snapshot {
    const snapshot = town();
    forHire(snapshot, [KESTREL]);
    return snapshot;
  }

  it('starts from what they ask and the first character who can hire, and sends the terms', async () => {
    const snapshot = hiring();
    refuse(snapshot, BRENNA, KESTREL.id, 'town.hiring.offer_already_refused');
    const { api, user, dialog } = await openOffer(snapshot);
    expect(within(dialog).getByText('Asks for 1 gp a day and a half share of treasure')).toBeInTheDocument();
    const wren = within(dialog).getByRole('button', { name: /^Wren, 0 retainers, 4 at most/ });
    expect(wren).toHaveAttribute('aria-pressed', 'true');
    expect(wren).toHaveFocus();
    const brenna = within(dialog).getByRole('button', { name: /^Brenna/ });
    expect(brenna).toHaveAccessibleDescription(
      "Kestrel already turned Brenna down and won't consider another offer from them.",
    );
    await user.click(brenna);
    expect(brenna).toHaveAttribute('aria-pressed', 'false');

    await user.click(within(dialog).getByRole('radio', { name: 'Another wage' }));
    const gold = within(dialog).getByRole('spinbutton', { name: 'Gold pieces a day' });
    expect(gold).toHaveFocus();
    expect(gold).toHaveValue('1');
    await user.clear(gold);
    await user.type(gold, '3');
    await user.click(within(dialog).getByRole('radio', { name: 'Full share' }));
    api.sendCommand.mockResolvedValue(accepted(gameOf(snapshot), answered('refused')));
    await user.click(within(dialog).getByRole('button', { name: 'Make offer' }));
    expect(api.sendCommand.mock.calls[0]?.[1]).toEqual({
      command_type: 'offer_retainer',
      character_id: WREN,
      applicant_id: KESTREL.id,
      wage_cp_per_day: 300,
      treasure_share_pct: 100,
    });
  });

  it('shows a hire, and opens the new sheet', async () => {
    const snapshot = hiring();
    const joined = town();
    addRetainer(joined, 'Brenna', { id: 'character-0005', name: 'Kestrel' });
    const { api, user, dialog } = await openOffer(snapshot);
    api.sendCommand.mockResolvedValue(accepted(gameOf(snapshot), answered('accepted'), gameOf(joined).view));
    await user.click(within(dialog).getByRole('button', { name: 'Make offer' }));
    const answer = await screen.findByRole('dialog', { name: 'Hired' });
    expect(within(answer).getByRole('heading', { name: 'Kestrel joins the party' })).toHaveFocus();
    expect(answer).toHaveTextContent(
      'They take orders from Brenna and start at the back of the marching order.',
    );
    expect(within(answer).getByText('2 gp a day')).toBeInTheDocument();
    expect(within(answer).getByText('Half share')).toBeInTheDocument();
    await user.click(within(answer).getByRole('button', { name: 'Open sheet' }));
    expect(useTableUi.getState().sheetMemberId).toBe('character-0005');
    expect(screen.queryByText('Kestrel is no longer for hire.')).not.toBeInTheDocument();
  });

  it('lets the next character ask after a refusal, with the same terms', async () => {
    const snapshot = hiring();
    const { api, user, dialog } = await openOffer(snapshot);
    await user.click(within(dialog).getByRole('radio', { name: '2 gp a day' }));
    const after = hiring();
    refuse(after, BRENNA, KESTREL.id, 'town.hiring.offer_already_refused');
    api.sendCommand.mockResolvedValue(accepted(gameOf(snapshot), answered('refused'), gameOf(after).view));
    await user.click(within(dialog).getByRole('button', { name: 'Make offer' }));
    const answer = await screen.findByRole('dialog', { name: 'Refused' });
    expect(answer).toHaveTextContent("They won't consider another offer from Brenna.");
    await user.click(within(answer).getByRole('button', { name: 'Offer as Wren' }));
    const again = screen.getByRole('dialog', { name: 'Make an offer' });
    expect(within(again).getByRole('button', { name: /^Wren/ })).toHaveAttribute('aria-pressed', 'true');
    expect(within(again).getByRole('radio', { name: '2 gp a day' })).toBeChecked();
  });

  it('says that the town took offence only when that changed', async () => {
    const snapshot = hiring();
    const { api, user, dialog } = await openOffer(snapshot);
    api.sendCommand.mockResolvedValue(
      accepted(gameOf(snapshot), answered('ill_will'), {
        town_applicants: [],
        town_hiring_ill_will: true,
      }),
    );
    await user.click(within(dialog).getByRole('button', { name: 'Make offer' }));
    const answer = await screen.findByRole('dialog', { name: 'Offended' });
    expect(answer).toHaveTextContent('Kestrel takes offence and leaves');
    expect(answer).not.toHaveTextContent('less willing');
    await user.click(within(answer).getByRole('button', { name: 'Done' }));
    expect(screen.getByRole('heading', { name: 'For hire' })).toHaveFocus();
    expect(
      screen.getByText('People in Hollin Ferry are less willing to work for the party.'),
    ).toBeInTheDocument();
  });

  it('closes when someone else hires the person', async () => {
    const snapshot = hiring();
    const { store } = await openOffer(snapshot);
    act(() => store.getState().receiveGame(accepted(gameOf(snapshot), [], { town_applicants: [] }).game));
    expect((await screen.findAllByText('Kestrel is no longer for hire.')).length).toBeGreaterThan(0);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('keeps the terms and gives the reason when bxapi refuses', async () => {
    const snapshot = hiring();
    const { api, user, dialog } = await openOffer(snapshot);
    api.sendCommand.mockResolvedValue(
      refused(gameOf(snapshot), 'town.hiring.retainer_limit_reached', { character: BRENNA, limit: 1 }),
    );
    await user.click(within(dialog).getByRole('button', { name: 'Make offer' }));
    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent("Couldn't make the offer");
    expect(alert).toHaveTextContent("Brenna's Charisma allows 1 retainer at most.");
    await user.click(within(dialog).getByRole('radio', { name: 'Full share' }));
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Make offer' }));
    expect(await within(dialog).findByRole('alert')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: /^Wren/ }));
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('stays open until the answer comes', async () => {
    const snapshot = hiring();
    const { api, user, dialog } = await openOffer(snapshot);
    let answer: (result: CommandResult) => void = () => undefined;
    api.sendCommand.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await user.click(within(dialog).getByRole('button', { name: 'Make offer' }));
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDisabled();
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: 'Make an offer' })).toBeInTheDocument();
    act(() => answer(accepted(gameOf(snapshot), answered('accepted'))));
    expect(await screen.findByRole('dialog', { name: 'Hired' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it("keeps the town's shortcuts from leaving the page behind it", async () => {
    const { user } = await openOffer(hiring());
    for (const key of ['o', 'm', 'g']) await user.keyboard(key);
    expect(screen.getByRole('dialog', { name: 'Make an offer' })).toBeInTheDocument();
    expect(useTownUi.getState()).toMatchObject({ section: 'retainers', leaveOpen: false });
    await user.keyboard('{Escape}');
    await user.keyboard('o');
    expect(useTownUi.getState().section).toBe('outfitter');
  });
});

describe('settling up', () => {
  function owing(): Snapshot {
    const snapshot = town();
    addRetainer(snapshot, 'Brenna', {
      id: 'character-0005',
      owed: 1000,
      adventureShare: 1000,
      unsettled: true,
      loyaltyBonus: 1005,
    });
    addRetainer(snapshot, 'Osric', {
      id: 'character-0006',
      name: 'Wat Reedy',
      unsettled: true,
      loyaltyBonus: 600,
    });
    Object.assign(gameOf(snapshot).view, { town_settle_rejections: [], town_settle_funds_cp: 2550 });
    return snapshot;
  }

  const BONUS = 'Bonus of 10 gp and 5 cp for Ysolde Fenn';
  const WAT_BONUS = 'Bonus of 6 gp for Wat Reedy';
  const TOO_MUCH = 'More than the party has left.';

  it('pays with a bonus, and shows the receipt', async () => {
    const snapshot = owing();
    const { api, user } = setup(snapshot);
    const settle = panel('Settle up');
    expect(settle).toHaveTextContent('Works for Brenna');
    expect(settle).toHaveTextContent('share of treasure');
    expect(settle).toHaveTextContent('Nothing owed');
    const bonus = within(settle).getByRole('checkbox', { name: BONUS });
    expect(bonus).not.toBeChecked();
    await user.click(bonus);
    expect(within(settle).getByText('Left over').nextSibling).toHaveTextContent('5 gp, 4 sp, and 5 cp');
    const paid = [
      {
        event_type: 'retainer_paid',
        code: 'town.retainers.paid',
        character_id: 'character-0005',
        employer_id: BRENNA,
        paid_cp: 1000,
        bonus_cp: 1005,
        owed_cp: 0,
        payers: [BRENNA],
        payments_cp: [2005],
      },
    ] as unknown as CommandResult['events'];
    api.sendCommand.mockResolvedValue(
      accepted(gameOf(snapshot), paid, {
        town_settle_rejections: [{ code: 'town.retainers.nothing_to_settle', params: {} }],
      }),
    );
    await user.click(within(settle).getByRole('button', { name: 'Pay 20 gp and 5 cp' }));
    expect(api.sendCommand.mock.calls[0]?.[1]).toEqual({
      command_type: 'settle_retainers',
      bonuses: [{ member_id: 'character-0005', bonus_cp: 1005 }],
    });
    expect(await screen.findByRole('heading', { name: 'Settled up' })).toHaveFocus();
    expect(screen.getByText('The party paid 20 gp and 5 cp in all.')).toBeInTheDocument();
    expect(panel('Settled up')).toHaveTextContent("From Brenna's purse");
    await user.click(screen.getByRole('button', { name: 'Close the receipt' }));
    expect(screen.queryByRole('heading', { name: 'Settled up' })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'For hire' })).toHaveFocus());
    expect(useTownUi.getState().settleDraft).toEqual([]);
  });

  it('pays what it can when the party is short, with no bonus', async () => {
    const snapshot = owing();
    gameOf(snapshot).view.town_settle_funds_cp = 400;
    useTownUi.getState().setBonus('character-0005', true);
    const { api, user } = setup(snapshot);
    const settle = panel('Settle up');
    expect(within(settle).getByText('Short by').nextSibling).toHaveTextContent('6 gp');
    expect(settle).toHaveTextContent('Unpaid retainers become less loyal.');
    expect(settle).not.toHaveTextContent('A bonus can make a retainer more loyal.');
    expect(within(settle).queryByRole('checkbox')).not.toBeInTheDocument();
    api.sendCommand.mockResolvedValue(accepted(gameOf(snapshot)));
    await user.click(within(settle).getByRole('button', { name: 'Pay what you can' }));
    expect(api.sendCommand.mock.calls[0]?.[1]).toEqual({ command_type: 'settle_retainers', bonuses: [] });
  });

  it('locks a bonus that costs more than what the ticked ones leave', async () => {
    const { api, user } = setup(owing());
    const ysolde = screen.getByRole('checkbox', { name: BONUS });
    const wat = screen.getByRole('checkbox', { name: WAT_BONUS });
    expect(ysolde).not.toHaveAccessibleDescription();
    await user.click(wat);
    // 25 gp and 5 sp, less the 10 gp owed and the 6 gp bonus, leaves 9 gp and 5 sp.
    expect(ysolde).toHaveAttribute('aria-readonly', 'true');
    expect(ysolde).toHaveAccessibleDescription(TOO_MUCH);
    await user.click(ysolde);
    expect(ysolde).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Pay 16 gp' })).toBeEnabled();
    await user.click(wat);
    await user.click(ysolde);
    expect(ysolde).toBeChecked();
    expect(wat).toHaveAccessibleDescription(TOO_MUCH);
    expect(api.sendCommand).not.toHaveBeenCalled();
  });

  it('follows bxapi when a ticked bonus changes or stops working', async () => {
    const snapshot = owing();
    const { store, user } = setup(snapshot);
    await user.click(screen.getByRole('checkbox', { name: BONUS }));
    const withBonus = (amount: number | null) => {
      const party = structuredClone(gameOf(snapshot).view.party);
      for (const member of party)
        if (member.id === 'character-0005' && member.retainer) member.retainer.loyalty_bonus_cp = amount;
      return accepted(gameOf(snapshot), [], { party }).game;
    };
    act(() => store.getState().receiveGame(withBonus(300)));
    expect(screen.getByRole('checkbox', { name: 'Bonus of 3 gp for Ysolde Fenn' })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Pay 13 gp' })).toBeEnabled();
    act(() => store.getState().receiveGame({ ...withBonus(null), revision: 99 }));
    expect(screen.queryByRole('checkbox', { name: /Ysolde/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pay 10 gp' })).toBeEnabled();
  });

  it("can't pay when the coin for a ticked bonus is gone, until the player clears it", async () => {
    const snapshot = owing();
    const { api, store, user } = setup(snapshot);
    await user.click(screen.getByRole('checkbox', { name: BONUS }));
    act(() =>
      store.getState().receiveGame(accepted(gameOf(snapshot), [], { town_settle_funds_cp: 2000 }).game),
    );
    const settle = panel('Settle up');
    expect(within(settle).queryByText('Left over')).not.toBeInTheDocument();
    expect(within(settle).getByText('Short by').nextSibling).toHaveTextContent('5 cp');
    const pay = within(settle).getByRole('button', { name: 'Pay 20 gp and 5 cp' });
    expect(pay).toHaveAccessibleDescription(
      'What the party owes and the bonuses come to 20 gp and 5 cp, but the party has only 20 gp.',
    );
    await user.click(pay);
    expect(api.sendCommand).not.toHaveBeenCalled();
    expect(within(settle).getByRole('checkbox', { name: WAT_BONUS })).toHaveAccessibleDescription(TOO_MUCH);
    const ysolde = within(settle).getByRole('checkbox', { name: BONUS });
    expect(ysolde).not.toHaveAccessibleDescription();
    await user.click(ysolde);
    expect(within(settle).getByText('Left over').nextSibling).toHaveTextContent('10 gp');
    expect(within(settle).getByRole('button', { name: 'Pay 10 gp' })).toBeEnabled();
  });

  it('offers a bonus only for someone whom it would make more loyal', () => {
    const snapshot = owing();
    addRetainer(snapshot, 'Brenna', { id: 'character-0007', name: 'Hild', owed: 100 });
    const first = setup(snapshot);
    expect(panel('Settle up')).toHaveTextContent('Hild');
    expect(screen.getAllByRole('checkbox')).toHaveLength(2);
    expect(screen.queryByRole('checkbox', { name: /Hild/ })).not.toBeInTheDocument();
    first.unmount();
    const backPay = town();
    addRetainer(backPay, 'Brenna', { owed: 100 });
    Object.assign(gameOf(backPay).view, { town_settle_rejections: [], town_settle_funds_cp: 500 });
    setup(backPay);
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByText('A bonus can make a retainer more loyal.')).not.toBeInTheDocument();
    expect(screen.queryByText('Bonuses')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pay 1 gp' })).toBeEnabled();
  });

  it('takes a refusal away once you change a bonus', async () => {
    const snapshot = owing();
    const { api, user } = setup(snapshot);
    api.sendCommand.mockResolvedValue(
      refused(gameOf(snapshot), 'town.retainers.bonus_unaffordable', { cost_cp: 2000, funds_cp: 1500 }),
    );
    await user.click(screen.getByRole('button', { name: 'Pay 10 gp' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't settle up");
    await user.click(screen.getByRole('checkbox', { name: BONUS }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows work only on the button you pressed', async () => {
    const { api, user } = setup(owing());
    api.sendCommand.mockReturnValue(new Promise(() => undefined));
    const pay = screen.getByRole('button', { name: 'Pay 10 gp' });
    await user.click(pay);
    expect(pay).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('button', { name: 'Look for retainers' })).not.toHaveAttribute('aria-busy');
  });

  it('drops the bonuses when someone else settles up, on whatever page you are', () => {
    const snapshot = owing();
    const { store } = setup(snapshot, 'square');
    act(() => useTownUi.getState().setBonus('character-0005', true));
    const settled = structuredClone(gameOf(snapshot).view.party);
    for (const member of settled) if (member.retainer) member.retainer.unsettled = false;
    act(() => store.getState().receiveGame(accepted(gameOf(snapshot), [], { party: settled }).game));
    expect(useTownUi.getState().settleDraft).toEqual([]);
  });

  it('drops the bonuses for a settlement that it learns of from the feed', () => {
    const { store } = setup(owing());
    act(() => useTownUi.getState().setBonus('character-0005', true));
    const entry = gameEntry(9999, 'settle_retainers', [
      { event_type: 'retainers_settled', code: 'town.retainers.settled', visibility: 'player' },
    ]);
    act(() => store.getState().receiveFeedPage({ entries: [entry], has_more: false }, 'newer'));
    expect(useTownUi.getState().settleDraft).toEqual([]);
  });

  it('drops the bonuses when the party leaves town', () => {
    const { unmount } = setup(owing());
    act(() => useTownUi.getState().setBonus('character-0005', true));
    unmount();
    expect(useTownUi.getState().settleDraft).toEqual([]);
  });

  it('drops the bonuses and the carts when the game changes, and keeps them within a game', () => {
    const snapshot = owing();
    const { store } = setup(snapshot);
    act(() => {
      useTownUi.getState().setBonus('character-0005', true);
      useTownUi.setState({ carts: { [BRENNA]: {} } });
    });
    act(() => store.getState().receiveGame(accepted(gameOf(snapshot)).game));
    expect(Object.keys(useTownUi.getState().carts)).toEqual([BRENNA]);
    expect(useTownUi.getState().settleDraft).toEqual(['character-0005']);
    const other = { ...gameOf(snapshot), session_id: 'ses_other', revision: 99 };
    act(() => store.getState().receiveGame(other));
    expect(useTownUi.getState()).toMatchObject({ settleDraft: [], carts: {}, sessionId: 'ses_other' });
  });

  it('says that loyalty falls only when someone has come back from an adventure', () => {
    const snapshot = town();
    addRetainer(snapshot, 'Brenna', { owed: 1000 });
    Object.assign(gameOf(snapshot).view, { town_settle_rejections: [], town_settle_funds_cp: 100 });
    setup(snapshot);
    const settle = panel('Settle up');
    expect(settle).not.toHaveTextContent('less loyal');
    expect(settle).toHaveTextContent(
      "If one leaves while still owed, their employer's reputation gets worse.",
    );
  });

  it('tells a bonus from the pay on the receipt, and what went unpaid from what is still owed', async () => {
    const snapshot = owing();
    const { api, user } = setup(snapshot);
    const paid = (id: string, fields: Record<string, unknown>) => ({
      event_type: 'retainer_paid',
      code: 'town.retainers.paid',
      character_id: id,
      employer_id: BRENNA,
      paid_cp: 0,
      bonus_cp: 0,
      payers: [BRENNA],
      payments_cp: [100],
      ...fields,
    });
    const events = [
      paid('character-0005', { paid_cp: 100, bonus_cp: 5000, owed_cp: 300 }),
      paid('character-0006', { payers: [], payments_cp: [], owed_cp: 1000 }),
      { event_type: 'member_removed', character_id: 'character-0006', name: 'Wat Reedy', reason: 'quit' },
    ] as unknown as CommandResult['events'];
    api.sendCommand.mockResolvedValue(accepted(gameOf(snapshot), events));
    await user.click(screen.getByRole('button', { name: 'Pay 10 gp' }));
    await screen.findByRole('heading', { name: 'Settled up' });
    const [quit, stays] = within(panel('Settled up')).getAllByRole('listitem');
    expect(quit).toHaveTextContent('Unpaid 10 gp');
    expect(quit).not.toHaveTextContent('Owed');
    expect(stays).toHaveTextContent('Owed 3 gp');
    expect(stays).toHaveTextContent("Includes a bonus of 50 gp. From Brenna's purse.");
  });

  it('goes to sell treasure and comes back with the bonuses kept', async () => {
    const snapshot = owing();
    giveValuables(snapshot, 'Brenna', [{ id: 'gem-1', kind: 'gem', name: 'Ruby', value: 50 }]);
    const { user } = setup(snapshot);
    await user.click(screen.getByRole('checkbox', { name: BONUS }));
    await user.click(screen.getByRole('button', { name: 'Sell treasure first' }));
    expect(screen.getByRole('heading', { name: 'Widow Marl, moneychanger' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Back to retainers' }));
    expect(screen.getByRole('heading', { name: 'Settle up' })).toHaveFocus();
    expect(screen.getByRole('checkbox', { name: BONUS })).toBeChecked();
  });

  it('shows someone who may not settle what is owed, and who can', () => {
    const snapshot = owing();
    snapshot.table.settings.caller_user_id = null;
    setup(snapshot);
    const settle = panel('Settle up');
    expect(within(settle).queryByRole('checkbox')).not.toBeInTheDocument();
    expect(within(settle).queryByText('Bonuses')).not.toBeInTheDocument();
    expect(within(settle).queryByRole('button')).not.toBeInTheDocument();
    expect(settle).toHaveTextContent('The party has no caller, so only a referee can settle up');
  });
});

describe('the employers', () => {
  it('lists each character with their people, and lets you dismiss your own', async () => {
    const snapshot = town();
    addRetainer(snapshot, 'Brenna', { id: 'character-0005', owed: 300 });
    addRetainer(snapshot, 'Osric', {
      id: 'character-0006',
      name: 'Wat Reedy',
      classId: 'normal_human',
      className: 'Normal Human',
      level: 0,
      wage: 50,
    });
    const osric = gameOf(snapshot).view.party.find((member) => member.name === 'Osric');
    if (osric === undefined) throw new Error('No Osric.');
    osric.reputation = -1;
    const { user } = setup(snapshot);
    const employers = panel('Employers');
    expect(employers).toHaveTextContent('Fighter 1, 1 gp a day, half share');
    expect(employers).toHaveTextContent('Normal human, 5 sp a day, half share');
    expect(within(employers).getByText('Owed 3 gp')).toBeInTheDocument();
    expect(within(employers).getByRole('button', { name: 'Bad reputation: show why' })).toBeInTheDocument();
    expect(within(employers).getAllByText('1 retainer, 4 at most')).toHaveLength(2);
    expect(within(employers).queryByRole('button', { name: 'Dismiss Wat Reedy' })).not.toBeInTheDocument();
    await user.click(within(employers).getByRole('button', { name: 'Dismiss Ysolde Fenn' }));
    expect(screen.getByRole('alertdialog', { name: 'Dismiss Ysolde Fenn?' })).toBeInTheDocument();
    await user.keyboard('o');
    expect(screen.getByRole('alertdialog', { name: 'Dismiss Ysolde Fenn?' })).toBeInTheDocument();
    expect(useTownUi.getState().section).toBe('retainers');
  });

  it('keeps a dead character while someone living works for them, with the way to play that person', async () => {
    const snapshot = town();
    addRetainer(snapshot, 'Brenna', { id: 'character-0005' });
    const game = gameOf(snapshot);
    for (const member of game.view.party)
      if (['Brenna', 'Wren'].includes(member.name)) member.conditions = ['dead'];
    game.view.promote_rejections = { 'character-0005': [] };
    game.commands.push({
      command_type: 'promote_retainer',
      kind: 'play',
      class: 'member',
      member_field: 'member_id',
    } as (typeof game.commands)[number]);
    const { api, user } = setup(snapshot);
    const employers = panel('Employers');
    expect(employers).toHaveTextContent('Brenna, dead');
    expect(employers).not.toHaveTextContent('Wren');
    await user.click(within(employers).getByRole('button', { name: 'Play as Ysolde Fenn' }));
    const dialog = screen.getByRole('dialog', { name: 'Play as Ysolde Fenn?' });
    // The player goes on as Ysolde, so their sheet opens over the town page.
    api.sendCommand.mockResolvedValue(
      accepted(game, [], {
        promote_rejections: {},
        party: game.view.party.map((member) =>
          member.id === 'character-0005'
            ? { ...member, kind: 'player_character', controller_id: null, retainer: null }
            : member,
        ),
      }),
    );
    await user.click(within(dialog).getByRole('button', { name: 'Play as Ysolde Fenn' }));
    const sheet = await screen.findByRole('dialog', { name: 'Ysolde Fenn' });
    await waitFor(() => expect(within(sheet).getByText('Ysolde Fenn', { selector: 'p' })).toHaveFocus());
  });

  it('offers nobody dead to play, and marks someone who deserts', () => {
    const snapshot = town();
    addRetainer(snapshot, 'Brenna', { id: 'character-0005', conditions: ['dead'] });
    addRetainer(snapshot, 'Brenna', { id: 'character-0006', name: 'Wat Reedy', deserting: true });
    const game = gameOf(snapshot);
    for (const member of game.view.party) if (member.name === 'Brenna') member.conditions = ['dead'];
    game.view.promote_rejections = { 'character-0005': [] };
    game.commands.push({
      command_type: 'promote_retainer',
      kind: 'play',
      class: 'member',
      member_field: 'member_id',
    } as (typeof game.commands)[number]);
    setup(snapshot);
    const employers = panel('Employers');
    expect(employers).toHaveTextContent('Ysolde Fenn, dead');
    expect(within(employers).queryByRole('button', { name: /Play as/ })).not.toBeInTheDocument();
    expect(within(employers).getAllByText('Deserting')).toHaveLength(1);
  });
});
