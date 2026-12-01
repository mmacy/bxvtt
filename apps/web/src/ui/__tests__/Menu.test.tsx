import './cleanup';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Button } from '../components/Button';
import { DropdownMenu, type MenuEntry } from '../components/Menu';

function radios(checked: string | null, onSelect: (label: string) => void): MenuEntry[] {
  const radio = (label: string, ariaLabel?: string): MenuEntry => ({
    type: 'radio',
    label,
    checked: checked === label,
    onSelect: () => onSelect(label),
    ...(ariaLabel ? { ariaLabel } : {}),
  });
  return [
    radio('Any goblin'),
    { type: 'separator' },
    { type: 'label', label: 'Standing' },
    radio('Goblin 1'),
    radio('Goblin 2'),
    { type: 'label', label: 'Helpless' },
    radio('Goblin 3', 'Goblin 3, helpless'),
  ];
}

describe('DropdownMenu radio entries', () => {
  it('lists radio entries in one group, with the checked one marked and each named', async () => {
    const user = userEvent.setup();
    render(<DropdownMenu trigger={<Button>One goblin</Button>} items={radios('Goblin 2', () => {})} />);
    await user.click(screen.getByRole('button', { name: 'One goblin' }));
    const entries = await screen.findAllByRole('menuitemradio');
    expect(entries.map((entry) => entry.getAttribute('aria-checked'))).toEqual([
      'false',
      'false',
      'true',
      'false',
    ]);
    expect(screen.getByRole('menuitemradio', { name: 'Goblin 3, helpless' })).toBeInTheDocument();
    expect(screen.getAllByRole('group')).toHaveLength(1);
    expect(screen.getByText('Standing')).toBeInTheDocument();
  });

  it('calls the chosen entry and closes', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<DropdownMenu trigger={<Button>One goblin</Button>} items={radios(null, onSelect)} />);
    await user.click(screen.getByRole('button', { name: 'One goblin' }));
    await user.click(await screen.findByRole('menuitemradio', { name: 'Goblin 1' }));
    expect(onSelect).toHaveBeenCalledWith('Goblin 1');
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('opens from the keyboard on the checked entry, or on the first entry when none is checked', async () => {
    const user = userEvent.setup();
    const { unmount } = render(
      <DropdownMenu trigger={<Button>One goblin</Button>} items={radios('Goblin 3', () => {})} />,
    );
    screen.getByRole('button', { name: 'One goblin' }).focus();
    await user.keyboard('{Enter}');
    await waitFor(() =>
      expect(screen.getByRole('menuitemradio', { name: 'Goblin 3, helpless' })).toHaveFocus(),
    );
    unmount();

    render(<DropdownMenu trigger={<Button>One goblin</Button>} items={radios(null, () => {})} />);
    screen.getByRole('button', { name: 'One goblin' }).focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(screen.getByRole('menuitemradio', { name: 'Any goblin' })).toHaveFocus());
  });

  it('names a plain item by its ariaLabel', async () => {
    const user = userEvent.setup();
    render(
      <DropdownMenu
        trigger={<Button>Actions</Button>}
        items={[{ label: 'Goblin 4', ariaLabel: 'Goblin 4, fallen', onSelect: () => {} }]}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Actions' }));
    expect(await screen.findByRole('menuitem', { name: 'Goblin 4, fallen' })).toBeInTheDocument();
  });
});
