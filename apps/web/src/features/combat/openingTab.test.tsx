/** The tab a member's actions open on in a battle by range, and where focus goes. */
import type { PreviewCandidatesResult } from '@bxvtt/shared/protocol';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetCatalogCache } from '@/app/rules';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { BattleBoard } from './BattleBoard';
import { judgeWith } from './judge.fixtures';
import { resetJudgements } from './judge';
import { resetCombatMemory } from './memory';
import { resetQuickActions } from './quick';
import { resetCombatUi } from './state';

beforeEach(() => {
  resetCombatMemory();
  resetCombatUi();
  resetJudgements();
  resetQuickActions();
  resetCatalogCache();
});

const BLOCKED = { code: 'battle.declaration.not_in_front_rank', params: { character: 'character-0002' } };

/** Opens Wren's actions while bxapi's answers wait for `answer`, which refuses each attack that `refuses` picks. */
async function openWren(refuses: (body: Record<string, unknown>) => boolean = () => true) {
  const api = createFakeApi();
  api.rules.mockImplementation(
    async (path: string) => ({ id: path, abilities: [], progression: [] }) as never,
  );
  const waiting: Array<() => void> = [];
  api.previewCandidates.mockImplementation(
    (_tableId, candidates) =>
      new Promise<PreviewCandidatesResult>((resolve) => {
        waiting.push(() =>
          resolve(
            judgeWith(candidates, ({ declaration }) =>
              declaration.action === 'attack' && refuses(declaration) ? BLOCKED : null,
            ),
          ),
        );
      }),
  );
  const { user } = renderWithTable(<BattleBoard />, { snapshot: fixtureSnapshot('battle', 'player'), api });
  await user.click(screen.getByRole('button', { name: 'Actions for Wren' }));
  const composer = await screen.findByRole('region', { name: 'Declare for Wren' });
  // An answer can bring the next request, as a row's suggestion does.
  const answer = async () => {
    for (let round = 0; round < 5; round += 1)
      await act(async () => {
        for (const each of waiting.splice(0)) each();
        await Promise.resolve();
      });
  };
  const tab = (name: string) => within(composer).getByRole('radio', { name });
  return { api, user, composer, answer, tab };
}

describe('the tab a member’s actions open on', () => {
  it('is Hold when bxapi refuses every attack, and Enter holds', async () => {
    const { api, user, composer, answer, tab } = await openWren();
    expect(tab('Attack')).toBeChecked();
    expect(composer).toHaveFocus();
    // Enter does nothing while the answer is out, and doesn't count as a choice.
    await user.keyboard('{Enter}');
    await answer();
    await waitFor(() =>
      expect(within(composer).getByRole('button', { name: 'Hold this round' })).toHaveFocus(),
    );
    expect(tab('Hold')).toBeChecked();
    await user.keyboard('{Enter}');
    expect(api.declare.mock.lastCall?.[2]).toEqual({ action: 'hold' });
  });

  it('is still Hold when the player presses A again before the answer', async () => {
    const { user, composer, answer, tab } = await openWren();
    await user.keyboard('a');
    await answer();
    await waitFor(() =>
      expect(within(composer).getByRole('button', { name: 'Hold this round' })).toHaveFocus(),
    );
    expect(tab('Hold')).toBeChecked();
  });

  it('is Attack when bxapi accepts one of the attacks', async () => {
    const { composer, answer, tab } = await openWren((body) => body.move !== 'close');
    await answer();
    await waitFor(() =>
      expect(within(composer).getByRole('button', { name: /^Close in and .+ away$/ })).toHaveFocus(),
    );
    expect(tab('Attack')).toBeChecked();
  });

  it('stays the one the player picked before a late answer', async () => {
    const { user, answer, tab } = await openWren();
    await user.click(tab('Move'));
    await answer();
    expect(tab('Move')).toBeChecked();
    expect(tab('Move')).toHaveFocus();
  });

  it('stays once the player has pressed anything else', async () => {
    const { answer, tab } = await openWren();
    fireEvent.pointerDown(document.body);
    await answer();
    expect(tab('Attack')).toBeChecked();
  });

  it.each([
    ['click', (user: UserEvent) => user.click(screen.getByRole('heading', { name: 'Round 1' }))],
    ['key', (user: UserEvent) => user.keyboard('x')],
  ])('still gives focus to its first choice after a stray %s', async (_, stray) => {
    const { user, composer, answer } = await openWren(() => false);
    await stray(user);
    await answer();
    await waitFor(() =>
      expect(within(composer).getByRole('button', { name: /^Attack: .+ away$/ })).toHaveFocus(),
    );
  });

  it('leaves focus on another control that the player moved to', async () => {
    const { user, answer } = await openWren(() => false);
    const other = screen.getByRole('button', { name: "Change Brenna's action" });
    await user.keyboard('x');
    act(() => other.focus());
    await answer();
    expect(other).toHaveFocus();
  });
});
