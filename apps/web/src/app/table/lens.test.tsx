import { act } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { usePreferences } from '../preferences';
import { fixtureSnapshot } from '../testing/fixtures';
import { renderWithTable } from '../testing/renderWithTable';
import { useRefereeLens } from './hooks';

/** Records the lens of every render, the first included. */
function LensProbe({ seen }: { seen: boolean[] }) {
  seen.push(useRefereeLens());
  return null;
}

/** The referee's exploring snapshot, with the game marked as started on an unread dungeon or not. */
function snapshot(startedUnread: boolean) {
  const base = fixtureSnapshot('exploring', 'referee');
  if (base.game === null) throw new Error('The fixture has no game.');
  return { ...base, game: { ...base.game, started_unread: startedUnread } };
}

describe('the referee lens in a game that started unread', () => {
  beforeEach(() => {
    usePreferences.setState({ lensGame: null, tableLens: true, refereeLens: true, gameLens: {} });
  });

  it('is off from the first render until the game has its own lens', () => {
    const seen: boolean[] = [];
    const { snapshot: shown } = renderWithTable(<LensProbe seen={seen} />, { snapshot: snapshot(true) });
    expect(seen).not.toContain(true);
    const sessionId = shown.game?.session_id ?? '';
    act(() => {
      usePreferences.getState().scopeLens(sessionId, true);
    });
    expect(seen.at(-1)).toBe(false);
    act(() => {
      usePreferences.getState().set('refereeLens', true);
    });
    expect(seen.at(-1)).toBe(true);
  });

  it('shows the table-wide lens from the first render in any other game', () => {
    const seen: boolean[] = [];
    renderWithTable(<LensProbe seen={seen} />, { snapshot: snapshot(false) });
    expect(seen[0]).toBe(true);
  });
});
