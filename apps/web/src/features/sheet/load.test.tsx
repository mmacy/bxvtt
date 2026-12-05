/** What the sheet and the party panel show of a member's load, from `MemberView.encumbrance`. */
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useTableUi } from '@/app';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { allowExchange, giveLoad, givePurse } from '../town/testKit';
import { CharacterSheet } from './CharacterSheet';
import { PartyPanel } from './PartyPanel';

const BANDS = [
  { up_to_coins: 400, movement_rate_feet: 120 },
  { up_to_coins: 600, movement_rate_feet: 90 },
  { up_to_coins: 800, movement_rate_feet: 60 },
  { up_to_coins: 1600, movement_rate_feet: 30 },
];

async function openSheet(snapshot: Snapshot, name = 'Brenna', tab: 'sheet' | 'inventory' = 'inventory') {
  const member = snapshot.game?.view.party.find((candidate) => candidate.name === name);
  const rendered = renderWithTable(
    <CharacterSheet memberId={member?.id ?? null} onClose={() => {}} tab={tab} />,
    {
      snapshot,
    },
  );
  await screen.findAllByRole('heading', { name });
  return rendered;
}

describe('the Encumbrance section of the inventory', () => {
  it('shows the treasure against the limit under basic encumbrance, with a bar that names the load', async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    giveLoad(snapshot, 'Brenna', { mode: 'basic', carried: 49 });
    await openSheet(snapshot);
    const load = screen.getByRole('region', { name: 'Encumbrance' });
    expect(within(load).getByText('Treasure: 49 of 1,600 coins')).toBeInTheDocument();
    const bar = within(load).getByRole('progressbar', { name: 'Encumbrance' });
    expect(bar).toHaveAttribute('aria-valuenow', '49');
    expect(bar).toHaveAttribute('aria-valuemax', '1600');
    expect(within(load).queryByText('Overloaded')).not.toBeInTheDocument();
    expect(within(load).queryByText('Movement by load')).not.toBeInTheDocument();
  });

  it('puts the section above worn and wielded', async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    giveLoad(snapshot, 'Brenna', { mode: 'basic', carried: 49 });
    await openSheet(snapshot);
    const titles = screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent);
    expect(titles.indexOf('Encumbrance')).toBeGreaterThanOrEqual(0);
    expect(titles.indexOf('Encumbrance')).toBeLessThan(titles.indexOf('Equipped'));
  });

  it('marks an overloaded member and caps the bar at the limit', async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    giveLoad(snapshot, 'Brenna', { carried: 2809, rate: 0 });
    await openSheet(snapshot);
    const load = screen.getByRole('region', { name: 'Encumbrance' });
    expect(within(load).getByText('Overloaded')).toBeInTheDocument();
    expect(within(load).getByText('Treasure: 2,809 of 1,600 coins')).toBeInTheDocument();
    expect(within(load).getByRole('progressbar', { name: 'Encumbrance' })).toHaveAttribute(
      'aria-valuenow',
      '1600',
    );
  });

  it('shows the referee’s judgment under basic encumbrance only', async () => {
    const basic = fixtureSnapshot('town', 'player');
    giveLoad(basic, 'Brenna', { mode: 'basic', carried: 49, carryingTreasure: true });
    const { unmount } = await openSheet(basic);
    expect(screen.getByText('Carrying treasure')).toBeInTheDocument();
    unmount();
    const detailed = fixtureSnapshot('town', 'player');
    giveLoad(detailed, 'Brenna', { mode: 'detailed', carried: 49, carryingTreasure: true, bands: BANDS });
    await openSheet(detailed);
    expect(screen.queryByText('Carrying treasure')).not.toBeInTheDocument();
  });

  it('lists the bands under detailed encumbrance and marks the first whose limit holds the load', async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    giveLoad(snapshot, 'Brenna', { mode: 'detailed', carried: 659, bands: BANDS });
    const { user } = await openSheet(snapshot);
    const load = within(screen.getByRole('region', { name: 'Encumbrance' }));
    expect(load.getByText('Gear and treasure: 659 of 1,600 coins')).toBeInTheDocument();
    await user.click(load.getByRole('button', { name: 'Movement by load' }));
    const rows = load.getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual([
      'Up to 400 coins120′',
      'Up to 600 coins90′',
      'Up to 800 coins60′Current',
      'Up to 1,600 coins30′',
    ]);
    expect(rows.filter((row) => row.getAttribute('aria-current') === 'true')).toEqual([rows[2]]);
  });

  it('marks no band when the load is above every band', async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    giveLoad(snapshot, 'Brenna', { mode: 'detailed', carried: 1700, bands: BANDS, rate: 0 });
    const { user } = await openSheet(snapshot);
    await user.click(screen.getByRole('button', { name: 'Movement by load' }));
    expect(screen.queryByText('Current')).not.toBeInTheDocument();
  });

  it('shows no section under no encumbrance, or for a stored view with no encumbrance', async () => {
    const none = fixtureSnapshot('town', 'player');
    giveLoad(none, 'Brenna', { mode: 'none', carried: 0, max: null });
    const { unmount } = await openSheet(none);
    expect(screen.queryByRole('region', { name: 'Encumbrance' })).not.toBeInTheDocument();
    unmount();
    await openSheet(fixtureSnapshot('town', 'player'));
    expect(screen.queryByRole('region', { name: 'Encumbrance' })).not.toBeInTheDocument();
    expect(screen.queryByText(/of 1,600 coins/)).not.toBeInTheDocument();
  });
});

describe('the Movement vital', () => {
  it('says Overloaded in place of the encounter rate for a living member with a rate of 0', async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    giveLoad(snapshot, 'Brenna', { carried: 2809, rate: 0 });
    await openSheet(snapshot, 'Brenna', 'sheet');
    const vital = screen.getByRole('group', { name: /^Movement 0′\./ });
    expect(within(vital).getByText('Overloaded')).toBeInTheDocument();
    expect(vital).toHaveAccessibleName('Movement 0′. Carries too much to move.');
    expect(within(vital).queryByText(/a round/)).not.toBeInTheDocument();
  });

  it('is unchanged for a member who can move', async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    await openSheet(snapshot, 'Brenna', 'sheet');
    const vital = screen.getByRole('group', { name: /^Movement 90′\./ });
    expect(within(vital).getByText(/′ a round$/)).toBeInTheDocument();
    expect(within(vital).queryByText('Overloaded')).not.toBeInTheDocument();
  });
});

describe('the Exchange button on the sheet', () => {
  it('sits in the Treasure section in town and opens the dialog', async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    allowExchange(snapshot);
    const { user } = await openSheet(snapshot);
    await user.click(screen.getByRole('button', { name: "Exchange Brenna's coins" }));
    expect(await screen.findByRole('dialog', { name: "Exchange Brenna's coins" })).toBeInTheDocument();
  });

  it('stays outside town and says why it is unavailable', async () => {
    const snapshot = fixtureSnapshot('exploring', 'player');
    await openSheet(snapshot);
    const button = screen.getByRole('button', { name: "Exchange Brenna's coins" });
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).toHaveAccessibleDescription('You can exchange coins only in town.');
  });

  it('is not offered for another player’s member', async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    allowExchange(snapshot);
    await openSheet(snapshot, 'Osric');
    expect(screen.queryByRole('button', { name: "Exchange Osric's coins" })).not.toBeInTheDocument();
  });

  it('is disabled with the reason for an empty purse in town', async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    allowExchange(snapshot);
    givePurse(snapshot, 'Brenna', {});
    await openSheet(snapshot);
    expect(screen.getByRole('button', { name: "Exchange Brenna's coins" })).toHaveAccessibleDescription(
      'Brenna has no coins.',
    );
  });

  it('is absent once the game has ended', async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    allowExchange(snapshot);
    if (snapshot.game) snapshot.game.mode = 'game_over';
    await openSheet(snapshot);
    expect(screen.queryByRole('button', { name: "Exchange Brenna's coins" })).not.toBeInTheDocument();
  });
});

describe('the party panel', () => {
  it('marks each overloaded member and shows the party badge once', async () => {
    const snapshot = fixtureSnapshot('exploring', 'player');
    giveLoad(snapshot, 'Brenna', { carried: 2809, rate: 0 });
    giveLoad(snapshot, 'Osric', { carried: 2014, rate: 0 });
    const { user } = renderWithTable(<PartyPanel />, { snapshot });
    expect(screen.getAllByText("Can't move")).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Brenna is overloaded' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Osric is overloaded' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Wren is overloaded' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Osric is overloaded' }));
    expect(useTableUi.getState().sheetMemberId).toBe('character-0003');
    expect(useTableUi.getState().sheetTab).toBe('inventory');
  });

  it('shows nothing when everyone can move, and never marks a dead member', () => {
    const snapshot = fixtureSnapshot('exploring', 'player');
    const brenna = snapshot.game?.view.party[0];
    if (!brenna) throw new Error('No member.');
    Object.assign(brenna, { movement_rate_feet: 0, conditions: ['dead'], current_hp: 0 });
    renderWithTable(<PartyPanel />, { snapshot });
    expect(screen.queryByText("Can't move")).not.toBeInTheDocument();
    expect(screen.queryByText('Overloaded')).not.toBeInTheDocument();
  });

  it('shows nothing after the game ends', () => {
    const snapshot = fixtureSnapshot('exploring', 'player');
    giveLoad(snapshot, 'Brenna', { carried: 2809, rate: 0 });
    if (snapshot.game) snapshot.game.mode = 'game_over';
    renderWithTable(<PartyPanel />, { snapshot });
    expect(screen.queryByText("Can't move")).not.toBeInTheDocument();
  });
});
