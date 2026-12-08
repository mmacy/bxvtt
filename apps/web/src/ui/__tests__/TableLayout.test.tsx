import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Button } from '../components/Button';
import { StageLiveRegion, TableLayout, useCloseDock } from '../layout/TableLayout';

function Control() {
  const closeDock = useCloseDock();
  return <Button onClick={closeDock}>Center map</Button>;
}

function layout() {
  return render(<TableLayout topBar={<span>Top</span>} stage={<div>Stage</div>} dock={<Control />} />);
}

function narrow(matches: boolean) {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query) =>
      ({
        matches,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList,
  );
}

afterEach(() => vi.restoreAllMocks());

describe('the dock on a narrow screen', () => {
  it('closes the drawer when a control in it asks, so the stage behind it shows', async () => {
    narrow(true);
    const user = userEvent.setup();
    layout();
    await user.click(screen.getByRole('button', { name: 'Open table panels' }));
    expect(screen.getByRole('dialog', { name: 'Table panels' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Center map' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('leaves the dock where it is when it sits beside the stage', async () => {
    narrow(false);
    const user = userEvent.setup();
    layout();
    await user.click(screen.getByRole('button', { name: 'Center map' }));
    expect(screen.getByRole('button', { name: 'Center map' })).toBeVisible();
  });
});

describe('the adventure module pane', () => {
  const innerWidth = window.innerWidth;
  afterEach(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: innerWidth });
  });
  function wide(width: number) {
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width });
    narrow(false);
  }
  function withBook(props: {
    covered?: boolean;
    width?: number;
    onClose?: () => void;
    onWidth?: (n: number) => void;
  }) {
    return render(
      <TableLayout
        topBar={<span>Top</span>}
        stage={<div>Stage</div>}
        dock={<span>Dock</span>}
        book={<button>Inside</button>}
        bookLabel="Adventure module"
        bookWidth={props.width ?? 520}
        defaultBookWidth={520}
        onBookWidthChange={props.onWidth ?? (() => {})}
        bookCovered={props.covered ?? false}
        onBookCoveredChange={() => {}}
        onBookClose={props.onClose ?? (() => {})}
      />,
    );
  }

  it('shows no pane and no splitter without a module, so a closed module changes nothing', () => {
    wide(1440);
    layout();
    expect(screen.queryByRole('complementary', { name: 'Adventure module' })).toBeNull();
    expect(screen.queryByRole('separator', { name: 'Resize the adventure module' })).toBeNull();
  });

  it('draws the pane at the stored width, with the splitter reporting it', () => {
    wide(1440);
    withBook({ width: 480 });
    expect(screen.getByRole('complementary', { name: 'Adventure module' })).toBeVisible();
    const bar = screen.getByRole('separator', { name: 'Resize the adventure module' });
    expect(bar).toHaveAttribute('aria-valuenow', '480');
    expect(bar).toHaveAttribute('aria-valuemin', '360');
  });

  it('holds a stored width that is too wide for the map at the widest that leaves the map its minimum', () => {
    wide(1280);
    withBook({ width: 900 });
    const bar = screen.getByRole('separator', { name: 'Resize the adventure module' });
    const max = Number(bar.getAttribute('aria-valuemax'));
    expect(Number(bar.getAttribute('aria-valuenow'))).toBe(max - 338);
  });

  it('covers the map with the whole room, keeps the map mounted, and says so to a screen reader', () => {
    wide(1440);
    withBook({ covered: true });
    const bar = screen.getByRole('separator', { name: 'Resize the adventure module' });
    expect(bar).toHaveAttribute('aria-valuetext', 'Map covered');
    expect(bar).toHaveAttribute('aria-valuenow', bar.getAttribute('aria-valuemax'));
    expect(screen.getByText('Stage')).toBeInTheDocument();
    expect(screen.getByRole('main', { hidden: true })).not.toBeVisible();
  });

  it('closes on Escape from inside the pane, and not on Escape from the map', async () => {
    wide(1440);
    const onClose = vi.fn();
    const user = userEvent.setup();
    withBook({ onClose });
    await user.click(screen.getByText('Stage'));
    await user.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
    screen.getByRole('button', { name: 'Inside' }).focus();
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps the stage’s live regions audible while the module covers the map', () => {
    wide(1440);
    const props = {
      topBar: <span>Top</span>,
      dock: <span>Dock</span>,
      book: <button>Inside</button>,
      bookLabel: 'Adventure module',
      bookWidth: 520,
      defaultBookWidth: 520,
      onBookWidthChange: () => {},
      onBookCoveredChange: () => {},
      onBookClose: () => {},
      stage: <StageLiveRegion>The party enters the crypt.</StageLiveRegion>,
    };
    const { rerender, container } = render(<TableLayout {...props} bookCovered={false} />);
    // With the map showing, the region stays in the stage.
    expect(screen.getByRole('main').contains(screen.getByText('The party enters the crypt.'))).toBe(true);
    rerender(<TableLayout {...props} bookCovered />);
    const region = screen.getByText('The party enters the crypt.');
    expect(region).toHaveAttribute('aria-live', 'polite');
    expect(screen.getByRole('main', { hidden: true }).contains(region)).toBe(false);
    expect(region.closest('[hidden]')).toBeNull();
    expect(container.querySelector('[data-stage-announcer]')?.contains(region)).toBe(true);
  });

  it('saves the width after a key press on the splitter', async () => {
    wide(1440);
    const onWidth = vi.fn();
    const user = userEvent.setup();
    withBook({ onWidth });
    screen.getByRole('separator', { name: 'Resize the adventure module' }).focus();
    await user.keyboard('{Home}');
    expect(onWidth).toHaveBeenLastCalledWith(360);
  });
});
