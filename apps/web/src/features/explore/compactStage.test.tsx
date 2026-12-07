/**
 * The map's controls on a compact stage, narrower than `breakpoints.stageCompact`. jsdom has no layout, so each test
 * gives the stage's element the width it would have.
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

describe('the map on a compact stage', () => {
  let rect: ReturnType<typeof stageSize>;
  beforeEach(() => {
    localStorage.clear();
  });
  afterEach(() => {
    rect?.mockRestore();
  });

  it('keeps the map style and the pins behind "More map options"', async () => {
    rect = stageSize(338, 747);
    const snapshot = fixtureSnapshot('exploring', 'player');
    const { user } = renderWithTable(<MapStage />, { snapshot });
    const toolbar = screen.getByRole('toolbar', { name: 'Map view options' });
    expect(within(toolbar).queryByRole('radiogroup', { name: 'Map style' })).toBeNull();
    expect(within(toolbar).queryByRole('button', { name: /^Pins/ })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'More map options' }));
    const menu = screen.getByRole('menu');
    expect(within(menu).getByText('Map style')).toBeInTheDocument();
    expect(
      within(menu)
        .getAllByRole('menuitemradio')
        .map((item) => item.textContent),
    ).toEqual(['Blueprint map', 'Torchlit map', 'Parchment map']);
    await user.click(within(menu).getByRole('menuitemradio', { name: 'Torchlit map' }));
    expect(usePreferences.getState().mapTheme).toBe('torchlit');

    await user.click(screen.getByRole('button', { name: 'More map options' }));
    await user.click(screen.getByRole('menuitem', { name: 'Pins' }));
    const list = screen.getByRole('region', { name: 'Pins on this level' });
    // Choosing Pins moves focus into the list. Escape closes it and returns to the button that opened it.
    await waitFor(() => expect(list).toHaveFocus());
    await user.tab();
    expect(screen.getByRole('button', { name: 'Add pin at party' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('region', { name: 'Pins on this level' })).toBeNull();
    expect(screen.getByRole('button', { name: 'More map options' })).toHaveFocus();
  });

  it('shows the minimap as its button whatever the browser stored, and stores nothing when it opens', async () => {
    rect = stageSize(338, 747);
    localStorage.setItem(MINIMAP_KEY, JSON.stringify(true));
    const snapshot = fixtureSnapshot('exploring', 'player');
    const { user } = renderWithTable(<MapStage />, { snapshot });
    expect(screen.queryByRole('button', { name: 'Collapse minimap' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show minimap' }));
    expect(screen.getByRole('button', { name: 'Collapse minimap' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Collapse minimap' }));
    expect(screen.getByRole('button', { name: 'Show minimap' })).toBeInTheDocument();
    expect(localStorage.getItem(MINIMAP_KEY)).toBe(JSON.stringify(true));
  });

  it('puts the toolbar, the badge, and the banners in the bar, and the toolbar leads on a wide stage', () => {
    const snapshot = fixtureSnapshot('exploring', 'referee');
    for (const [width, expected] of [
      [338, ['Player view', 'toolbar']],
      [1007, ['toolbar', 'Player view']],
    ] as const) {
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
    expect(screen.getByRole('button', { name: 'Show minimap' }).parentElement).toHaveAttribute('inert');
    act(() => useMapFeedback.getState().setSceneRect(null));
    expect(controls).not.toHaveAttribute('inert');
  });

  it('leaves a control alone that the tall panel does not reach', () => {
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
