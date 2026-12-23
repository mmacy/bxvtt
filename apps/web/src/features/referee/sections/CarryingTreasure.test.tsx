import type { MemberView } from '@bxvtt/shared/bxapi';
import { BxvttProblemError } from '@bxvtt/shared/client';
import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { commandResult, refereeApi } from '../testing/helpers';
import { carriesTreasureRuleApplies } from './CarryingTreasure';
import { SectionAlone } from '../testing/SectionAlone';
import { QuickActions } from './QuickActions';

type Mode = 'none' | 'basic' | 'detailed';

/** The referee's town snapshot, with every member's encumbrance under the mode and the command legal. */
function snapshotUnder(mode: Mode | null, carrying: readonly string[] = []): Snapshot {
  const snapshot = fixtureSnapshot('town', 'referee');
  const game = snapshot.game;
  if (!game) throw new Error('The fixture has no game.');
  for (const member of game.view.party) {
    Object.assign(member, {
      encumbrance:
        mode === null
          ? undefined
          : {
              mode,
              carried_coins: 0,
              max_load_coins: mode === 'none' ? null : 1600,
              movement_bands: [],
              carrying_treasure: carrying.includes(member.id),
            },
    });
  }
  game.commands = [
    ...game.commands,
    { command_type: 'set_carrying_treasure', kind: 'referee', class: 'referee', member_field: null },
  ];
  return snapshot;
}

async function openAction(user: ReturnType<typeof renderWithTable>['user']) {
  await user.click(screen.getByRole('button', { name: /Carrying treasure/ }));
}

describe('carriesTreasureRuleApplies', () => {
  it('holds only under basic encumbrance, and not for a view with no encumbrance', () => {
    const party = (mode: Mode | null) => snapshotUnder(mode).game?.view.party ?? [];
    expect(carriesTreasureRuleApplies(party('basic'))).toBe(true);
    expect(carriesTreasureRuleApplies(party('detailed'))).toBe(false);
    expect(carriesTreasureRuleApplies(party('none'))).toBe(false);
    expect(carriesTreasureRuleApplies(party(null))).toBe(false);
  });

  it('ignores a dead member', () => {
    const party: MemberView[] = snapshotUnder('basic').game?.view.party ?? [];
    const dead = party.map((member) => ({ ...member, conditions: ['dead'] }));
    expect(carriesTreasureRuleApplies(dead)).toBe(false);
  });
});

describe('the Carrying treasure quick action', () => {
  it.each<Mode | null>(['detailed', 'none', null])('is absent under %s encumbrance', async (mode) => {
    renderWithTable(<SectionAlone section={QuickActions} />, {
      snapshot: snapshotUnder(mode),
      api: refereeApi(),
    });
    expect(screen.queryByRole('button', { name: /Carrying treasure/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Give or take coins/ })).toBeInTheDocument();
  });

  it('lists each living member with a rate and a switch, and sends the judgment at once', async () => {
    const api = refereeApi();
    const snapshot = snapshotUnder('basic', ['character-0003']);
    api.sendCommand.mockResolvedValue(commandResult(snapshot));
    const { user, store } = renderWithTable(<SectionAlone section={QuickActions} />, { snapshot, api });
    await openAction(user);
    expect(
      await screen.findByText('Members who carry a significant amount of treasure move more slowly.'),
    ).toBeInTheDocument();
    const party = snapshot.game?.view.party ?? [];
    for (const member of party) {
      const flip = screen.getByRole('switch', { name: `${member.name} carries treasure` });
      const row = flip.closest('li');
      if (!row) throw new Error(`No row for ${member.name}.`);
      expect(row).toHaveTextContent(`${member.movement_rate_feet}′`);
      expect(flip).toHaveAttribute('aria-checked', member.id === 'character-0003' ? 'true' : 'false');
    }
    await user.click(screen.getByRole('switch', { name: 'Brenna carries treasure' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        store.getState().tableId,
        { command_type: 'set_carrying_treasure', character_id: 'character-0001', carrying: true },
        snapshot.game?.revision,
      ),
    );
  });

  it('shows a refusal in a banner, and the switch follows the view', async () => {
    const api = refereeApi();
    const snapshot = snapshotUnder('basic');
    api.sendCommand.mockResolvedValue(
      commandResult(snapshot, {
        accepted: false,
        rejections: [{ code: 'session.command.unknown_member', params: { character: 'character-0001' } }],
      }),
    );
    const { user } = renderWithTable(<SectionAlone section={QuickActions} />, { snapshot, api });
    await openAction(user);
    const flip = await screen.findByRole('switch', { name: 'Brenna carries treasure' });
    await user.click(flip);
    const banner = await screen.findByRole('alert');
    expect(banner).toHaveTextContent("Couldn't change the judgment");
    expect(screen.getByRole('switch', { name: 'Brenna carries treasure' })).toHaveAttribute(
      'aria-checked',
      'false',
    );
  });

  it('leaves a revision conflict to the notice that the table changed, with no banner of its own', async () => {
    const api = refereeApi();
    const snapshot = snapshotUnder('basic');
    api.sendCommand.mockRejectedValue(
      new BxvttProblemError({
        type: 'about:blank',
        title: 'Conflict',
        status: 409,
        code: 'revision_conflict',
        detail: 'The game changed.',
      }),
    );
    api.getGame.mockResolvedValue(snapshot.game as never);
    const { user } = renderWithTable(<SectionAlone section={QuickActions} />, { snapshot, api });
    await openAction(user);
    await user.click(await screen.findByRole('switch', { name: 'Brenna carries treasure' }));
    await waitFor(() => expect(api.getGame).toHaveBeenCalled());
    expect(screen.queryByText("Couldn't change the judgment")).not.toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Brenna carries treasure' })).toBeEnabled();
  });
});
