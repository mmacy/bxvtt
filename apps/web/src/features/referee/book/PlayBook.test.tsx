import { act, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import bell from '../../../../../../adventures/the-drowned-bell.json';
import { adventureBookPage, useAdventureBook, useIdentity, type AdventureBookPlace } from '@/app';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import PlayBook from './PlayBook';
import { readPlace, writePlace } from './place';

const DUNGEON = adventureBookPage.dungeon(bell.payload.dungeons[0]?.id ?? '');

/** The Drowned Bell with other names, and the same IDs. */
const another = {
  ...bell.payload,
  name: 'The Brass Bell',
  dungeons: bell.payload.dungeons.map((dungeon) => ({ ...dungeon, name: 'The Brass Gate' })),
};

const pageTitle = () => document.querySelector('[data-page-title]')?.textContent;

/** Opens the module in a restored game with no adventure ID, whose sessions no other test has. */
async function openModule(sessionId: string, place?: AdventureBookPlace) {
  const snapshot = fixtureSnapshot('exploring', 'referee');
  const { game, user, table } = snapshot;
  if (game === null) throw new Error('The fixture has no game.');
  const restored = { ...game, adventure_id: null, session_id: sessionId };
  const api = createFakeApi();
  api.getAdventureDocument.mockResolvedValueOnce(bell.payload).mockResolvedValueOnce(another);
  useIdentity.setState({ user });
  writePlace(user.id, table.id, { adventure: sessionId, page: DUNGEON, scroll: 0 });
  const { store } = renderWithTable(<PlayBook />, { snapshot: { ...snapshot, game: restored }, api });
  act(() => useAdventureBook.getState().openInPlay(place));
  await screen.findByRole('dialog', { name: 'Adventure module' });
  return {
    restore: (id: string) => act(() => store.setState({ game: { ...restored, session_id: id } })),
    stored: (id: string) => readPlace(user.id, table.id, id)?.page,
  };
}

describe('the adventure module in play', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() =>
    act(() => {
      useAdventureBook.getState().close();
      useIdentity.setState({ user: null });
    }),
  );

  it.each([
    ['where the referee left it', undefined],
    ['at a page the referee asked for', { page: DUNGEON }],
  ])('opened %s, starts at the overview of another game restored meanwhile', async (_, place) => {
    const first = `ses_first_${String(place?.page)}`;
    const second = `ses_second_${String(place?.page)}`;
    const { restore, stored } = await openModule(first, place);
    await waitFor(() => expect(pageTitle()).toBe(bell.payload.dungeons[0]?.name));
    restore(second);
    await waitFor(() => expect(pageTitle()).toBe('The Brass Bell'));
    expect(stored(second)).toBe(adventureBookPage.overview);
  });

  it('stops checking its focus when it closes', async () => {
    const set = vi.spyOn(window, 'setTimeout');
    const clear = vi.spyOn(window, 'clearTimeout');
    await openModule('ses_closed', { page: DUNGEON });
    // The module schedules its checks once its page is there, at 100, 300, and 600 ms.
    await waitFor(() => expect(set.mock.calls.some(([, delay]) => delay === 600)).toBe(true));
    const lastCheck = set.mock.calls.findLastIndex(([, delay]) => delay === 600);
    const timer: unknown = set.mock.results[lastCheck]?.value;
    expect(timer).toBeDefined();
    act(() => useAdventureBook.getState().close());
    await waitFor(() => expect(pageTitle()).toBeUndefined());
    expect(clear.mock.calls.some(([id]) => id === timer)).toBe(true);
    vi.restoreAllMocks();
  });
});
