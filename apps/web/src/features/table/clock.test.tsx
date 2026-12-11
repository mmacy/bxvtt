import { act, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useCombatStage } from '@/app';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { recordDaytime, resetDaytimes } from './clock';
import { ShellTopBar } from './TopBar';

/** The player's exploring snapshot at a moment of a game that started at `startHour`. */
function at(startHour: number, rounds: number, daytime: boolean): Snapshot {
  const snapshot = fixtureSnapshot('exploring', 'player');
  const game = snapshot.game;
  if (!game) throw new Error('The fixture has no game.');
  game.start_hour = startHour;
  game.view = {
    ...game.view,
    clock_rounds: rounds,
    hour: (startHour + Math.floor(rounds / 360)) % 24,
    daytime,
  };
  return snapshot;
}

afterEach(() => {
  resetDaytimes();
  useCombatStage.getState().reset();
});

describe('the top bar clock', () => {
  it('reads the time of day and the calendar day, with a sun named Day', () => {
    renderWithTable(<ShellTopBar />, { snapshot: at(8, 180, true) });
    expect(screen.getByText('Day 1, 08:30')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Day' })).toBeInTheDocument();
  });

  it('shows a moon named Night, and the day changes at midnight', () => {
    renderWithTable(<ShellTopBar />, { snapshot: at(8, 96 * 60, false) });
    expect(screen.getByText('Day 2, 00:00')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Night' })).toBeInTheDocument();
  });

  it('reads a stored view with no hour as elapsed time, with no day or night icon', () => {
    // The fixture was captured before osrlib stated the hour: it has none, and its game state has no start hour.
    renderWithTable(<ShellTopBar />, { snapshot: fixtureSnapshot('exploring', 'player') });
    expect(screen.getByText('30 minutes in')).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: 'Day' })).toBeNull();
    expect(screen.queryByRole('img', { name: 'Night' })).toBeNull();
  });

  it('follows a battle playback, so the icon turns only when the watched moment reaches dusk', () => {
    // Dusk came at 18:00 with the round. The view before it said 17:00 was day.
    recordDaytime('session', { hour: 17, daytime: true });
    const snapshot = at(17, 360, false);
    if (snapshot.game) snapshot.game.session_id = 'session';
    renderWithTable(<ShellTopBar />, { snapshot });
    act(() => {
      useCombatStage.getState().setPlaying(true);
      useCombatStage.getState().setMoment({ round: 1, clockRounds: 359 });
    });
    expect(screen.getByText('Day 1, 17:59')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Day' })).toBeInTheDocument();
    act(() => useCombatStage.getState().setPlaying(false));
    expect(screen.getByText('Day 1, 18:00')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Night' })).toBeInTheDocument();
  });

  it('shows no day or night icon during a playback whose hour no view has stated', () => {
    renderWithTable(<ShellTopBar />, { snapshot: at(17, 360, false) });
    act(() => {
      useCombatStage.getState().setPlaying(true);
      useCombatStage.getState().setMoment({ round: 1, clockRounds: 359 });
    });
    expect(screen.getByText('Day 1, 17:59')).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: 'Day' })).toBeNull();
    expect(screen.queryByRole('img', { name: 'Night' })).toBeNull();
  });
});
