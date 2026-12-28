import type { TravelView } from '@bxvtt/shared/bxapi';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KitProvider } from '@/ui';
import { HexMap, type HexMapProps } from './HexMap';
import { installCanvas, TRAVEL } from './testSupport';

let canvas: ReturnType<typeof installCanvas>;

beforeEach(() => {
  canvas = installCanvas();
});

afterEach(() => {
  canvas.restore();
  vi.useRealTimers();
});

function show(travel: TravelView, props: Partial<HexMapProps> = {}) {
  const element = (next: TravelView, more: Partial<HexMapProps> = {}) => (
    <KitProvider reducedMotion>
      <button type="button">Elsewhere</button>
      <HexMap
        chart={next.chart}
        at={next.at}
        crossedPercent={next.crossed_percent}
        moves={next.moves}
        {...props}
        {...more}
      />
    </KitProvider>
  );
  const { rerender } = render(element(travel));
  const map = screen.getByRole('application');
  return {
    map,
    user: userEvent.setup(),
    show: (next: TravelView, more?: Partial<HexMapProps>) => rerender(element(next, more)),
    heard: (text: string | RegExp) => waitFor(() => expect(screen.getByText(text)).toBeInTheDocument()),
  };
}

/** A click at a point of the canvas, as a mouse sends it. */
function click(map: HTMLElement, x: number, y: number) {
  const at = { clientX: x, clientY: y, pointerId: 1, pointerType: 'mouse', button: 0 };
  fireEvent.pointerDown(map, at);
  fireEvent.pointerUp(map, at);
}

/** The middle of the stage is the middle of the sheet, which on the Vale is where 0404 and 0504 meet. */
const MIDDLE = { x: 314, y: 360 };

describe('the map in a page', () => {
  it('is one stop with a name, a role, and what it is', () => {
    const { map } = show(TRAVEL.barrow);
    expect(map).toHaveAccessibleName('Map of The Vale');
    expect(map).toHaveAttribute('aria-roledescription', 'map');
    expect(map).toHaveAttribute('tabindex', '0');
  });

  it("names the party's marker", () => {
    show(TRAVEL.barrow);
    expect(screen.getByRole('img', { name: 'The party' })).toBeInTheDocument();
  });

  it('takes each key with no more modifiers than it has', async () => {
    const onChoose = vi.fn();
    const { map, user } = show(TRAVEL.barrow, { onChoose });
    act(() => map.focus());
    await user.keyboard('{ArrowRight}{Shift>}{Enter}{/Shift}{Control>}{Enter}{/Control}');
    expect(onChoose).not.toHaveBeenCalled();
    await user.keyboard('{F10}');
    expect(screen.queryByRole('menu')).toBeNull();
    // The cursor is still on the hex that the arrow took it to.
    await user.keyboard('{Shift>}{Escape}{/Shift}{Enter}');
    expect(onChoose).toHaveBeenCalledExactlyOnceWith('northeast');
  });

  it('zooms out with the minus key alone', async () => {
    const { map, user } = show(TRAVEL.barrow);
    /** The size of the party's disc in the last frame, which grows and shrinks with the hexes. */
    const disc = () => {
      const { drawn } = canvas.context();
      return Number(drawn.filter(({ method }) => method === 'arc').at(-1)?.args[2]);
    };
    const settled = async () => {
      await new Promise((done) => setTimeout(done, 400));
      return disc();
    };
    act(() => map.focus());
    const whole = await settled();
    await user.keyboard('+');
    const close = await settled();
    expect(close).toBeGreaterThan(whole);
    fireEvent.keyDown(map, { key: '_', shiftKey: true });
    expect(await settled()).toBe(close);
    await user.keyboard('-');
    expect(await settled()).toBeLessThan(close);
  });

  it("reads the party's hex on focus, and then the hex of each arrow", async () => {
    const { map, user, heard } = show(TRAVEL.barrow);
    act(() => map.focus());
    await heard(/^Hex 0202\. Hills\. The party is here\. The Barrow, an entrance\./);
    await user.keyboard('{ArrowRight}');
    await heard(/^Hex 0302\. Hills\. Crow Tor\. .* Northeast, 6 hours\./);
  });

  it('reads every known hex with the arrows', async () => {
    const { map, user, heard } = show(TRAVEL.barrow);
    act(() => map.focus());
    await user.keyboard('{ArrowRight>3/}{ArrowDown>3/}');
    await heard(/^Hex 0505\. Unknown\.$/);
    await user.keyboard('{ArrowUp}{ArrowLeft}');
    await heard(/^Hex 0404\. Settled land\. Millford, a town\./);
    await user.keyboard('{Escape}');
    await heard(/^Hex 0202\. Hills\. The party is here\./);
  });

  it('chooses with Enter on a hex a march can aim at, and reads any other', async () => {
    const onChoose = vi.fn();
    const { map, user } = show(TRAVEL.barrow, { onChoose });
    act(() => map.focus());
    await user.keyboard('{ArrowRight}{Enter}');
    expect(onChoose).toHaveBeenCalledWith('northeast');
    await user.keyboard('{ArrowLeft}{Enter}');
    const details = await screen.findByRole('dialog', { name: 'Hex 0202 · Hills' });
    expect(within(details).getByText('Party here')).toBeInTheDocument();
    expect(within(details).getByText('The Barrow')).toBeInTheDocument();
    expect(onChoose).toHaveBeenCalledOnce();
  });

  it('goes on from the hex that was read when its details close', async () => {
    const { map, user, heard } = show(TRAVEL.barrow);
    act(() => map.focus());
    await user.keyboard('{ArrowRight>2/}{Shift>}{F10}{/Shift}');
    expect(await screen.findByRole('menu', { name: 'Hex 0402' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /Inspect/ })).toHaveAttribute('aria-disabled', 'true');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(map).toHaveFocus());
    await user.keyboard('{ArrowLeft}{Shift>}{F10}{/Shift}');
    // A hex that a click would choose can be read from its menu.
    await user.click(await screen.findByRole('menuitem', { name: 'Inspect' }));
    const details = await screen.findByRole('dialog', { name: 'Hex 0302 · Hills' });
    expect(within(details).getByText(/A bare crag/)).toBeInTheDocument();
    expect(within(details).getByText('Northeast · 6 hours')).toBeInTheDocument();
    await user.click(within(details).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(map).toHaveFocus());
    await user.keyboard('{ArrowDown}');
    await heard(/^Hex 0303\. Forest\./);
  });

  it('has a button that reads the hex the cursor was left on', async () => {
    const { map, user } = show(TRAVEL.barrow);
    act(() => map.focus());
    await user.keyboard('{ArrowRight}');
    await user.click(screen.getByRole('button', { name: 'Inspect a hex' }));
    expect(await screen.findByRole('dialog', { name: 'Hex 0302 · Hills' })).toBeInTheDocument();
  });
});

describe("the cursor's place", () => {
  const away = () => screen.getByRole('button', { name: 'Elsewhere' });

  it('stays while the party stands, and goes to the party when it has marched meanwhile', async () => {
    const { map, user, show: next, heard } = show(TRAVEL.barrow);
    act(() => map.focus());
    await user.keyboard('{ArrowUp}');
    act(() => away().focus());
    act(() => map.focus());
    await heard(/^Hex 0201\. Mountains\./);
    act(() => away().focus());
    next({ ...TRAVEL.barrow, at: '0302' }, { glides: true });
    act(() => map.focus());
    await heard(/^Hex 0302\. Hills\. The party is here\./);
  });

  it('keeps its hex through a march while the map has focus, and not through a correction', async () => {
    const { map, user, show: next, heard } = show(TRAVEL.owed);
    act(() => map.focus());
    await user.keyboard('{ArrowUp>2/}');
    next({ ...TRAVEL.owed, at: '0603' }, { glides: true });
    await user.keyboard('{ArrowUp}');
    await heard(/^Hex 0701\. /);
    next(TRAVEL.found, { glides: false });
    await user.keyboard('{ArrowDown}');
    await heard(/^Hex 0504\. Settled land\. Gladewater, a town\./);
  });
});

describe('the pointer', () => {
  it('chooses a hex that a march can aim at, and opens any other the map knows', async () => {
    const onChoose = vi.fn();
    const at = { ...TRAVEL.barrow, at: '0404', moves: [] };
    const { map } = show(at, { onChoose });
    click(map, MIDDLE.x - 20, MIDDLE.y + 40);
    expect(await screen.findByRole('dialog', { name: 'Hex 0404 · Settled land' })).toBeInTheDocument();
    expect(onChoose).not.toHaveBeenCalled();
  });

  it('does nothing on bare paper, or with the pan tool', () => {
    const { map, show: next } = show(TRAVEL.barrow);
    click(map, 40, 640);
    next(TRAVEL.barrow, { panning: true });
    click(map, MIDDLE.x - 20, MIDDLE.y + 40);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('gives any hex to a pick, before everything else', () => {
    const onPick = vi.fn();
    const { map } = show(TRAVEL.barrow, { onPick });
    click(map, MIDDLE.x - 20, MIDDLE.y + 40);
    expect(onPick).toHaveBeenCalledWith('0404');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('the layers of a screen', () => {
  it('has no more than Inspect in the menu when no layer is passed', async () => {
    const { map, user } = show(TRAVEL.barrow);
    act(() => map.focus());
    await user.keyboard('{Shift>}{F10}{/Shift}');
    await screen.findByRole('menu');
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Inspect']);
  });

  it("adds a layer's rows, sentences, and details to the hexes it has them for", async () => {
    const mark = vi.fn();
    const only =
      <T,>(value: T, other: T) =>
      (at: string) =>
        at === '0302' ? value : other;
    const { map, user, heard } = show(TRAVEL.barrow, {
      layers: [
        {
          id: 'mark',
          menu: only([{ label: 'Mark it', onSelect: mark }], []),
          sentence: only<string | null>('A mark.', null),
          popover: only<string | null>('Marked twice', null),
        },
      ],
    });
    act(() => map.focus());
    await user.keyboard('{ArrowRight}');
    await heard(/A trail runs south\. A mark\. Northeast/);
    await user.keyboard('{Shift>}{F10}{/Shift}');
    await user.click(await screen.findByRole('menuitem', { name: 'Mark it' }));
    expect(mark).toHaveBeenCalledOnce();
    await waitFor(() => expect(map).toHaveFocus());
    await user.click(screen.getByRole('button', { name: 'Inspect a hex' }));
    expect(await screen.findByText('Marked twice')).toBeInTheDocument();
  });
});
