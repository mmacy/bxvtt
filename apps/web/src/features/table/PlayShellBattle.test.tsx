import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { PlayShell } from './PlayShell';

// The board needs a canvas that jsdom lacks, and this test is about the dock, so the stage is the battle sheet alone.
vi.mock('@/features/combat/tactical/TacticalStage', async () => {
  const { BattleSheet } = await import('@/features/combat/tactical/BattleSheet');
  return { TacticalStage: BattleSheet };
});

describe('PlayShell across the dock breakpoint in a battle on the grid', () => {
  it('starts the Battle tab again when someone restores a save', () => {
    const { store } = renderWithTable(<PlayShell />, {
      snapshot: fixtureSnapshot('tactical-round', 'player'),
      preferences: { dockTab: 'party', dockCollapsed: false },
    });
    const heading = () =>
      within(screen.getByRole('tabpanel', { name: /^Battle/ })).getAllByRole('heading', { level: 2 })[0];
    const before = heading();
    expect(before).toBeInTheDocument();
    const { game } = store.getState();
    if (game === null) throw new Error('The fixture has no game.');
    act(() => store.setState({ game: { ...game, session_id: 'restored' } }));
    expect(before).not.toBeInTheDocument();
    expect(heading()).toBeInTheDocument();
  });

  const real = window.matchMedia;
  let narrow = false;
  const listeners = new Set<() => void>();
  afterEach(() => {
    window.matchMedia = real;
    listeners.clear();
    narrow = false;
  });
  function resize(to: boolean) {
    narrow = to;
    act(() => listeners.forEach((listener) => listener()));
  }

  it('drops the Battle tab for the sheet when the screen narrows and brings it back when it widens', () => {
    window.matchMedia = (query: string) =>
      ({
        get matches() {
          return query.includes('max-width: 1099px') ? narrow : false;
        },
        media: query,
        addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
        removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
      }) as unknown as MediaQueryList;
    renderWithTable(<PlayShell />, {
      snapshot: fixtureSnapshot('tactical-round', 'player'),
      preferences: { dockTab: 'party', dockCollapsed: false },
    });
    expect(screen.getByRole('tab', { name: 'Battle' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('region', { name: 'Battle' })).not.toBeInTheDocument();
    resize(true);
    expect(screen.getByRole('region', { name: 'Battle' })).toBeInTheDocument();
    expect(screen.queryByRole('toolbar', { name: 'Map tools' })).not.toBeInTheDocument();
    // Where the dock is a drawer, it has no Battle tab, and the journal shows in its place.
    fireEvent.click(screen.getByRole('button', { name: 'Open table panels' }));
    expect(screen.queryByRole('tab', { name: 'Battle' })).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Journal' })).toHaveAttribute('aria-selected', 'true');
    resize(false);
    expect(screen.getByRole('tab', { name: 'Battle' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('region', { name: 'Battle' })).not.toBeInTheDocument();
  });
});
