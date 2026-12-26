import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PREFERENCES, usePreferences } from './preferences';

describe('the referee lens of an unread game', () => {
  beforeEach(() => {
    usePreferences.getState().reset();
    usePreferences.setState({ lensGame: null, tableLens: true, refereeLens: true });
  });

  it('starts off once for the game and leaves the table-wide lens alone', () => {
    const { scopeLens, set } = usePreferences.getState();
    expect(scopeLens('ses_a', true)).toBe(true);
    expect(usePreferences.getState().refereeLens).toBe(false);
    set('refereeLens', true);
    expect(usePreferences.getState().gameLens).toEqual({ ses_a: true });
    set('refereeLens', false);
    // Leaving the game shows the table-wide lens, which the game's switch never changed.
    scopeLens(null);
    expect(usePreferences.getState().refereeLens).toBe(true);
    // Coming back keeps the game's own lens, and doesn't turn it off again.
    expect(scopeLens('ses_a', true)).toBe(false);
    expect(usePreferences.getState().refereeLens).toBe(false);
  });

  it('changes the table-wide lens outside such a game', () => {
    const { scopeLens, set } = usePreferences.getState();
    scopeLens(null);
    set('refereeLens', false);
    expect(usePreferences.getState().tableLens).toBe(false);
    expect(usePreferences.getState().gameLens).toEqual(DEFAULT_PREFERENCES.gameLens);
  });
});

describe('the adventure module preferences', () => {
  async function load(stored: unknown) {
    vi.resetModules();
    localStorage.setItem('bxvtt.preferences', JSON.stringify(stored));
    return (await import('./preferences')).usePreferences.getState();
  }

  it('start at the default width, beside the map, for the play screen and the lobby', async () => {
    const state = await load({});
    expect(state).toMatchObject({
      bookWidth: 520,
      bookCovered: false,
      lobbyBookWidth: 520,
      lobbyBookCovered: false,
    });
  });

  it('keep a stored width and covered state, and keep the lobby apart from the play screen', async () => {
    const state = await load({ bookWidth: 640, bookCovered: true, lobbyBookWidth: 400 });
    expect(state).toMatchObject({
      bookWidth: 640,
      bookCovered: true,
      lobbyBookWidth: 400,
      lobbyBookCovered: false,
    });
  });

  it('fall back to the default for a width the splitter can not make', async () => {
    const state = await load({ bookWidth: 100, lobbyBookWidth: 'wide', bookCovered: 'yes' });
    expect(state).toMatchObject({ bookWidth: 520, lobbyBookWidth: 520, bookCovered: false });
  });
});

describe('following the fight', () => {
  it('is on until the person turns it off, and stays off after a reload', async () => {
    localStorage.clear();
    vi.resetModules();
    const { usePreferences: first } = await import('./preferences');
    expect(first.getState().followFight).toBe(true);
    first.getState().set('followFight', false);
    vi.resetModules();
    const { usePreferences: reloaded } = await import('./preferences');
    expect(reloaded.getState().followFight).toBe(false);
  });
});
