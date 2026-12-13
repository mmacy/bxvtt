import { COMMAND_INFO } from '@bxvtt/shared/text';
import { act, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { ShortcutLayer, useTableUi } from '@/app';
import { fixtureSnapshot, type FixtureStage } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { PlayShell } from '@/features/table';
import { useTownUi } from '@/features/town/townUi';

/** A referee who plays solo with the lens off sees the game as a player does, in every mode. */

const REFEREE_LABELS = Object.values(COMMAND_INFO)
  .filter((info) => info.kind === 'referee')
  .map((info) => info.label);

const CONTROL_ROLES = ['button', 'menuitem', 'option', 'tab', 'link', 'switch', 'checkbox'] as const;

/** The name of every control on screen that carries a referee command's label, with or without an ellipsis. */
function refereeControls(): string[] {
  const names = CONTROL_ROLES.flatMap((role) =>
    screen
      .queryAllByRole(role)
      .map((element) => (element.getAttribute('aria-label') ?? element.textContent ?? '').trim()),
  );
  return names.filter((name) => REFEREE_LABELS.includes(name.replace(/…$/, '')));
}

const STAGES: FixtureStage[] = [
  'town',
  'exploring',
  'encounter',
  'battle',
  'tactical-declare',
  'tactical-round',
];

beforeEach(() => {
  useTownUi.getState().reset();
});

describe('a referee with the lens off', () => {
  it('has a referee command with a control to find, with the lens on', async () => {
    const { user } = renderWithTable(<PlayShell />, { snapshot: fixtureSnapshot('town', 'referee') });
    await user.click(await screen.findByRole('tab', { name: /^Referee/ }));
    await user.click(await screen.findByRole('tab', { name: 'Quick actions' }));
    expect(refereeControls()).toContain('Place the party');
  });

  it.each(STAGES)('is offered no referee command in %s', async (stage) => {
    if (stage === 'town') useTownUi.getState().setSection('rest', null, null);
    const { user } = renderWithTable(
      <>
        <PlayShell />
        <ShortcutLayer />
      </>,
      { snapshot: fixtureSnapshot(stage, 'referee'), preferences: { refereeLens: false } },
    );
    // In town the action bar is hidden, and the inn's page holds the other actions.
    if (stage === 'town') await screen.findByText('Other town actions');
    else await screen.findByRole('toolbar', { name: 'Party actions' });
    expect(screen.queryByRole('tab', { name: /^Referee/ })).not.toBeInTheDocument();
    expect(refereeControls()).toEqual([]);

    const more = screen.queryByRole('button', { name: 'More actions' });
    if (more !== null) {
      await user.click(more);
      expect(refereeControls()).toEqual([]);
      await user.keyboard('{Escape}');
    }

    act(() => useTableUi.getState().setPaletteOpen(true));
    await waitFor(() => expect(screen.getAllByRole('option').length).toBeGreaterThan(0));
    expect(refereeControls()).toEqual([]);
    expect(screen.queryAllByRole('option', { name: /^Referee:/ })).toEqual([]);
  });
});
