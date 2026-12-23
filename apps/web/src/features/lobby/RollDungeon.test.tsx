import { BxvttProblemError } from '@bxvtt/shared/client';
import type { AdventureListing, Health, RolledDungeon } from '@bxvtt/shared/protocol';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { readHostKey } from '@/features/adventures/hostKey';
import { RollDungeonDialog } from './RollDungeon';

const SIZES = [
  { size: 'small', level_count: 1, layout: { room_count: 13 } },
  { size: 'medium', level_count: 2, layout: { room_count: 17 } },
  { size: 'large', level_count: 3, layout: { room_count: 21 } },
];

/** The roll dialog, open, with an API whose roll never answers unless a test stubs it. */
function renderDialog() {
  const api = createFakeApi();
  api.rules.mockImplementation((path: string) =>
    Promise.resolve(path === 'adventure-sizes' ? { items: SIZES } : { settings: [] }),
  );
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

  it('steps the level, and rolls nothing, when Enter lands on a step button', async () => {
    const { user, api, dialog } = renderDialog();
    await user.type(within(dialog).getByRole('textbox', { name: /^Town/ }), 'Hollin');
    await user.click(within(dialog).getByRole('button', { name: 'Show more' }));
    within(dialog)
      .getByRole('button', { name: /^Increase Dungeon level/ })
      .focus();
    await user.keyboard('{Enter}');
    expect(within(dialog).getByRole('spinbutton', { name: /^Dungeon level/ })).toHaveDisplayValue('2');
    expect(api.rollDungeon).not.toHaveBeenCalled();
  });

  it('leaves focus where the referee moved it while the refused roll was on its way', async () => {
    const { user, api, dialog } = renderDialog();
    let refuse: (error: Error) => void = () => undefined;
    api.rollDungeon.mockReturnValue(new Promise((_, reject) => (refuse = reject)));
    const town = within(dialog).getByRole('textbox', { name: /^Town/ });
    await user.type(town, 'Hollin');
    await user.click(within(dialog).getByRole('button', { name: /^Roll and read/ }));
    await user.click(town);
    refuse(new Error('refused'));
    expect(await within(dialog).findByText("The dungeon couldn't be rolled")).toBeInTheDocument();
    expect(town).toHaveFocus();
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

describe('adding a dungeon that the referee read', () => {
  const rolled: RolledDungeon = {
    document: { kind: 'adventure', payload: { name: 'The Vault', dungeons: [] } },
    stocking: { setting: { id: 'crypt', name: 'Crypt' }, dungeon_id: 'vault', levels: [] },
    seal: 'sealed',
  };
  const refusal = (reason: string) =>
    new BxvttProblemError({
      type: 'about:blank',
      title: '',
      status: 403,
      code: 'host_key_required',
      detail: '',
      reason,
    });

  async function rollAndAdd(prepare: (api: ReturnType<typeof renderDialog>['api']) => void) {
    localStorage.clear();
    // jsdom has no layout, so its elements can't scroll.
    Element.prototype.scrollTo ??= () => undefined;
    const rendered = renderDialog();
    const { api, user, dialog } = rendered;
    api.health.mockResolvedValue({ status: 'ok', host_key_required: true } as Health);
    api.rollDungeon.mockResolvedValue(rolled);
    prepare(api);
    await user.type(within(dialog).getByRole('textbox', { name: /^Town/ }), 'Hollin');
    await user.click(within(dialog).getByRole('button', { name: /^Roll and read/ }));
    await user.click(await screen.findByRole('button', { name: 'Add to table' }));
    return rendered;
  }

  it('asks for no host key while the server knows the dungeon', async () => {
    const { api } = await rollAndAdd((fake) =>
      fake.addRolledDungeon.mockResolvedValue({ id: 'adv_1' } as AdventureListing),
    );
    await waitFor(() => expect(api.addRolledDungeon).toHaveBeenCalledWith('table-1', rolled, undefined));
    expect(screen.queryByRole('dialog', { name: 'Host key' })).toBeNull();
  });

  it('asks for the host key when the server wants it, says why a wrong one fails, and sends the right one', async () => {
    const { api, user } = await rollAndAdd((fake) =>
      fake.addRolledDungeon.mockImplementation((_table, _rolled, key) =>
        key === 'right'
          ? Promise.resolve({ id: 'adv_1' } as AdventureListing)
          : Promise.reject(refusal(key === undefined ? 'key_missing' : 'key_wrong')),
      ),
    );
    const ask = await screen.findByRole('dialog', { name: 'Host key' });
    await user.type(within(ask).getByLabelText('Host key'), 'wrong{Enter}');
    expect(
      await within(ask).findByText("That host key isn't right. Check it with the server host."),
    ).toBeInTheDocument();
    expect(readHostKey()).toBeNull();
    await user.clear(within(ask).getByLabelText('Host key'));
    await user.type(within(ask).getByLabelText('Host key'), 'right{Enter}');
    await waitFor(() => expect(api.addRolledDungeon).toHaveBeenLastCalledWith('table-1', rolled, 'right'));
    await waitFor(() => expect(readHostKey()).toBe('right'));
    localStorage.clear();
  });

  it('gives focus back to Add to table when the referee cancels the host key', async () => {
    const { user } = await rollAndAdd((fake) =>
      fake.addRolledDungeon.mockRejectedValue(refusal('key_missing')),
    );
    const ask = await screen.findByRole('dialog', { name: 'Host key' });
    await user.click(within(ask).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add to table' })).toHaveFocus());
  });
});

describe('the size of a rolled dungeon', () => {
  it('says how many levels and rooms the chosen size has, and follows the choice', async () => {
    const { user, dialog } = renderDialog();
    await user.click(within(dialog).getByRole('button', { name: 'Show more' }));
    const sizes = within(dialog).getByRole('radiogroup', { name: 'Size' });
    await waitFor(() => expect(sizes).toHaveAccessibleDescription('1 level, 13 rooms'));
    await user.click(within(sizes).getByRole('radio', { name: 'Medium' }));
    expect(sizes).toHaveAccessibleDescription('2 levels, 17 rooms each');
  });
});
