import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Splitter } from '../components/ResizablePanels';
import { bookPaneWidth, lobbyBookRoom, playBookRoom } from '../layout/bookRoom';
import { layout } from '../tokens';

describe('the room for the adventure module pane', () => {
  it('fits at 1280 px with the dock open, and leaves the stage its minimum', () => {
    const room = playBookRoom(1280, true, 380);
    expect(room.wide).toBe(true);
    expect(room.space).toBe(1280 - layout.railWidth - 380 - 2);
    expect(room.besideMax).toBe(room.space - layout.stageMin);
    expect(room.fits).toBe(true);
  });

  it('is a drawer below 1280 px, however much room is left', () => {
    expect(playBookRoom(1279, true, 380).fits).toBe(false);
    expect(lobbyBookRoom(1279).fits).toBe(false);
  });

  it('holds the stored width between the narrowest pane and the widest that leaves the stage room', () => {
    const room = playBookRoom(1440, true, 380);
    expect(bookPaneWidth(room, 520, false)).toBe(520);
    expect(bookPaneWidth(room, 100, false)).toBe(layout.bookMin);
    expect(bookPaneWidth(room, 5000, false)).toBe(room.besideMax);
  });

  it('takes the whole room while it covers the map, and keeps the stored width for later', () => {
    const room = playBookRoom(1440, true, 380);
    expect(bookPaneWidth(room, 520, true)).toBe(room.space);
  });
});

const room = playBookRoom(1440, true, 380);
const skip = { from: room.besideMax, to: room.space };

function Harness({ onToggle = () => {} }: { onToggle?: () => void }) {
  const [size, setSize] = useState(520);
  return (
    <Splitter
      orientation="vertical"
      size={size}
      min={layout.bookMin}
      max={room.space}
      skip={skip}
      label="Resize the adventure module"
      valueText={size === room.space ? 'Map covered' : undefined}
      onSizeChange={setSize}
      onResizeEnd={setSize}
      onToggle={onToggle}
    />
  );
}

describe('the kit splitter with a gap in its sizes', () => {
  const bar = () => screen.getByRole('separator', { name: 'Resize the adventure module' });

  it('reports its range and width as a vertical separator', () => {
    render(<Harness />);
    expect(bar()).toHaveAttribute('aria-orientation', 'vertical');
    expect(bar()).toHaveAttribute('aria-valuemin', String(layout.bookMin));
    expect(bar()).toHaveAttribute('aria-valuemax', String(room.space));
    expect(bar()).toHaveAttribute('aria-valuenow', '520');
  });

  it('moves 16 px an arrow press and 64 with Shift, and Home and End go to the ends', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    bar().focus();
    await user.keyboard('{ArrowRight}');
    expect(bar()).toHaveAttribute('aria-valuenow', '536');
    await user.keyboard('{Shift>}{ArrowLeft}{/Shift}');
    expect(bar()).toHaveAttribute('aria-valuenow', '472');
    await user.keyboard('{Home}');
    expect(bar()).toHaveAttribute('aria-valuenow', String(layout.bookMin));
    await user.keyboard('{End}');
    expect(bar()).toHaveAttribute('aria-valuenow', String(room.space));
    expect(bar()).toHaveAttribute('aria-valuetext', 'Map covered');
  });

  it('never rests inside the gap: ArrowLeft from the covering width stops at the widest beside the map, and ArrowRight crosses to the cover', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    bar().focus();
    await user.keyboard('{End}');
    await user.keyboard('{ArrowLeft}');
    expect(bar()).toHaveAttribute('aria-valuenow', String(skip.from));
    await user.keyboard('{ArrowRight}');
    expect(bar()).toHaveAttribute('aria-valuenow', String(skip.to));
  });

  it('closes the module on Enter', async () => {
    const onToggle = vi.fn();
    const user = userEvent.setup();
    render(<Harness onToggle={onToggle} />);
    bar().focus();
    await user.keyboard('{Enter}');
    expect(onToggle).toHaveBeenCalledTimes(1);
  });
});

afterEach(() => vi.restoreAllMocks());

describe('a drag on the splitter', () => {
  it('goes to the nearer end when it lands in the gap', () => {
    render(<Harness />);
    const handle = screen.getByRole('separator', { name: 'Resize the adventure module' });
    const midpoint = (skip.from + skip.to) / 2;
    fireEvent.pointerDown(handle, { clientX: 520 + layout.railWidth, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientX: midpoint - 5 + layout.railWidth, pointerId: 1 });
    fireEvent.pointerUp(handle, { pointerId: 1 });
    expect(handle).toHaveAttribute('aria-valuenow', String(skip.from));
  });
});

describe('the kit splitter without a gap', () => {
  it('allows every size from its minimum to its maximum and says only the size', async () => {
    const user = userEvent.setup();
    function Plain() {
      const [size, setSize] = useState(200);
      return (
        <Splitter
          orientation="vertical"
          size={size}
          min={100}
          max={300}
          onSizeChange={setSize}
          label="Resize dock"
        />
      );
    }
    render(<Plain />);
    const bar = screen.getByRole('separator', { name: 'Resize dock' });
    expect(bar).not.toHaveAttribute('aria-valuetext');
    bar.focus();
    await user.keyboard('{Shift>}{ArrowRight}{/Shift}');
    expect(bar).toHaveAttribute('aria-valuenow', '264');
    await user.keyboard('{Shift>}{ArrowRight}{/Shift}');
    expect(bar).toHaveAttribute('aria-valuenow', '300');
  });
});
