import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ShortcutLayer, useShortcut } from './shortcuts';
import { useTableUi } from './ui';

function Page({ run }: { run: () => void }) {
  useShortcut({ id: 'test.rules', keys: 'b', label: 'Open the rules', run });
  return (
    <>
      <ShortcutLayer />
      <button type="button">Outside</button>
      <div role="menu" aria-label="Goblins">
        <button type="button" role="menuitemradio" aria-checked="false">
          Goblin 2
        </button>
      </div>
      <div role="listbox" aria-label="Choices">
        <div role="option" aria-selected="false" tabIndex={0}>
          Bandit
        </div>
      </div>
    </>
  );
}

describe('shortcuts', () => {
  it('runs a letter shortcut on the page, but not while focus is in a menu or a listbox, where letters type ahead', () => {
    const run = vi.fn();
    render(<Page run={run} />);
    fireEvent.keyDown(screen.getByRole('menuitemradio', { name: 'Goblin 2' }), { key: 'b' });
    fireEvent.keyDown(screen.getByRole('option', { name: 'Bandit' }), { key: 'b' });
    expect(run).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole('button', { name: 'Outside' }), { key: 'b' });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('runs an unlisted shortcut but leaves it out of the help dialog', async () => {
    const run = vi.fn();
    function Keys() {
      useShortcut({ id: 'test.one', keys: '1', label: 'Select a character', run });
      useShortcut({ id: 'test.two', keys: '2', label: 'Select a character', unlisted: true, run });
      return <ShortcutLayer />;
    }
    render(<Keys />);
    act(() => useTableUi.getState().setShortcutsOpen(true));
    fireEvent.keyDown(document.body, { key: '2' });
    expect(run).toHaveBeenCalledTimes(1);
    expect(await screen.findAllByText('Select a character')).toHaveLength(1);
  });

  it('lists a list-only entry with its own keys, never runs it, and lets it stand for a same-labelled shortcut', async () => {
    const run = vi.fn();
    const handled = vi.fn();
    function Keys() {
      useShortcut({
        id: 'test.help.pan',
        keys: 'shift+arrowup',
        label: 'Pan the board',
        group: 'Battle',
        listOnly: true,
        display: [['Shift', 'Arrow keys']],
        run,
      });
      useShortcut({
        id: 'test.help.zoom',
        keys: '+',
        label: 'Zoom in, zoom out',
        group: 'Battle',
        listOnly: true,
        display: [['Plus'], ['Minus']],
        run,
      });
      useShortcut({
        id: 'test.help.end',
        keys: 'e',
        label: 'End the turn',
        group: 'Battle',
        listOnly: true,
        run,
      });
      useShortcut({ id: 'test.end', keys: 'e', label: 'End the turn', group: 'Battle', run: handled });
      return <ShortcutLayer />;
    }
    render(<Keys />);
    act(() => useTableUi.getState().setShortcutsOpen(true));
    expect(await screen.findByText('Pan the board')).toBeInTheDocument();
    expect(screen.getByText('Arrow keys')).toBeInTheDocument();
    expect(screen.getByText('Plus')).toBeInTheDocument();
    expect(screen.getByText('Minus')).toBeInTheDocument();
    expect(screen.getAllByText('End the turn')).toHaveLength(1);
    fireEvent.keyDown(document.body, { key: 'e' });
    expect(run).not.toHaveBeenCalled();
    expect(handled).toHaveBeenCalledTimes(1);
  });
});
