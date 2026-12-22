import './cleanup';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { BadgePopover } from '../components/Badge';
import { Checkbox, SegmentedControl, Switch } from '../components/Choice';
import { ConfirmDialog } from '../components/Dialog';
import { KitProvider } from '../components/KitProvider';
import { LinkButton } from '../components/Link';
import { NumberInput } from '../components/NumberInput';
import { Select } from '../components/Select';
import { Textarea } from '../components/TextInput';

describe('Textarea', () => {
  it('starts at the rows it asks for', () => {
    render(<Textarea aria-label="Message" minRows={1} />);
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveAttribute('rows', '1');
  });

  it('grows with its text up to its most rows, and then scrolls', async () => {
    const user = userEvent.setup();
    function Composer() {
      const [text, setText] = useState('');
      return (
        <Textarea
          aria-label="Message"
          minRows={1}
          autoGrow
          maxRows={3}
          value={text}
          onChange={(event) => setText(event.target.value)}
          style={{ lineHeight: '20px', paddingTop: '4px', paddingBottom: '4px' }}
        />
      );
    }
    render(<Composer />);
    const box = screen.getByRole('textbox', { name: 'Message' });
    // jsdom has no layout, so the content height follows the number of lines typed.
    Object.defineProperty(box, 'scrollHeight', {
      configurable: true,
      get: () => (box as HTMLTextAreaElement).value.split('\n').length * 20 + 8,
    });
    await user.type(box, 'Wren listens');
    expect(box.style.height).toBe('28px');
    expect(box.style.overflowY).toBe('hidden');
    await user.type(box, '{Shift>}{Enter}{/Shift}at the door');
    expect(box.style.height).toBe('48px');
    await user.type(box, '{Shift>}{Enter}{/Shift}and{Shift>}{Enter}{/Shift}hears water');
    expect(box.style.height).toBe('68px');
    expect(box.style.overflowY).toBe('auto');
  });
});

describe('LinkButton', () => {
  it('is a button that reads as a link', () => {
    const onClick = vi.fn();
    render(
      <p>
        Cast <LinkButton onClick={onClick}>sleep</LinkButton> on the goblins.
      </p>,
    );
    const link = screen.getByRole('button', { name: 'sleep' });
    expect(link).toHaveAttribute('type', 'button');
    fireEvent.click(link);
    expect(onClick).toHaveBeenCalledOnce();
  });
});

describe('read-only choices', () => {
  it('report aria-readonly, stay in the tab order, and never change', async () => {
    const user = userEvent.setup();
    const onSwitch = vi.fn();
    const onCheck = vi.fn();
    render(
      <>
        <Switch
          label="Hit die reroll"
          description="Rolls again on a 1 or 2."
          checked
          readOnly
          onCheckedChange={onSwitch}
        />
        <Checkbox label="Unlimited" checked={false} readOnly onCheckedChange={onCheck} />
      </>,
    );
    const toggle = screen.getByRole('switch', { name: 'Hit die reroll' });
    expect(toggle).toHaveAttribute('aria-readonly', 'true');
    expect(toggle).toBeEnabled();
    await user.click(toggle);
    await user.click(screen.getByText('Hit die reroll'));
    expect(toggle).toBeChecked();
    const box = screen.getByRole('checkbox', { name: 'Unlimited' });
    // The switch has focus after the click, and Tab reaches the box next.
    await user.tab();
    expect(box).toHaveFocus();
    await user.keyboard(' ');
    expect(box).not.toBeChecked();
    expect(onSwitch).not.toHaveBeenCalled();
    expect(onCheck).not.toHaveBeenCalled();
  });
});

describe('BadgePopover', () => {
  it('opens the reason on a click, named for what it reveals', async () => {
    const user = userEvent.setup();
    render(
      <KitProvider>
        <BadgePopover
          tone="info"
          buttonLabel="Other table: show why"
          popoverLabel="Other table"
          content="Rolled elsewhere."
        >
          Other table
        </BadgePopover>
      </KitProvider>,
    );
    expect(screen.queryByText('Rolled elsewhere.')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Other table: show why' }));
    expect(await screen.findByRole('dialog', { name: 'Other table' })).toHaveTextContent('Rolled elsewhere.');
  });
});

describe('read-only values', () => {
  it('keep a select closed and its value unchanged', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(
      <Select
        aria-label="Encumbrance"
        value="basic"
        readOnly
        onValueChange={onValueChange}
        options={[
          { value: 'none', label: 'None' },
          { value: 'basic', label: 'Basic' },
        ]}
      />,
    );
    const trigger = screen.getByRole('combobox', { name: 'Encumbrance' });
    expect(trigger).toHaveAttribute('aria-readonly', 'true');
    expect(trigger).toBeEnabled();
    await user.click(trigger);
    expect(screen.queryByRole('listbox')).toBeNull();
    trigger.focus();
    await user.keyboard('n');
    await user.keyboard('{ArrowDown}');
    expect(onValueChange).not.toHaveBeenCalled();
    expect(trigger).toHaveTextContent('Basic');
  });

  it('keep a number field from stepping or taking typing', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<NumberInput aria-label="Rerolls" value={2} readOnly onChange={onChange} />);
    const input = screen.getByRole('spinbutton', { name: 'Rerolls' });
    expect(input).toHaveAttribute('aria-readonly', 'true');
    await user.click(input);
    await user.keyboard('{ArrowUp}5{Enter}');
    expect(screen.getByRole('button', { name: 'Increase Rerolls' })).toBeDisabled();
    expect(onChange).not.toHaveBeenCalled();
    expect(input).toHaveValue('2');
  });
});

describe('a select whose choice opens a dialog', () => {
  function Orders({ later, onConfirm }: { later: boolean; onConfirm: () => void }) {
    const [asking, setAsking] = useState(false);
    return (
      <>
        <Select
          aria-label="Takes orders from"
          value="referee"
          onValueChange={() => {
            if (later) void Promise.resolve().then(() => setAsking(true));
            else setAsking(true);
          }}
          options={[
            { value: 'referee', label: 'The referee' },
            { value: 'wren', label: 'Wren' },
          ]}
        />
        {asking && (
          <ConfirmDialog
            open
            onOpenChange={setAsking}
            title="Show their class?"
            description="The players see it."
            confirmLabel="Show class"
            onConfirm={onConfirm}
          />
        )}
      </>
    );
  }

  it.each([
    ['at once', false],
    ['a moment later', true],
  ])('leaves the dialog open after Enter, and takes focus back, when it opens %s', async (_when, later) => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(<Orders later={later} onConfirm={onConfirm} />);
    const select = screen.getByRole('combobox', { name: 'Takes orders from' });
    await user.tab();
    await user.keyboard('{Enter}');
    await screen.findByRole('option', { name: 'Wren' });
    await user.keyboard('{ArrowDown}');
    await waitFor(() => expect(screen.getByRole('option', { name: 'Wren' })).toHaveFocus());
    await user.keyboard('{Enter}');
    const dialog = await screen.findByRole('alertdialog', { name: 'Show their class?' });
    // The list gives focus back a moment after it closes.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(dialog).toBeInTheDocument();
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    expect(onConfirm).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await waitFor(() => expect(select).toHaveFocus());
  });
});

describe('controls waiting for a request', () => {
  it('keeps a select focusable and shut, and ignores a change, while it loads', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(
      <Select
        aria-label="Width"
        value="none"
        loading
        onValueChange={onValueChange}
        options={[
          { value: 'none', label: 'As the space allows' },
          { value: '2', label: '2 abreast' },
        ]}
      />,
    );
    const trigger = screen.getByRole('combobox', { name: 'Width' });
    expect(trigger).toBeEnabled();
    expect(trigger).toHaveAttribute('aria-busy', 'true');
    expect(trigger).toHaveAttribute('aria-disabled', 'true');
    await user.tab();
    expect(trigger).toHaveFocus();
    await user.keyboard('{Enter}');
    await user.keyboard('2');
    await user.keyboard('{ArrowDown}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(onValueChange).not.toHaveBeenCalled();
    expect(trigger).toHaveTextContent('As the space allows');
  });

  it('opens a select again once it stops loading', async () => {
    const user = userEvent.setup();
    const options = [{ value: 'a', label: 'Alpha' }];
    const { rerender } = render(<Select aria-label="Pick" options={options} loading />);
    rerender(<Select aria-label="Pick" options={options} />);
    const trigger = screen.getByRole('combobox', { name: 'Pick' });
    expect(trigger).not.toHaveAttribute('aria-busy');
    await user.click(trigger);
    expect(await screen.findByRole('option', { name: 'Alpha' })).toBeInTheDocument();
  });

  it('keeps a segmented control focusable and ignores a choice while it is busy', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(
      <SegmentedControl
        aria-label="Room trap state"
        value="armed"
        busy
        onValueChange={onValueChange}
        options={[
          { value: 'armed', label: 'Armed' },
          { value: 'disarmed', label: 'Disarmed' },
        ]}
      />,
    );
    const group = screen.getByRole('radiogroup', { name: 'Room trap state' });
    expect(group).toHaveAttribute('aria-busy', 'true');
    const disarmed = screen.getByRole('radio', { name: 'Disarmed' });
    expect(disarmed).toBeEnabled();
    disarmed.focus();
    await user.keyboard(' ');
    await user.click(disarmed);
    expect(onValueChange).not.toHaveBeenCalled();
    expect(disarmed).toHaveFocus();
  });

  it('takes its description from the text a segmented control names', () => {
    render(
      <>
        <SegmentedControl
          aria-label="Motion"
          aria-describedby="motion-hint"
          value="system"
          onValueChange={() => undefined}
          options={[
            { value: 'system', label: 'Match system' },
            { value: 'reduce', label: 'Reduce' },
          ]}
        />
        <p id="motion-hint">Reduce shows changes without animation.</p>
      </>,
    );
    expect(screen.getByRole('radiogroup', { name: 'Motion' })).toHaveAccessibleDescription(
      'Reduce shows changes without animation.',
    );
  });

  it('sends a segmented choice when it is not busy', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(
      <SegmentedControl
        aria-label="Room trap state"
        value="armed"
        onValueChange={onValueChange}
        options={[
          { value: 'armed', label: 'Armed' },
          { value: 'disarmed', label: 'Disarmed' },
        ]}
      />,
    );
    await user.click(screen.getByRole('radio', { name: 'Disarmed' }));
    expect(onValueChange).toHaveBeenCalledWith('disarmed');
  });
});
