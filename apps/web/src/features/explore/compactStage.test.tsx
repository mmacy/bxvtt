/**
 * The map's controls on a phone, narrower than `breakpoints.phone`. jsdom has no layout, so each test gives the window
 * and the stage's element the width they would have.
 */
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { usePreferences } from '@/app';
import { useMapFeedback } from './feedback';
import { MapStage } from './MapStage';

const MINIMAP_KEY = 'bxvtt.explore.minimap.open';

/** Makes every element report this width and height, as the stage's element does inside its layout. */
function stageSize(width: number, height: number) {
  return vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () =>
      ({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        right: width,
        bottom: height,
        width,
        height,
        toJSON: () => ({}),
      }) as DOMRect,
  );
}

/** Makes the window as narrow as a phone, or as wide as a desktop. */
function phone(narrow: boolean) {
  window.matchMedia = (query: string) =>
    ({
      matches: narrow && query.includes('max-width'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as MediaQueryList;
}

describe('the map on a phone', () => {
  const { matchMedia } = window;
  let rect: ReturnType<typeof stageSize>;
  beforeEach(() => {
    phone(true);
    localStorage.clear();
  });
  afterEach(() => {
    rect?.mockRestore();
    window.matchMedia = matchMedia;
  });

  it('keeps the map style and the pins behind the Map menu', async () => {
    rect = stageSize(338, 747);
    const snapshot = fixtureSnapshot('exploring', 'player');
    const { user } = renderWithTable(<MapStage />, { snapshot });
    const toolbar = screen.getByRole('toolbar', { name: 'Map view options' });
    expect(within(toolbar).queryByRole('radiogroup', { name: 'Map style' })).toBeNull();
    expect(within(toolbar).queryByRole('button', { name: /^Pins/ })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Map' }));
    const menu = screen.getByRole('menu');
    expect(
      within(menu)
        .getAllByRole('menuitemradio')
        .map((item) => item.textContent),
    ).toEqual(['Torchlit', 'Blueprint', 'Parchment']);
    await user.click(within(menu).getByRole('menuitemradio', { name: 'Blueprint' }));
    expect(usePreferences.getState().mapTheme).toBe('blueprint');

    await user.click(screen.getByRole('button', { name: 'Map' }));
    await user.click(screen.getByRole('menuitem', { name: 'Pins' }));
    const list = screen.getByRole('region', { name: 'Pins on this level' });
    // Choosing Pins moves focus into the list. Escape closes it and returns to the button that opened it.
    await waitFor(() => expect(list).toHaveFocus());
    await user.tab();
    expect(screen.getByRole('button', { name: 'Add pin at party' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('region', { name: 'Pins on this level' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Map' })).toHaveFocus();
  });

  it('starts with the small map closed whatever the browser stored, and stores nothing when it opens', async () => {
    rect = stageSize(338, 747);
    localStorage.setItem(MINIMAP_KEY, JSON.stringify(true));
    const snapshot = fixtureSnapshot('exploring', 'player');
    const { user } = renderWithTable(<MapStage />, { snapshot });
    expect(screen.queryByText('1 square is 10 feet')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Map' }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Small map' }));
    expect(screen.getByText('1 square is 10 feet')).toBeInTheDocument();
    expect(localStorage.getItem(MINIMAP_KEY)).toBe(JSON.stringify(true));
  });

  it('puts the toolbar, the badge, and the banners in the bar, and the toolbar leads on a wide stage', () => {
    const snapshot = fixtureSnapshot('exploring', 'referee');
    for (const [width, expected] of [
      [338, ['Player view', 'toolbar']],
      [1007, ['toolbar', 'Player view']],
    ] as const) {
      phone(width < 640);
      rect = stageSize(width, 747);
      const { unmount } = renderWithTable(<MapStage />, { snapshot, preferences: { refereeLens: false } });
      const bar = screen.getByRole('toolbar', { name: 'Map view options' }).parentElement;
      const order = [...(bar?.children ?? [])].map((child) =>
        child.getAttribute('role') === 'toolbar' ? 'toolbar' : (child.textContent ?? ''),
      );
      expect(order).toEqual(expected);
      unmount();
      rect.mockRestore();
    }
  });

  it('takes the controls a tall panel covers out of reach, and gives them back', () => {
    rect = stageSize(338, 747);
    const snapshot = fixtureSnapshot('exploring', 'player');
    renderWithTable(<MapStage />, { snapshot });
    const controls = screen.getByRole('group', { name: 'Map view' });
    expect(controls).not.toHaveAttribute('inert');
    // A panel as tall as the stage covers every control, and a panel that isn't tall covers none.
    act(() => useMapFeedback.getState().setSceneRect({ x: 12, y: 12, width: 314, height: 723, tall: false }));
    expect(controls).not.toHaveAttribute('inert');
    act(() => useMapFeedback.getState().setSceneRect({ x: 12, y: 12, width: 314, height: 723, tall: true }));
    expect(controls).toHaveAttribute('inert');
    expect(screen.getByRole('toolbar', { name: 'Map view options' }).parentElement).toHaveAttribute('inert');
    act(() => useMapFeedback.getState().setSceneRect(null));
    expect(controls).not.toHaveAttribute('inert');
  });

  it('leaves a control alone that the tall panel does not reach', () => {
    phone(false);
    rect = stageSize(1007, 803);
    const snapshot = fixtureSnapshot('exploring', 'player');
    renderWithTable(<MapStage />, { snapshot });
    // Every element reports the same box here, so give the panel a box clear of it.
    act(() =>
      useMapFeedback.getState().setSceneRect({ x: 2000, y: 2000, width: 380, height: 700, tall: true }),
    );
    expect(screen.getByRole('group', { name: 'Map view' })).not.toHaveAttribute('inert');
  });
});
