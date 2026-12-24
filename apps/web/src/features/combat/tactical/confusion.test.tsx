import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FixtureRole, Snapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { ActionBar } from '@/ui';
import { HILD, MIREL, withCompany } from '../company.fixtures';
import { BattleSheet } from './BattleSheet';
import { BattleTab } from './BattleTab';
import { installCanvas } from './board/testSupport';
import { ConfirmHost } from './ConfirmHost';
import { resetFrame, useFrame } from './frame';
import { resetPickState } from './pick';
import { resetTacticalUi, useTacticalUi } from './state';
import { TacticalActions } from './TacticalActions';
import { TacticalShortcuts } from './TacticalShortcuts';

const [BRENNA, WREN, OSRIC] = ['character-0001', 'character-0002', 'character-0003'];
const MIGHT_NOT = /^What you declare for .+ might not happen\.$/;

type Stage = 'tactical-declare' | 'tactical-round';

/**
 * The fixture's battle with some of the party confused. During a round, `plays` lists those whose turns the game plays,
 * and they aren't in `acting`.
 */
function muddled(
  stage: Stage,
  role: FixtureRole,
  confused: readonly string[],
  { plays = [], deserting = false }: { plays?: string[]; deserting?: boolean } = {},
): Snapshot {
  const snapshot = withCompany(stage, role, { deserting });
  const view = snapshot.game?.view;
  const grid = view?.encounter?.tactical;
  if (!view || !grid || !snapshot.tactical) throw new Error('The fixture has no battle on the grid.');
  for (const person of [...view.party, ...view.companions])
    if (confused.includes(person.id)) person.conditions = [...person.conditions, 'confused'];
  grid.session_played = plays;
  grid.acting = grid.acting.filter((id) => !plays.includes(id));
  return snapshot;
}

/** Gives a member a choice of movement in melee, which is more than the guard against a gaze. */
function inMelee(snapshot: Snapshot, id: string): Snapshot {
  const option = snapshot.tactical?.options?.members.find((entry) => entry.character_id === id);
  if (!option) throw new Error(`The fixture has no options for ${id}.`);
  option.moves = ['fighting_withdrawal', 'retreat'];
  return snapshot;
}

function screenOf(snapshot: Snapshot, selected: string | null, preferences: { refereeLens?: boolean } = {}) {
  if (selected !== null) useTacticalUi.getState().setSelected(selected);
  const api = createFakeApi();
  return Object.assign(
    renderWithTable(
      <>
        <BattleTab />
        <ConfirmHost />
        <TacticalShortcuts />
        <ActionBar aria-label="Party actions">
          <TacticalActions />
        </ActionBar>
      </>,
      { snapshot, api, preferences },
    ),
    { api },
  );
}

function declareRow(name: string): HTMLElement {
  return screen.getByRole('listitem', { name });
}

/** The words on someone's row between their name and their hit points. */
const rowText = (name: string) => declareRow(name).textContent;

let restore: () => void;
beforeEach(() => {
  restore = installCanvas();
  resetTacticalUi();
  resetPickState();
  resetFrame();
});
afterEach(() => restore());

describe('declaring for a confused member', () => {
  it('gives them one line that asks for nothing, and opens the card from it', async () => {
    const { user } = screenOf(inMelee(muddled('tactical-declare', 'player', [WREN]), WREN), null);
    expect(rowText('Wren')).toBe('WrenConfused');
    await user.click(within(declareRow('Wren')).getByRole('button', { name: 'Declare for Wren' }));
    const card = within(declareRow('Wren'));
    expect(card.getByText('What you declare for Wren might not happen.')).toBeInTheDocument();
    expect(card.getByRole('combobox', { name: 'Movement in melee, Wren' })).toBeInTheDocument();
    expect(card.queryByRole('button', { name: /Nothing this round/ })).not.toBeInTheDocument();
    expect(declareRow('Wren')).toContainElement(document.activeElement as HTMLElement);
  });

  it('closes the card again, and keeps the focus on the button that opens it', async () => {
    const { user } = screenOf(inMelee(muddled('tactical-declare', 'player', [WREN]), WREN), null);
    await user.click(within(declareRow('Wren')).getByRole('button', { name: 'Declare for Wren' }));
    const close = within(declareRow('Wren')).getByRole('button', { name: "Close Wren's choices" });
    expect(close).toHaveAttribute('aria-expanded', 'true');
    await user.click(close);
    expect(rowText('Wren')).toBe('WrenConfused');
    expect(within(declareRow('Wren')).getByRole('button', { name: 'Declare for Wren' })).toHaveFocus();
  });

  it("can't close a card that shows a declaration", () => {
    const snapshot = inMelee(muddled('tactical-declare', 'player', [WREN]), WREN);
    if (snapshot.tactical)
      snapshot.tactical.declarations[WREN] = { character_id: WREN, move: 'retreat' } as never;
    screenOf(snapshot, null);
    expect(screen.queryByRole('button', { name: "Close Wren's choices" })).not.toBeInTheDocument();
  });

  it('keeps the room of the button on the lines without one, when another line has it', () => {
    const spaces = (name: string) => declareRow(name).querySelectorAll('[data-chevron-space]').length;
    const { unmount } = screenOf(inMelee(muddled('tactical-declare', 'player', [WREN, OSRIC]), WREN), null);
    expect([spaces('Wren'), spaces('Osric')]).toEqual([0, 1]);
    unmount();
    screenOf(muddled('tactical-declare', 'player', [OSRIC]), null);
    expect(spaces('Osric')).toBe(0);
  });

  it('leaves out the hint when a guard against a gaze is the only choice', async () => {
    const { user } = screenOf(muddled('tactical-declare', 'player', [HILD]), null);
    await user.click(within(declareRow('Hild')).getByRole('button', { name: 'Declare for Hild' }));
    expect(within(declareRow('Hild')).getByRole('button', { name: 'Guard against a gaze' })).toHaveFocus();
    expect(screen.queryByText(MIGHT_NOT)).not.toBeInTheDocument();
  });

  it('keeps the card open while something is declared, and after the declaration is cleared', async () => {
    const snapshot = inMelee(muddled('tactical-declare', 'player', [WREN]), WREN);
    if (snapshot.tactical)
      snapshot.tactical.declarations[WREN] = { character_id: WREN, move: 'retreat' } as never;
    const { user, api } = screenOf(snapshot, null);
    const clear = within(declareRow('Wren')).getByRole('button', { name: "Clear Wren's action" });
    await user.click(clear);
    await waitFor(() => expect(api.clearTacticalDeclaration).toHaveBeenCalled());
    expect(
      within(declareRow('Wren')).getByRole('combobox', { name: 'Movement in melee, Wren' }),
    ).toBeInTheDocument();
  });

  it("shows another player's confused member with no question, and with what they declared", () => {
    const snapshot = inMelee(muddled('tactical-declare', 'player', [OSRIC]), OSRIC);
    const { unmount } = screenOf(snapshot, null);
    expect(rowText('Osric')).toBe('OsricConfused');
    expect(within(declareRow('Osric')).queryByRole('button', { name: /^Declare for/ })).toBeNull();
    unmount();
    if (snapshot.tactical)
      snapshot.tactical.declarations[OSRIC] = { character_id: OSRIC, move: 'retreat' } as never;
    screenOf(snapshot, null);
    expect(rowText('Osric')).toBe('OsricConfusedDeclared: Retreat');
  });

  it('keeps Deserting and Retreat for a deserter in melee', () => {
    const snapshot = inMelee(muddled('tactical-declare', 'player', [HILD], { deserting: true }), HILD);
    screenOf(snapshot, null);
    const row = within(declareRow('Hild'));
    expect(row.getByText('Deserting')).toBeInTheDocument();
    expect(row.getByText('Confused')).toBeInTheDocument();
    expect(row.getByRole('button', { name: 'Retreat' })).toBeInTheDocument();
  });

  it("tells a player no more about the referee's companion than that they're confused and declared for", () => {
    const snapshot = muddled('tactical-declare', 'player', [MIREL]);
    snapshot.tactical?.declared.push(MIREL);
    screenOf(snapshot, null);
    expect(rowText('Mirel')).toBe('MirelConfusedDeclared');
  });

  it('does nothing on N', async () => {
    const { user, api } = screenOf(inMelee(muddled('tactical-declare', 'player', [WREN]), WREN), WREN);
    await user.keyboard('n');
    expect(api.declareTactical).not.toHaveBeenCalled();
  });

  it.each([
    ['names them in', [], 1],
    ['leaves them out of', [WREN], 0],
  ] as const)(
    '%s the question before the round starts, by whether they are confused',
    async (_, confused, dialogs) => {
      const snapshot = muddled('tactical-declare', 'referee', confused);
      for (const option of snapshot.tactical?.options?.members ?? []) option.moves = [];
      for (const option of snapshot.tactical?.options?.members ?? [])
        Object.assign(option, { spells: [], scrolls: [], slow_weapons: [] });
      if (snapshot.tactical) {
        snapshot.tactical.declarations = {};
        snapshot.tactical.refusals = [];
      }
      const { user } = screenOf(inMelee(snapshot, WREN), null);
      await user.click(screen.getByRole('button', { name: /^Start round/ }));
      expect(screen.queryAllByRole('alertdialog')).toHaveLength(dialogs);
    },
  );
});

describe('a round in which the game plays the turn of a confused member', () => {
  it('says so in the list and under the card of the person who orders them', () => {
    screenOf(muddled('tactical-round', 'player', [WREN], { plays: [WREN] }), WREN);
    expect(screen.getByRole('button', { name: 'Wren, takes no orders' })).toBeInTheDocument();
    expect(screen.getByText('Wren takes no orders this round.')).toBeInTheDocument();
  });

  it('gives no hint to anyone else', () => {
    screenOf(muddled('tactical-round', 'player', [OSRIC], { plays: [OSRIC] }), OSRIC);
    expect(screen.getByRole('button', { name: 'Osric, takes no orders' })).toBeInTheDocument();
    expect(screen.queryByText(/takes no orders this round/)).not.toBeInTheDocument();
  });

  it('gives no hint for a deserter, who takes no orders', () => {
    screenOf(muddled('tactical-round', 'player', [HILD], { plays: [HILD], deserting: true }), HILD);
    expect(screen.getByRole('button', { name: 'Hild, takes no orders' })).toBeInTheDocument();
    expect(screen.queryByText(/takes no orders this round/)).not.toBeInTheDocument();
  });

  it('gives a referee the hint for a companion with the lens on alone', () => {
    const snapshot = () => muddled('tactical-round', 'referee', [MIREL], { plays: [MIREL] });
    const { unmount } = screenOf(snapshot(), MIREL);
    expect(screen.getByText('Mirel takes no orders this round.')).toBeInTheDocument();
    unmount();
    screenOf(snapshot(), MIREL, { refereeLens: false });
    expect(screen.queryByText(/takes no orders this round|Turn on the referee lens/)).not.toBeInTheDocument();
  });

  it('reads that they take no orders in place of Deserting', () => {
    screenOf(muddled('tactical-round', 'player', [HILD], { plays: [HILD], deserting: true }), OSRIC);
    expect(screen.getByRole('button', { name: 'Hild, takes no orders' })).toBeInTheDocument();
    expect(screen.queryByText('Deserting')).not.toBeInTheDocument();
  });

  it('reads Done after the turn, and Dead after a death', () => {
    const snapshot = muddled('tactical-round', 'player', [WREN, HILD], { plays: [WREN, HILD] });
    const view = snapshot.game?.view;
    const wren = view?.encounter?.tactical?.combatants.find((entry) => entry.id === WREN);
    const hild = view?.party.find((member) => member.id === HILD);
    if (!wren || !hild) throw new Error('The fixture has no Wren or Hild.');
    wren.turn_over = true;
    hild.conditions = ['confused', 'dead'];
    screenOf(snapshot, OSRIC);
    expect(screen.getByRole('button', { name: 'Wren, done' })).toBeInTheDocument();
    const party = within(screen.getByRole('region', { name: 'Party' }));
    expect(party.getByText('Dead')).toBeInTheDocument();
    expect(party.queryByText('Takes no orders')).not.toBeInTheDocument();
  });

  it('treats a confused member who may still act like anyone else', () => {
    screenOf(muddled('tactical-round', 'player', [WREN]), WREN);
    expect(screen.queryByRole('button', { name: 'Wren, takes no orders' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: "End Wren's turn" })).toBeInTheDocument();
    expect(screen.queryByText(/takes no orders this round/)).not.toBeInTheDocument();
  });

  it('holds the choices back while the turn plays', () => {
    useFrame.getState().startConfusedTurn({ id: WREN, at: 0, acts: true });
    screenOf(muddled('tactical-round', 'player', [WREN], { plays: [WREN] }), BRENNA);
    expect(screen.getByRole('heading', { name: 'Wren acts in confusion' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^End / })).not.toBeInTheDocument();
  });
});

describe('the battle sheet of a confused member', () => {
  const realMatchMedia = window.matchMedia;
  beforeEach(() => {
    window.matchMedia = (query: string): MediaQueryList =>
      ({
        matches: query.includes('max-width'),
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList;
  });
  afterEach(() => {
    window.matchMedia = realMatchMedia;
  });

  /** The fixture in which nobody but `id` has something to declare. */
  function onlyChoice(id: string, confused: string[]): Snapshot {
    const snapshot = muddled('tactical-declare', 'player', confused);
    for (const option of snapshot.tactical?.options?.members ?? [])
      Object.assign(option, { spells: [], scrolls: [], slow_weapons: [], moves: [] });
    return inMelee(snapshot, id);
  }

  it('opens to declare for another member, and stays at rest for a confused one', () => {
    const { unmount } = renderWithTable(<BattleSheet />, { snapshot: onlyChoice(WREN, []) });
    expect(useFrame.getState().sheetExpanded).toBe(true);
    unmount();
    resetFrame();
    renderWithTable(<BattleSheet />, { snapshot: onlyChoice(WREN, [WREN]) });
    expect(useFrame.getState().sheetExpanded).toBe(false);
  });

  it('shows that they take no orders, and the hint, at rest', () => {
    useTacticalUi.getState().setSelected(WREN);
    renderWithTable(<BattleSheet />, {
      snapshot: muddled('tactical-round', 'player', [WREN], { plays: [WREN] }),
    });
    const sheet = within(screen.getByRole('region', { name: 'Battle' }));
    expect(sheet.getByText('Takes no orders')).toBeInTheDocument();
    expect(sheet.getByText('Wren takes no orders this round.')).toBeInTheDocument();
  });
});
