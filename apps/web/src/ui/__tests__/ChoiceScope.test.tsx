import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ChoiceScope, ConfirmDialog, Dialog, Drawer, DropdownMenu, Popover } from '..';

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
