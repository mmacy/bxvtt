import { act, fireEvent, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { Button, DropdownMenu } from '@/ui';
import { TurnControls } from './turnControls';

/** The click that a browser makes when a finger lifts, on whatever is under it by then. */
function tapClick(target: HTMLElement) {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 });
  Object.defineProperty(event, 'pointerType', { value: 'touch' });
  act(() => void target.dispatchEvent(event));
}

const render = (ui: ReactElement) =>
  renderWithTable(ui, { snapshot: fixtureSnapshot('tactical-round', 'player') });

/** An open menu of a turn, whose entries stand elsewhere on the page. */
function openMenu() {
  const chosen = vi.fn();
  const { container } = render(
    <TurnControls>
      <DropdownMenu open trigger={<Button>Attack</Button>} items={[{ label: 'Sword', onSelect: chosen }]} />
    </TurnControls>,
  );
  const entry = screen.getByRole('menuitem', { name: 'Sword' });
  expect(container).not.toContainElement(entry);
  return { chosen, entry };
}

describe("a menu of a turn's controls", () => {
  it('takes a tap on an entry', () => {
    const { chosen, entry } = openMenu();
    fireEvent.pointerDown(entry, { pointerType: 'touch' });
    tapClick(entry);
    expect(chosen).toHaveBeenCalledOnce();
  });

  it('drops the click of a finger that went down before the menu was there', () => {
    const { chosen, entry } = openMenu();
    tapClick(entry);
    expect(chosen).not.toHaveBeenCalled();
  });

  it('drops the release of a press that began elsewhere', () => {
    const { chosen, entry } = openMenu();
    fireEvent.pointerUp(entry);
    expect(chosen).not.toHaveBeenCalled();
  });

  it('takes a press on its own button that ends on an entry', () => {
    const chosen = vi.fn();
    render(
      <TurnControls>
        <DropdownMenu trigger={<Button>Attack</Button>} items={[{ label: 'Sword', onSelect: chosen }]} />
      </TurnControls>,
    );
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Attack' }), { button: 0, ctrlKey: false });
    fireEvent.pointerUp(screen.getByRole('menuitem', { name: 'Sword' }));
    expect(chosen).toHaveBeenCalledOnce();
  });

  it('takes Enter, and drops the repeats of one that is held', () => {
    const { chosen, entry } = openMenu();
    entry.focus();
    fireEvent.keyDown(entry, { key: 'Enter', repeat: true });
    expect(chosen).not.toHaveBeenCalled();
    fireEvent.keyDown(entry, { key: 'Enter' });
    expect(chosen).toHaveBeenCalledOnce();
  });
});

describe("a button of a turn's controls", () => {
  function endTurn() {
    const onClick = vi.fn();
    const { store } = render(
      <TurnControls>
        <Button onClick={onClick}>End turn</Button>
      </TurnControls>,
    );
    const moveOn = () =>
      act(() =>
        store.setState(({ game }) =>
          game === null ? {} : { game: { ...game, revision: game.revision + 1 } },
        ),
      );
    return { onClick, moveOn, button: screen.getByRole('button', { name: 'End turn' }) };
  }

  it('drops the click of a press that began before the game moved on, and takes the next one', () => {
    const { onClick, moveOn, button } = endTurn();
    fireEvent.pointerDown(button, { pointerType: 'mouse' });
    moveOn();
    tapClick(button);
    expect(onClick).not.toHaveBeenCalled();
    fireEvent.pointerDown(button, { pointerType: 'mouse' });
    tapClick(button);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('drops the click of a Space that went down before the game moved on, or somewhere else', () => {
    const { moveOn, button } = endTurn();
    // The browser clicks the button as Space lifts, unless the event is stopped.
    const lift = () => fireEvent.keyUp(button, { key: ' ' });
    fireEvent.keyDown(button, { key: ' ' });
    moveOn();
    fireEvent.keyDown(button, { key: ' ', repeat: true });
    expect(lift()).toBe(false);
    expect(lift()).toBe(false);
    fireEvent.keyDown(button, { key: ' ' });
    expect(lift()).toBe(true);
  });

  it('takes a click with no press behind it', () => {
    const { onClick, moveOn, button } = endTurn();
    fireEvent.pointerDown(button, { pointerType: 'mouse' });
    moveOn();
    fireEvent.click(button, { detail: 0 });
    expect(onClick).toHaveBeenCalledOnce();
  });
});
