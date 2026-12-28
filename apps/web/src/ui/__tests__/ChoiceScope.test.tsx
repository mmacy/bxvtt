import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Button, ChoiceScope, ConfirmDialog, Dialog, Drawer, DropdownMenu, Popover } from '..';

const trigger = <button type="button">Open</button>;

function open(ui: ReactElement, first: string | null = 'game 1') {
  const about = (game: string | null) => <ChoiceScope value={game}>{ui}</ChoiceScope>;
  const { rerender } = render(about(first));
  return { change: (game: string | null) => rerender(about(game)) };
}

describe('a window about a game', () => {
  it.each([
    ['dialog', 'dialog', <Dialog key="d" trigger={trigger} title="Give" />],
    ['drawer', 'dialog', <Drawer key="w" trigger={trigger} title="Sheet" />],
    ['popover', 'dialog', <Popover key="p" trigger={trigger} title="Morale" children="Score" />],
    ['menu', 'menu', <DropdownMenu key="m" trigger={trigger} items={[{ label: 'Leave in town' }]} />],
    [
      'confirmation',
      'alertdialog',
      <ConfirmDialog key="c" trigger={trigger} title="Leave?" confirmLabel="Leave" onConfirm={() => {}} />,
    ],
  ])('closes when the game changes: a %s', async (_kind, role, ui) => {
    const { change } = open(ui);
    await userEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(await screen.findByRole(role)).toBeVisible();
    change('game 1');
    expect(screen.getByRole(role)).toBeVisible();
    change('game 2');
    expect(screen.queryByRole(role)).toBeNull();
  });

  it('tells its owner, and confirms nothing', () => {
    const onOpenChange = vi.fn();
    const onConfirm = vi.fn();
    const { change } = open(
      <ConfirmDialog
        open
        onOpenChange={onOpenChange}
        title="Leave?"
        confirmLabel="Leave"
        onConfirm={onConfirm}
      />,
    );
    change('game 2');
    expect(onOpenChange.mock.calls).toEqual([[false]]);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('stays when it holds no choice, and when the first game begins', () => {
    const onOpenChange = vi.fn();
    const reference = open(<Dialog open stays onOpenChange={onOpenChange} title="Rules" />);
    reference.change('game 2');
    const early = open(<Dialog open onOpenChange={onOpenChange} title="Give" />, null);
    early.change('game 1');
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});

describe('a press that is held while the game changes', () => {
  /** A button that stays on the page as the game changes. */
  function held() {
    const onClick = vi.fn();
    const onPointerCancel = vi.fn();
    const { change } = open(
      <Button onClick={onClick} onPointerCancel={onPointerCancel}>
        Leave dungeon
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Leave dungeon' });
    const lift = () => {
      fireEvent.pointerUp(button, { pointerId: 1 });
      fireEvent.click(button, { detail: 1 });
    };
    return { button, change, lift, onClick, onPointerCancel };
  }

  it('ends without a click, and the next press works', () => {
    const { button, change, lift, onClick, onPointerCancel } = held();
    fireEvent.pointerDown(button, { pointerId: 1 });
    change('game 2');
    expect(onPointerCancel).toHaveBeenCalledOnce();
    lift();
    expect(onClick).not.toHaveBeenCalled();
    fireEvent.pointerDown(button, { pointerId: 1 });
    lift();
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('ends between the lift of a finger and its click', () => {
    const { button, change, onClick, onPointerCancel } = held();
    fireEvent.pointerDown(button, { pointerId: 7, pointerType: 'touch' });
    fireEvent.pointerUp(button, { pointerId: 7, pointerType: 'touch' });
    change('game 2');
    fireEvent.click(button, { detail: 1 });
    expect(onClick).not.toHaveBeenCalled();
    expect(onPointerCancel).not.toHaveBeenCalled();
    fireEvent.pointerDown(button, { pointerId: 8, pointerType: 'touch' });
    fireEvent.pointerUp(button, { pointerId: 8, pointerType: 'touch' });
    fireEvent.click(button, { detail: 1 });
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('goes on while the game is the same', () => {
    const { button, change, lift, onClick } = held();
    fireEvent.pointerDown(button, { pointerId: 1 });
    change('game 1');
    lift();
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('clicks nothing with a held key, and takes a click with no press behind it', () => {
    const { button, change, onClick } = held();
    fireEvent.keyDown(button, { key: ' ' });
    fireEvent.keyDown(button, { key: 'Enter' });
    change('game 2');
    // The browser makes the click of a key unless its event is stopped.
    expect(fireEvent.keyUp(button, { key: ' ' })).toBe(false);
    expect(fireEvent.keyDown(button, { key: 'Enter', repeat: true })).toBe(false);
    fireEvent.keyUp(button, { key: 'Enter' });
    expect(fireEvent.keyDown(button, { key: 'Enter' })).toBe(true);
    fireEvent.click(button, { detail: 0 });
    expect(onClick).toHaveBeenCalledOnce();
  });

  it.each([' ', 'Enter'])('ends the press of %j when the window loses focus, until a new press', (key) => {
    const { button, change, onClick } = held();
    fireEvent.keyDown(button, { key });
    fireEvent.blur(window);
    change('game 2');
    fireEvent.focus(window);
    expect(fireEvent.keyDown(button, { key, repeat: true })).toBe(false);
    expect(fireEvent.keyDown(button, { key, repeat: true })).toBe(false);
    expect(fireEvent.keyUp(button, { key })).toBe(key !== ' ');
    expect(fireEvent.keyDown(button, { key })).toBe(true);
    expect(fireEvent.keyDown(button, { key, repeat: true })).toBe(true);
    expect(fireEvent.keyUp(button, { key })).toBe(true);
    // The key comes up in the other window, so the page never hears it.
    fireEvent.keyDown(button, { key });
    fireEvent.blur(window);
    fireEvent.click(button, { detail: 0 });
    expect(onClick).toHaveBeenCalledOnce();
    expect(fireEvent.keyDown(button, { key })).toBe(true);
    expect(fireEvent.keyUp(button, { key })).toBe(true);
  });

  it('takes a held key in the same game, and when only the focus inside the page moves', () => {
    const { button, change } = held();
    fireEvent.keyDown(button, { key: ' ' });
    fireEvent.blur(button);
    change('game 1');
    expect(fireEvent.keyDown(button, { key: ' ', repeat: true })).toBe(true);
    expect(fireEvent.keyUp(button, { key: ' ' })).toBe(true);
  });
});
