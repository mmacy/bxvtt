import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Snapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { ActionBar } from '@/ui';
import { HILD, MIREL, MIREL_HP, withCompany } from '../company.fixtures';
import { BattleTab } from './BattleTab';
import { installCanvas } from './board/testSupport';
import { ConfirmHost } from './ConfirmHost';
import { resetPickState } from './pick';
import { resetTacticalUi, useTacticalUi } from './state';
import { TacticalActions } from './TacticalActions';
import { tacticalTokens } from './tokens';

function screenOf(snapshot: Snapshot, selected: string | null, preferences: { refereeLens?: boolean } = {}) {
  if (selected !== null) useTacticalUi.getState().setSelected(selected);
  const api = createFakeApi();
  return Object.assign(
    renderWithTable(
      <>
        <BattleTab />
        <ConfirmHost />
        <ActionBar aria-label="Party actions">
          <TacticalActions />
        </ActionBar>
      </>,
      { snapshot, api, preferences },
    ),
    { api },
  );
}

const rowsOf = (list: string) => within(screen.getByRole('list', { name: list })).getAllByRole('listitem');

function declareRow(name: string): HTMLElement {
  const found = rowsOf('Declare round 1').find((row) => row.getAttribute('aria-label') === name);
  if (!found) throw new Error(`No card for ${name}.`);
  return found;
}

/** The labels of what someone's card offers to declare, which leaves out the line that selects them. */
function choicesOf(name: string): (string | null)[] {
  return within(declareRow(name))
    .queryAllByRole('button')
    .filter((button) => button.closest('[data-member-line]') === null)
    .map((button) => button.textContent);
}

/** Adds copies of Osric to the party and the field until `count` people are there. */
function crowd(snapshot: Snapshot, count: number): Snapshot {
  const view = snapshot.game?.view;
  const field = view?.encounter?.tactical?.combatants;
  const osric = view?.party.find((member) => member.name === 'Osric');
  const seat = snapshot.game?.seats.find((entry) => entry.member_id === osric?.id);
  const place = field?.find((entry) => entry.id === osric?.id);
  if (!view || !field || !osric || !seat || !place) throw new Error('The fixture has no Osric on the field.');
  for (let n = field.filter((entry) => entry.side === 'party').length; n < count; n += 1) {
    const id = `character-01${String(n).padStart(2, '0')}`;
    view.party.push({ ...osric, id, name: `Osric ${n}` });
    view.marching_order = [...view.marching_order, id];
    snapshot.game?.seats.push({ ...seat, member_id: id });
    field.push({ ...place, id });
  }
  return snapshot;
}

let restore: () => void;
beforeEach(() => {
  restore = installCanvas();
  resetTacticalUi();
  resetPickState();
});
afterEach(() => restore());

describe("a companion's turn on the grid", () => {
  it('shows a player who the companion is, and none of their hit points or choices', () => {
    screenOf(withCompany('tactical-round', 'player'), MIREL);
    expect(screen.getByRole('heading', { name: 'Mirel' })).toBeInTheDocument();
    expect(screen.getByText(/Fighter, companion/)).toBeInTheDocument();
    expect(screen.queryByText(new RegExp(`${MIREL_HP.current}|${MIREL_HP.max}`))).not.toBeInTheDocument();
    expect(screen.queryByRole('meter', { name: /Mirel/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Hide in shadows' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^End Mirel/ })).not.toBeInTheDocument();
  });

  it('gives a referee with the lens on the whole turn', () => {
    screenOf(withCompany('tactical-round', 'referee'), MIREL);
    expect(screen.getByText(/Thief, companion/)).toBeInTheDocument();
    expect(screen.getAllByText(String(MIREL_HP.current))).not.toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Hide in shadows' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^End Mirel's turn/ })).toBeInTheDocument();
  });

  it("gives a referee with the lens off the players' card, and says what the lens is for", () => {
    screenOf(withCompany('tactical-round', 'referee'), MIREL, { refereeLens: false });
    expect(screen.getByText(/Fighter, companion/)).toBeInTheDocument();
    expect(screen.getByText('Turn on the referee lens to declare for Mirel.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Hide in shadows' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^End Mirel/ })).not.toBeInTheDocument();
  });
});

describe('a referee with the lens off, beside a companion on the grid', () => {
  function waitingFor(role: 'player' | 'referee', acting: string[]) {
    const snapshot = withCompany('tactical-round', role);
    const grid = snapshot.game?.view.encounter?.tactical;
    if (!grid) throw new Error('The fixture has no battle on the grid.');
    grid.acting = acting;
    screenOf(snapshot, MIREL, { refereeLens: false });
  }

  it('reads that the round waits for them', () => {
    waitingFor('referee', [MIREL]);
    expect(screen.getAllByText('Waiting for you (Mirel).')).not.toHaveLength(0);
  });

  it('is named to the players', () => {
    waitingFor('player', [MIREL]);
    expect(screen.getAllByText('Waiting for the referee (Mirel).')).not.toHaveLength(0);
  });

  it('gets no hint to declare once the companion has acted', () => {
    waitingFor('referee', ['character-0003']);
    expect(screen.getByRole('heading', { name: 'Mirel' })).toBeInTheDocument();
    expect(screen.queryByText('Turn on the referee lens to declare for Mirel.')).not.toBeInTheDocument();
  });
});

describe("a deserter's turn on the grid", () => {
  it('leaves out every choice but the moves', () => {
    screenOf(withCompany('tactical-round', 'player', { deserting: true }), HILD);
    expect(screen.getAllByText('Deserting')).not.toHaveLength(0);
    expect(
      screen.getByText("Hild won't do anything but flee. Move them toward an exit."),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Hide in shadows' })).not.toBeInTheDocument();
  });

  it("says when they want to flee and can't move", () => {
    const snapshot = withCompany('tactical-round', 'player', { deserting: true });
    const preview = snapshot.tactical?.turns[HILD];
    if (!preview) throw new Error('The fixture has no turn for Hild.');
    preview.moves = [];
    preview.exits = [];
    preview.move_rejection = { code: 'tactical.move.cannot_move', params: {} } as never;
    screenOf(snapshot, HILD);
    expect(screen.getByText("Hild wants to flee but can't move.")).toBeInTheDocument();
  });
});

describe('a deserter in melee who declared no retreat', () => {
  it("gives the game's reason, and doesn't say that they can't move", () => {
    const snapshot = withCompany('tactical-round', 'player', { deserting: true });
    const preview = snapshot.tactical?.turns[HILD];
    if (!preview) throw new Error('The fixture has no turn for Hild.');
    preview.moves = [];
    preview.exits = [];
    preview.move_rejection = {
      code: 'tactical.move.in_melee',
      params: { character: HILD, enemy: 'monster-0001' },
    } as never;
    screenOf(snapshot, HILD);
    expect(
      screen.getByText(/^Hild is in melee with .* and didn't declare a fighting withdrawal or a retreat\.$/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/can't move/)).not.toBeInTheDocument();
  });
});

describe('declaring on the grid', () => {
  it('tells a player whether the referee has declared for the companion, and gives them no choice', () => {
    const snapshot = withCompany('tactical-declare', 'player');
    const { unmount } = screenOf(snapshot, null);
    expect(declareRow('Mirel')).toHaveTextContent(/^Mirel$/);
    expect(choicesOf('Mirel')).toEqual([]);
    unmount();
    snapshot.tactical?.declared.push(MIREL);
    screenOf(snapshot, null);
    expect(within(declareRow('Mirel')).getByText('Declared')).toBeInTheDocument();
  });

  it('drops the badge when the game refuses what the referee declared, and gives a player no reason', () => {
    const snapshot = withCompany('tactical-declare', 'player');
    snapshot.tactical?.declared.push(MIREL);
    snapshot.tactical?.refusals.push({
      member_id: MIREL,
      code: 'party.control.referee_controls',
      params: { character: MIREL },
    });
    screenOf(snapshot, null);
    expect(declareRow('Mirel')).toHaveTextContent(/^Mirel$/);
  });

  it('gives a referee with the lens on the choices of the companion', () => {
    screenOf(withCompany('tactical-declare', 'referee'), null);
    expect(
      within(declareRow('Mirel')).getByRole('button', { name: 'Guard against a gaze' }),
    ).toBeInTheDocument();
  });

  it('gives a deserter in melee the retreat alone', async () => {
    const snapshot = withCompany('tactical-declare', 'player', { deserting: true });
    const option = snapshot.tactical?.options?.members.find((entry) => entry.character_id === HILD);
    if (!option) throw new Error('The fixture has no options for Hild.');
    option.moves = ['fighting_withdrawal', 'retreat'];
    const { api, user, store } = screenOf(snapshot, null);
    expect(choicesOf('Hild')).toEqual(['Retreat']);
    await user.click(within(declareRow('Hild')).getByRole('button', { name: 'Retreat' }));
    await waitFor(() =>
      expect(api.declareTactical).toHaveBeenCalledWith(
        store.getState().tableId,
        HILD,
        expect.objectContaining({ move: 'retreat' }),
      ),
    );
  });

  it('keeps a deserter who is out of melee in the list, with no choice', () => {
    screenOf(crowd(withCompany('tactical-declare', 'player', { deserting: true }), 8), null);
    expect(within(declareRow('Hild')).getByText('Deserting')).toBeInTheDocument();
    expect(within(declareRow('Hild')).queryByText('Nothing to declare')).not.toBeInTheDocument();
    expect(choicesOf('Hild')).toEqual([]);
  });

  it('lists everyone once, with their hit points and their sheet, and whoever is off the field last', () => {
    const snapshot = withCompany('tactical-declare', 'player');
    const tactical = snapshot.game?.view.encounter?.tactical;
    if (!tactical) throw new Error('The fixture has no battle on the grid.');
    tactical.combatants = tactical.combatants.filter((entry) => entry.id !== HILD);
    tactical.left = [HILD];
    screenOf(snapshot, null);
    expect(screen.queryByRole('region', { name: 'Party' })).not.toBeInTheDocument();
    const names = rowsOf('Declare round 1').map((entry) => entry.getAttribute('aria-label'));
    expect([...names].sort()).toEqual(['Brenna', 'Hild', 'Mirel', 'Osric', 'Tamsin', 'Wren']);
    expect(names.at(-1)).toBe('Hild');
    expect(within(declareRow('Hild')).getByText('Left the battle')).toBeInTheDocument();
    const wren = within(declareRow('Wren'));
    expect(wren.getByRole('meter', { name: "Wren's hit points" })).toBeInTheDocument();
    expect(wren.getByRole('button', { name: "Open Wren's character sheet" })).toBeInTheDocument();
    expect(within(declareRow('Mirel')).queryByRole('meter')).not.toBeInTheDocument();
  });

  it("puts the viewer's own people first, and in a large party gives everyone else one line", async () => {
    const { user } = screenOf(crowd(withCompany('tactical-declare', 'player'), 8), null);
    const names = rowsOf('Declare round 1').map((row) => row.getAttribute('aria-label'));
    expect(names.slice(0, 3)).toEqual(['Brenna', 'Wren', 'Hild']);
    expect(choicesOf('Osric')).toEqual([]);
    // A guard is all that Hild can declare, so the line opens into the card.
    await user.click(within(declareRow('Hild')).getByRole('button', { name: 'Declare for Hild' }));
    expect(within(declareRow('Hild')).getByRole('button', { name: 'Guard against a gaze' })).toHaveFocus();
  });
});

describe('the party on the grid', () => {
  it('lists the companion, and shows no hit points of theirs to a player', () => {
    screenOf(withCompany('tactical-round', 'player'), null);
    expect(screen.getByRole('button', { name: /^Mirel/ })).toBeInTheDocument();
    expect(screen.getByRole('meter', { name: "Hild's hit points" })).toBeInTheDocument();
    expect(screen.queryByRole('meter', { name: "Mirel's hit points" })).not.toBeInTheDocument();
  });

  it.each([
    ['player', null],
    ['referee', MIREL_HP],
  ] as const)('draws the companion for a %s from what that person may know', (role, share) => {
    const view = withCompany('tactical-round', role).game;
    const encounter = view?.view.encounter;
    if (!view || !encounter?.tactical) throw new Error('The fixture has no battle on the grid.');
    const tokens = tacticalTokens({
      view: encounter.tactical,
      party: view.view.party,
      companions: view.view.companions,
      groups: encounter.groups,
      referee: view.referee ?? null,
    });
    const mirel = tokens.find((token) => token.id === MIREL);
    expect(mirel?.name).toBe('Mirel');
    expect(mirel?.hp ?? null).toEqual(share);
  });
});
