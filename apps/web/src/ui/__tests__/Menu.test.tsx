import './cleanup';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Button } from '../components/Button';
import { DropdownMenu, gutterShift, type MenuEntry } from '../components/Menu';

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

describe('DropdownMenu checkbox entries with secondary text and marks', () => {
  const daylight = { icon: 'sun' as const, label: 'Daylight' };
  const unvisited = { icon: 'eye-off' as const, label: 'Unvisited' };

  it('names an item by its label, its secondary text, and each mark, each after a comma and a space', async () => {
    const user = userEvent.setup();
    render(
      <DropdownMenu
        trigger={<Button>Levels</Button>}
        items={[
          { type: 'label', label: 'The Old Saltworks' },
          {
            type: 'checkbox',
            label: 'Catacombs (party)',
            secondary: 'Level 2',
            checked: true,
            onCheckedChange: () => {},
            after: daylight,
          },
          {
            type: 'checkbox',
            label: 'Catacombs',
            secondary: 'Level 3',
            checked: false,
            onCheckedChange: () => {},
            after: [daylight, unvisited],
          },
          { type: 'checkbox', label: 'Level 1', checked: false, onCheckedChange: () => {} },
        ]}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Levels' }));
    // A string name matches the whole accessible name, so a missing comma or space fails.
    for (const name of [
      'Catacombs (party), Level 2, Daylight',
      'Catacombs, Level 3, Daylight, Unvisited',
      'Level 1',
    ]) {
      expect(await screen.findByRole('menuitemcheckbox', { name })).toBeInTheDocument();
    }
    expect(screen.getByText('Level 3')).toBeInTheDocument();
    expect(screen.getAllByRole('img', { name: 'Unvisited' })).toHaveLength(1);
  });

  it('keeps the secondary text and the marks on an item that can’t be changed', async () => {
    const user = userEvent.setup();
    render(
      <DropdownMenu
        trigger={<Button>Levels</Button>}
        items={[
          {
            type: 'checkbox',
            label: 'Catacombs',
            secondary: 'Level 3',
            checked: false,
            onCheckedChange: () => {},
            after: unvisited,
            disabled: true,
            disabledReason: 'The party is in a fight.',
          },
        ]}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Levels' }));
    const item = await screen.findByRole('menuitemcheckbox', { name: 'Catacombs, Level 3, Unvisited' });
    expect(item).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByText('Level 3')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Unvisited' })).toBeInTheDocument();
  });
});

describe('DropdownMenu item descriptions', () => {
  it('shows a description under the label as the item’s accessible description, and chooses the item', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <DropdownMenu
        trigger={<Button>Ready an item</Button>}
        items={[
          { label: 'Short bow', description: 'Puts away the shield.', onSelect },
          { label: 'Torch', description: null, onSelect: () => {} },
        ]}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Ready an item' }));
    const bow = await screen.findByRole('menuitem', { name: 'Short bow' });
    expect(bow).toHaveAccessibleDescription('Puts away the shield.');
    expect(screen.getByRole('menuitem', { name: 'Torch' })).not.toHaveAttribute('aria-describedby');
    await user.click(bow);
    expect(onSelect).toHaveBeenCalledOnce();
  });

  it('puts the reason first and the description after it on an unavailable item', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <DropdownMenu
        trigger={<Button>Ready an item</Button>}
        items={[
          {
            label: 'Spear',
            description: 'Puts away the sword.',
            disabled: true,
            disabledReason: "Thieves can't wield a spear.",
            onSelect,
          },
        ]}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Ready an item' }));
    const spear = await screen.findByRole('menuitem', { name: 'Spear' });
    expect(spear).toHaveAttribute('aria-disabled', 'true');
    expect(spear).toHaveAccessibleDescription("Thieves can't wield a spear. Puts away the sword.");
    expect(spear).toHaveTextContent("SpearThieves can't wield a spear.Puts away the sword.");
    await user.click(spear);
    expect(onSelect).not.toHaveBeenCalled();
  });
});

describe('a menu whose items are all off', () => {
  const off = (label: string, disabledReason: string) => ({ label, disabled: true, disabledReason });

  it('says one reason once, at its head, to a screen reader too', async () => {
    const user = userEvent.setup();
    render(
      <DropdownMenu
        trigger={<Button>Use</Button>}
        items={[
          { ...off('Ring the bell', 'Sam is the caller.'), description: 'New' },
          { type: 'separator' },
          { ...off('Pay the toll', 'Sam is the caller.'), type: 'submenu', items: [] },
        ]}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Use' }));
    const items = await screen.findAllByRole('menuitem');
    expect(screen.getAllByText('Sam is the caller.')).toHaveLength(1);
    expect(items.map((item) => item.textContent)).toEqual(['Ring the bellNew', 'Pay the toll']);
    expect(items[0]).toHaveAccessibleDescription('Sam is the caller. New');
    expect(items[1]).toHaveAttribute('aria-disabled', 'true');
    expect(items[1]).toHaveAccessibleDescription('');
  });

  it.each([
    ['the reasons differ', [off('Ring', 'Sam is the caller.'), off('Pay', 'The purse is empty.')]],
    ['an item is on', [off('Ring', 'Sam is the caller.'), { label: 'Pay' }]],
    ['there is one item', [off('Ring', 'Sam is the caller.')]],
  ])('keeps each reason under its item when %s', async (_name, items) => {
    const user = userEvent.setup();
    render(<DropdownMenu trigger={<Button>Use</Button>} items={items} />);
    await user.click(screen.getByRole('button', { name: 'Use' }));
    expect(await screen.findByRole('menuitem', { name: 'Ring' })).toHaveTextContent('RingSam is the caller.');
  });
});

describe('gutterShift', () => {
  it('leaves a menu that keeps the gutter where it is', () => {
    expect(gutterShift(16, 200, 390, 16)).toBe(0);
    expect(gutterShift(174, 200, 390, 16)).toBe(0);
  });

  it('moves a menu that runs past the left edge in to the gutter, as a submenu opened to the left does at phone width', () => {
    expect(gutterShift(-98, 273, 390, 16)).toBe(114);
    expect(gutterShift(0, 200, 390, 16)).toBe(16);
  });

  it('moves a menu that runs past the right edge back to the gutter', () => {
    expect(gutterShift(200, 200, 390, 16)).toBe(-26);
  });

  it('keeps the left gutter of a menu too wide for both', () => {
    expect(gutterShift(-10, 380, 390, 16)).toBe(26);
  });
});

describe('a radio entry with a picture and text at its end', () => {
  const items: MenuEntry[] = [
    { type: 'label', label: 'Mirel takes orders from' },
    {
      type: 'radio',
      label: 'Wren',
      checked: true,
      onSelect: () => {},
      leading: <span>OS</span>,
      secondary: 'Sam',
    },
    { type: 'radio', label: 'Oswin', checked: false, onSelect: () => {}, leading: <span>WR</span> },
  ];

  it('names the entry by its label and the text, leaves the picture out, and names the group by the label', async () => {
    const user = userEvent.setup();
    render(<DropdownMenu trigger={<Button>Hand over</Button>} items={items} />);
    await user.click(screen.getByRole('button', { name: 'Hand over' }));
    expect(await screen.findByRole('menuitemradio', { name: 'Wren, Sam' })).toBeChecked();
    expect(screen.getByRole('menuitemradio', { name: 'Oswin' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Mirel takes orders from' })).toBeInTheDocument();
  });

  it('keeps the highlight on an entry with an ID when the entries move', async () => {
    const user = userEvent.setup();
    const chosen = vi.fn();
    const entry = (label: string): MenuEntry => ({
      type: 'radio',
      id: label,
      label,
      checked: label === 'Wren',
      onSelect: () => chosen(label),
    });
    const menu = (labels: string[]) => (
      <DropdownMenu trigger={<Button>Hand over</Button>} items={labels.map(entry)} />
    );
    const { rerender } = render(menu(['Wren', 'Oswin', 'Pim']));
    await user.click(screen.getByRole('button', { name: 'Hand over' }));
    await waitFor(() => expect(screen.getByRole('menuitemradio', { name: 'Wren' })).toHaveFocus());
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitemradio', { name: 'Oswin' })).toHaveFocus();
    rerender(menu(['Pim', 'Wren', 'Oswin']));
    expect(screen.getByRole('menuitemradio', { name: 'Oswin' })).toHaveFocus();
    expect(screen.getByRole('menuitemradio', { name: 'Wren' })).toBeChecked();
    await user.keyboard('{Enter}');
    expect(chosen).toHaveBeenCalledExactlyOnceWith('Oswin');
  });

  it('jumps to an entry by its label when the user types, and not by the text in a picture', async () => {
    const user = userEvent.setup();
    render(<DropdownMenu trigger={<Button>Hand over</Button>} items={items} />);
    await user.click(screen.getByRole('button', { name: 'Hand over' }));
    await waitFor(() => expect(screen.getByRole('menuitemradio', { name: 'Wren, Sam' })).toHaveFocus());
    await user.keyboard('os');
    await waitFor(() => expect(screen.getByRole('menuitemradio', { name: 'Oswin' })).toHaveFocus());
  });
});
