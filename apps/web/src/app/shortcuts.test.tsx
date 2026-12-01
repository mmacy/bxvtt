import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ShortcutLayer, useShortcut } from './shortcuts';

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
});
