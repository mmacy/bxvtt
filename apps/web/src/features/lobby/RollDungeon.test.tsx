import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { RollDungeonDialog } from './RollDungeon';

/** The roll dialog, open, with an API whose roll never answers unless a test stubs it. */
function renderDialog() {
  const api = createFakeApi();
  api.rules.mockResolvedValue({ settings: [] });
  api.rollDungeon.mockReturnValue(new Promise(() => undefined));
  const rendered = renderWithTable(
    <RollDungeonDialog tableId="table-1" open onOpenChange={vi.fn()} onAdded={vi.fn()} />,
    { api },
  );
  const dialog = screen.getByRole('dialog', { name: 'Roll a dungeon' });
  return { ...rendered, api, dialog };
}

describe('the roll form from the keyboard', () => {
  it('moves focus to the size control when Show more opens the fields', async () => {
    const { user, dialog } = renderDialog();
    await user.click(within(dialog).getByRole('button', { name: 'Show more' }));
    expect(within(dialog).getByRole('radio', { name: 'Small' })).toHaveFocus();
  });

  it('rolls with the typed level when the referee presses Enter in Dungeon level', async () => {
    const { user, api, dialog } = renderDialog();
    await user.type(within(dialog).getByRole('textbox', { name: /^Town/ }), 'Hollin');
    await user.click(within(dialog).getByRole('button', { name: 'Show more' }));
    const level = within(dialog).getByRole('spinbutton', { name: /^Dungeon level/ });
    await user.clear(level);
    await user.type(level, '3{Enter}');
    await waitFor(() =>
      expect(api.rollDungeon).toHaveBeenCalledWith(
        'table-1',
        expect.objectContaining({ town: 'Hollin', top_level: 3, unread: false }),
      ),
    );
  });

  it('keeps focus on the pressed button when the roll is refused', async () => {
    const { user, api, dialog } = renderDialog();
    let refuse: (error: Error) => void = () => undefined;
    api.rollDungeon.mockReturnValue(new Promise((_, reject) => (refuse = reject)));
    await user.type(within(dialog).getByRole('textbox', { name: /^Town/ }), 'Hollin');
    const roll = within(dialog).getByRole('button', { name: /^Roll and read/ });
    await user.click(roll);
    // A browser drops focus from the button while the request disables it, and the dialog takes it. The test does
    // what the browser does.
    dialog.focus();
    expect(roll).not.toHaveFocus();
    refuse(new Error('refused'));
    await waitFor(() => expect(roll).toHaveFocus());
  });
});
