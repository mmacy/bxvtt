import './cleanup';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Button } from '../components/Button';
import { Checkbox } from '../components/Choice';
import { ConfirmDialog, Dialog, Drawer } from '../components/Dialog';
import { TextInput } from '../components/TextInput';

function RenameDialog() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Rename table</Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title="Rename table"
        description="Everyone at the table sees the new name."
        footer={<Button variant="primary">Rename</Button>}
      >
        <TextInput aria-label="Table name" defaultValue="Thursday" />
      </Dialog>
    </>
  );
}

describe('Dialog', () => {
  it('moves focus inside, keeps Tab inside, and returns focus on Escape', async () => {
    const user = userEvent.setup();
    render(<RenameDialog />);
    const trigger = screen.getByRole('button', { name: 'Rename table' });
    await user.click(trigger);

    const dialog = screen.getByRole('dialog', { name: 'Rename table' });
    expect(dialog).toHaveAccessibleDescription('Everyone at the table sees the new name.');
    expect(dialog).toContainElement(document.activeElement as HTMLElement);

    // Tab through every control twice; focus never leaves the dialog.
    for (let i = 0; i < 6; i += 1) {
      await user.tab();
      expect(dialog).toContainElement(document.activeElement as HTMLElement);
    }
    await user.tab({ shift: true });
    expect(dialog).toContainElement(document.activeElement as HTMLElement);

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    // Radix returns focus on the next tick after the dialog unmounts.
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('closes from the close button', async () => {
    const user = userEvent.setup();
    render(<RenameDialog />);
    await user.click(screen.getByRole('button', { name: 'Rename table' }));
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('Dialog initial focus', () => {
  function SetOut() {
    const [open, setOpen] = useState(false);
    const button = useRef<HTMLButtonElement>(null);
    return (
      <>
        <Button onClick={() => setOpen(true)}>Outfitter</Button>
        <Dialog
          open={open}
          onOpenChange={setOpen}
          title="Set out?"
          initialFocus={button}
          footer={
            <Button ref={button} disabled>
              Set out
            </Button>
          }
        />
      </>
    );
  }

  it('goes to the window when the element that should have it is disabled', async () => {
    const user = userEvent.setup();
    render(<SetOut />);
    const opener = screen.getByRole('button', { name: 'Outfitter' });
    await user.click(opener);
    const dialog = screen.getByRole('dialog', { name: 'Set out?' });
    expect(dialog).toHaveFocus();
    for (const shift of [true, false]) {
      await user.tab({ shift });
      expect(dialog).toContainElement(document.activeElement as HTMLElement);
    }
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(opener).toHaveFocus());
  });
});

describe('Dialog outside clicks', () => {
  function Wizard({ dismissOnOutsideClick }: { dismissOnOutsideClick?: boolean }) {
    const [open, setOpen] = useState(true);
    return (
      <>
        <p>Lobby</p>
        <Dialog
          open={open}
          onOpenChange={setOpen}
          title="Create a character"
          dismissOnOutsideClick={dismissOnOutsideClick}
        >
          <TextInput aria-label="Name" />
        </Dialog>
      </>
    );
  }

  // A modal dialog turns off pointer events on the page behind it, so the click skips that check.
  const setup = () => userEvent.setup({ pointerEventsCheck: 0 });

  it('closes on a click outside by default', async () => {
    const user = setup();
    render(<Wizard />);
    const dialog = await screen.findByRole('dialog', { name: 'Create a character' });
    // Radix starts listening for outside presses on the tick after the dialog opens.
    await new Promise((resolve) => setTimeout(resolve, 0));
    await user.click(screen.getByText('Lobby'));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
  });

  it('stays open on a click outside when the caller turns that off, and still closes on Escape', async () => {
    const user = setup();
    render(<Wizard dismissOnOutsideClick={false} />);
    await screen.findByRole('dialog', { name: 'Create a character' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    await user.click(screen.getByText('Lobby'));
    expect(screen.getByRole('dialog', { name: 'Create a character' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('ConfirmDialog', () => {
  it('starts on cancel, and confirming runs the action and closes', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(
      <ConfirmDialog
        trigger={<Button>Restore save</Button>}
        title="Restore the save?"
        description="Anything after the save is lost."
        confirmLabel="Restore save"
        tone="danger"
        onConfirm={onConfirm}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Restore save' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Restore the save?' });
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();

    await user.click(
      screen.getAllByRole('button', { name: 'Restore save' }).find((b) => dialog.contains(b)) as HTMLElement,
    );
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });
});

describe('Drawer', () => {
  it('focuses the element the caller names when it opens', async () => {
    function Book() {
      const search = useRef<HTMLInputElement>(null);
      return (
        <Drawer defaultOpen title="Rules reference" initialFocus={search} dimmed={false}>
          <Button>Spells</Button>
          <TextInput ref={search} aria-label="Search the rules" />
        </Drawer>
      );
    }
    render(<Book />);
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Search the rules' })).toHaveFocus());
  });

  it('can focus the drawer itself', async () => {
    render(
      <Drawer defaultOpen title="Hobgoblin" initialFocus="content">
        <Button>Place on map</Button>
      </Drawer>,
    );
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Hobgoblin' })).toHaveFocus());
  });
});

describe('ConfirmDialog with content', () => {
  it('shows block content under the description', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    function End() {
      const [keep, setKeep] = useState(true);
      return (
        <ConfirmDialog
          open
          title="Return to lobby?"
          description="The game ends for everyone."
          confirmLabel="Return to lobby"
          onConfirm={() => onConfirm(keep)}
        >
          <Checkbox label="Keep the saves" checked={keep} onCheckedChange={setKeep} />
        </ConfirmDialog>
      );
    }
    render(<End />);
    const dialog = screen.getByRole('alertdialog', { name: 'Return to lobby?' });
    expect(dialog).toHaveAccessibleDescription('The game ends for everyone.');
    await user.click(screen.getByRole('checkbox', { name: 'Keep the saves' }));
    await user.click(screen.getByRole('button', { name: 'Return to lobby' }));
    expect(onConfirm).toHaveBeenCalledWith(false);
  });
});
