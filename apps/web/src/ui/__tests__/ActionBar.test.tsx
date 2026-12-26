import './cleanup';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Button } from '../components/Button';
import { ActionBar, ActionBarItem, ActionBarMenu } from '../layout/TableLayout';

function Bar({ onRest = () => {}, onTorch = () => {} }: { onRest?: () => void; onTorch?: () => void }) {
  return (
    <ActionBar aria-label="Party actions" status={<span>Wren is the caller</span>}>
      <ActionBarItem>
        <Button icon="search">Search</Button>
      </ActionBarItem>
      <ActionBarItem>
        <Button icon="rest" onClick={onRest}>
          Rest
        </Button>
      </ActionBarItem>
      <ActionBarMenu
        label="Light"
        icon="torch"
        items={[
          { label: 'Wren lights a torch', onSelect: onTorch },
          { label: 'Osric lights a lantern', onSelect: () => {} },
        ]}
      />
    </ActionBar>
  );
}

/**
 * Gives elements the sizes a browser would: 100 px for a button with its label, 40 px for a button showing only
 * its icon, 32 px for the overflow button, and `available` px for the row of actions.
 */
function fakeLayout(available: number) {
  const labelHidden = (item: HTMLElement) => {
    const density = item.closest('[data-density]')?.getAttribute('data-density');
    if (item.hasAttribute('data-brief-label') && item.closest('[data-no-brief]')) return true;
    const keeps = item.hasAttribute('data-keep-label') || item.hasAttribute('data-brief-label');
    return density === 'icons' || (density === 'compact' && !keeps);
  };
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(() => [{}] as unknown as DOMRectList);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.getAttribute('role') === 'toolbar' ? available : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const width = this.hasAttribute('data-action-bar-more') ? 32 : labelHidden(this) ? 40 : 100;
    return { width, height: 28, x: 0, y: 0, top: 0, left: 0, right: width, bottom: 28, toJSON: () => ({}) };
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ActionBarMenu', () => {
  it('joins the bar arrow-key navigation and opens its menu', async () => {
    const user = userEvent.setup();
    const onTorch = vi.fn();
    render(<Bar onTorch={onTorch} />);
    screen.getByRole('button', { name: 'Search' }).focus();
    await user.keyboard('{ArrowRight}{ArrowRight}');
    const light = screen.getByRole('button', { name: 'Light' });
    expect(light).toHaveFocus();
    expect(light).toHaveAttribute('aria-haspopup', 'menu');
    await user.keyboard('{Enter}');
    await user.click(screen.getByRole('menuitem', { name: 'Wren lights a torch' }));
    expect(onTorch).toHaveBeenCalledOnce();
  });
});

describe('ActionBar when room runs out', () => {
  it('shows every label when the actions fit', () => {
    fakeLayout(400);
    render(<Bar />);
    expect(screen.getByRole('toolbar')).not.toHaveAttribute('data-density');
    expect(screen.getByRole('button', { name: 'More actions' })).not.toHaveAttribute('data-active');
  });

  it('hides the labels first, and each button keeps its name', () => {
    fakeLayout(200);
    render(<Bar />);
    expect(screen.getByRole('toolbar')).toHaveAttribute('data-density', 'compact');
    expect(screen.getByRole('button', { name: 'Rest' })).not.toHaveAttribute('data-overflowed');
    expect(screen.getByRole('button', { name: 'More actions' })).not.toHaveAttribute('data-active');
  });

  it('moves the last actions into the "More actions" menu, which presses them', async () => {
    fakeLayout(100);
    const user = userEvent.setup();
    const onRest = vi.fn();
    const onTorch = vi.fn();
    render(<Bar onRest={onRest} onTorch={onTorch} />);
    const toolbar = screen.getByRole('toolbar');
    expect(within(toolbar).getByRole('button', { name: 'Search' })).not.toHaveAttribute('data-overflowed');
    expect(screen.getByText('Rest').closest('button')).toHaveAttribute('data-overflowed');
    expect(screen.getByText('Light').closest('button')).toHaveAttribute('data-overflowed');

    const more = screen.getByRole('button', { name: 'More actions' });
    expect(more).toHaveAttribute('data-active');
    await user.click(more);
    await user.click(screen.getByRole('menuitem', { name: 'Rest' }));
    await waitFor(() => expect(onRest).toHaveBeenCalledOnce());

    // The menu appears as a submenu, with its own entries.
    await user.click(more);
    screen.getByRole('menuitem', { name: 'Light' }).focus();
    await user.keyboard('{ArrowRight}');
    const torch = await screen.findByRole('menuitem', { name: 'Wren lights a torch' });
    await waitFor(() => expect(torch).toHaveFocus());
    await user.keyboard('{Enter}');
    expect(onTorch).toHaveBeenCalledOnce();
  });
});

describe('a press that ends on an entry of a menu in the bar', () => {
  /** A bar that shows Search and **More actions**, beside a button that isn't in it. */
  function show(available = 100) {
    fakeLayout(available);
    const onRest = vi.fn();
    const onTorch = vi.fn();
    render(
      <>
        <button type="button">Elsewhere</button>
        <Bar onRest={onRest} onTorch={onTorch} />
      </>,
    );
    return { onRest, onTorch, user: userEvent.setup() };
  }
  const settled = () => new Promise((done) => setTimeout(done, 20));
  const mouse = { button: 0, ctrlKey: false, pointerType: 'mouse' };

  it('chooses nothing in "More actions" when it began outside the menu', async () => {
    const { user, onRest, onTorch } = show();
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Elsewhere' }), mouse);
    screen.getByRole('button', { name: 'More actions' }).focus();
    await user.keyboard('{Enter}');
    fireEvent.pointerUp(await screen.findByRole('menuitem', { name: 'Rest' }), mouse);
    await settled();
    expect(onRest).not.toHaveBeenCalled();
    // Nor in a submenu.
    screen.getByRole('menuitem', { name: 'Light' }).focus();
    await user.keyboard('{ArrowRight}');
    fireEvent.pointerUp(await screen.findByRole('menuitem', { name: 'Wren lights a torch' }), mouse);
    expect(onTorch).not.toHaveBeenCalled();
    // The next press on the entry chooses it.
    await user.click(screen.getByRole('menuitem', { name: 'Wren lights a torch' }));
    expect(onTorch).toHaveBeenCalledOnce();
  });

  it('chooses the entry when it began on the button of the menu', async () => {
    const { onRest } = show();
    fireEvent.pointerDown(screen.getByRole('button', { name: 'More actions' }), mouse);
    fireEvent.pointerUp(await screen.findByRole('menuitem', { name: 'Rest' }), mouse);
    await waitFor(() => expect(onRest).toHaveBeenCalledOnce());
  });

  it('takes only the release of the pointer that went down on the button, or in the menu', async () => {
    const { onRest } = show();
    const finger = { button: 0, ctrlKey: false, pointerType: 'touch', pointerId: 2 };
    const held = { ...mouse, pointerId: 1 };
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Elsewhere' }), held);
    // A finger opens the menu while the mouse button is down.
    const more = screen.getByRole('button', { name: 'More actions' });
    fireEvent.pointerDown(more, finger);
    fireEvent.pointerUp(more, finger);
    fireEvent.click(more);
    const rest = await screen.findByRole('menuitem', { name: 'Rest' });
    fireEvent.pointerUp(rest, held);
    await settled();
    expect(onRest).not.toHaveBeenCalled();
    // Nor when the finger is down in the menu.
    fireEvent.pointerDown(screen.getByRole('menuitem', { name: 'Light' }), finger);
    fireEvent.pointerUp(rest, held);
    await settled();
    expect(onRest).not.toHaveBeenCalled();
    fireEvent.pointerUp(rest, finger);
    await waitFor(() => expect(onRest).toHaveBeenCalledOnce());
  });

  it("does the same in a menu of the bar's own", async () => {
    const { user, onTorch } = show(400);
    const light = screen.getByRole('button', { name: 'Light' });
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Elsewhere' }), mouse);
    light.focus();
    await user.keyboard('{Enter}');
    fireEvent.pointerUp(await screen.findByRole('menuitem', { name: 'Wren lights a torch' }), mouse);
    expect(onTorch).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    fireEvent.pointerDown(light, mouse);
    fireEvent.pointerUp(await screen.findByRole('menuitem', { name: 'Wren lights a torch' }), mouse);
    expect(onTorch).toHaveBeenCalledOnce();
  });
});

describe('an action that keeps its label', () => {
  /** Search, **Declare all**, and Rest, with the label of the second kept. */
  function show(available: number) {
    fakeLayout(available);
    render(
      <ActionBar aria-label="Party actions">
        <ActionBarItem>
          <Button icon="search">Search</Button>
        </ActionBarItem>
        <ActionBarItem keepLabel>
          <Button icon="check">Declare all</Button>
        </ActionBarItem>
        <ActionBarItem>
          <Button icon="rest">Rest</Button>
        </ActionBarItem>
      </ActionBar>,
    );
    const overflowed = (name: string) =>
      screen.getByText(name).closest('button')?.hasAttribute('data-overflowed');
    return {
      density: screen.getByRole('toolbar').getAttribute('data-density'),
      overflowed: ['Search', 'Declare all', 'Rest'].filter(overflowed),
    };
  }

  it('keeps it while the other labels hide', () => {
    // 40 for Search, 100 for Declare all, and 40 for Rest.
    expect(show(200)).toEqual({ density: 'compact', overflowed: [] });
  });

  it('keeps it while the other actions move into the menu, from the end', () => {
    // 40 for Search, 100 for Declare all, and 32 for More.
    expect(show(175)).toEqual({ density: 'compact', overflowed: ['Rest'] });
    screen.getByRole('toolbar').remove();
    expect(show(140)).toEqual({ density: 'compact', overflowed: ['Search', 'Rest'] });
  });

  it('loses it when it has no room beside the menu, and the other actions come back', () => {
    expect(show(120)).toEqual({ density: 'icons', overflowed: [] });
  });
});

describe('an action with a short label', () => {
  function show(available: number) {
    fakeLayout(available);
    const { container } = render(
      <ActionBar aria-label="Party actions">
        <ActionBarItem shortLabel="Actions">
          <Button icon="chevron-down">Actions for Flarg</Button>
        </ActionBarItem>
        <ActionBarItem>
          <Button icon="rest">Rest</Button>
        </ActionBarItem>
        <ActionBarItem keepLabel>
          <Button icon="check">Declare all</Button>
        </ActionBarItem>
      </ActionBar>,
    );
    return container;
  }

  it('goes as late as one that keeps its label, and is named by the long label', () => {
    // 100 for each of the two that stay, and 32 for More.
    show(235);
    const button = screen.getByRole('button', { name: 'Actions for Flarg' });
    expect(button).not.toHaveAttribute('data-overflowed');
    expect(button).toHaveTextContent('Actions');
    expect(screen.getByText('Rest').closest('button')).toHaveAttribute('data-overflowed');
  });

  it('is listed by the long label in the overflow menu', async () => {
    // Even the icons don't all fit, so the last actions move into the menu.
    show(40);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'More actions' }));
    const names = screen.getAllByRole('menuitem').map((item) => item.textContent);
    expect(names).toContain('Actions for Flarg');
  });
});

describe('an action with a brief label', () => {
  function show(available: number) {
    fakeLayout(available);
    render(
      <ActionBar aria-label="Party actions">
        <ActionBarItem briefLabel="Hold">
          <Button icon="refresh">Declare for Wren: Hold</Button>
        </ActionBarItem>
        <ActionBarItem keepLabel>
          <Button icon="check">Declare all</Button>
        </ActionBarItem>
        <ActionBarItem>
          <Button icon="play">Resolve round</Button>
        </ActionBarItem>
      </ActionBar>,
    );
    const toolbar = screen.getByRole('toolbar');
    return {
      density: toolbar.getAttribute('data-density'),
      brief: !toolbar.hasAttribute('data-no-brief'),
      overflowed: toolbar.querySelectorAll('[data-overflowed]').length,
    };
  }

  it('shows it while every button fits beside it, and keeps the long label as its name', () => {
    // 100 for Hold, 100 for Declare all, and 40 for Resolve round.
    expect(show(245)).toEqual({ density: 'compact', brief: true, overflowed: 0 });
    expect(screen.getByRole('button', { name: 'Declare for Wren: Hold' })).toHaveTextContent('Hold');
  });

  it('drops it before another button loses its label or its place', () => {
    // 40 for the icon, 100 for Declare all, and 40 for Resolve round.
    expect(show(190)).toEqual({ density: 'compact', brief: false, overflowed: 0 });
  });
});

describe('focus after an act', () => {
  function Bar({ onPick = () => {} }: { onPick?: () => void }) {
    return (
      <>
        <button type="button" data-map="">
          Map
        </button>
        <ActionBar
          aria-label="Party actions"
          afterAct={() => document.querySelector<HTMLElement>('[data-map]')}
        >
          <ActionBarMenu
            label="Search"
            items={[
              { type: 'submenu', label: 'Traps', items: [{ label: 'Wren', onSelect: onPick }] },
              { label: 'Doors', onSelect: onPick },
            ]}
          />
          <ActionBarItem>
            <Button>Climb</Button>
          </ActionBarItem>
        </ActionBar>
      </>
    );
  }
  const search = () => screen.getByRole('button', { name: 'Search' });
  const map = () => screen.getByRole('button', { name: 'Map' });

  it('goes to the place the bar names after a choice, in a submenu too, and after a press', async () => {
    const onPick = vi.fn();
    const user = userEvent.setup();
    render(<Bar onPick={onPick} />);
    search().focus();
    await user.keyboard('{Enter}');
    await user.click(await screen.findByRole('menuitem', { name: 'Doors' }));
    await waitFor(() => expect(map()).toHaveFocus());
    search().focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Traps' })).toHaveFocus());
    await user.keyboard('{ArrowRight}');
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Wren' })).toHaveFocus());
    await user.keyboard('{Enter}');
    await waitFor(() => expect(map()).toHaveFocus());
    expect(onPick).toHaveBeenCalledTimes(2);
    await user.click(screen.getByRole('button', { name: 'Climb' }));
    await waitFor(() => expect(map()).toHaveFocus());
  });

  it('goes back to the button from Escape in the menu, and to the place from Escape on the button', async () => {
    const user = userEvent.setup();
    render(<Bar />);
    search().focus();
    await user.keyboard('{Enter}');
    await screen.findByRole('menuitem', { name: 'Doors' });
    await user.keyboard('{Escape}');
    await waitFor(() => expect(search()).toHaveFocus());
    await user.keyboard('{Escape}');
    expect(map()).toHaveFocus();
  });
});
