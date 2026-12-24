import { render, screen } from '@testing-library/react';
import { act } from 'react';
import { expect, it, vi } from 'vitest';
import { Drawer, KitProvider } from '@/ui';
import { useActionLine } from '../actionLine';
import { announceNotice, dropHeldNotice } from './session';

it('names who restored a save in one line, and says only that it was restored to someone alone', async () => {
  render(<KitProvider>{null}</KitProvider>);
  act(() => announceNotice('game_restored', { noReferee: true, detail: 'Bob restored a save.' }));
  expect((await screen.findAllByText('Bob restored a save.')).length).toBeGreaterThan(0);
  expect(screen.queryByText('Save restored')).toBeNull();
  act(() => announceNotice('game_restored', { noReferee: true, detail: 'Save restored' }));
  expect((await screen.findAllByText('Save restored')).length).toBeGreaterThan(0);
});

it('shows no notice when a game starts, because the town is on the screen', async () => {
  render(<KitProvider>{null}</KitProvider>);
  act(() => {
    announceNotice('game_started');
    announceNotice('game_ended');
  });
  expect((await screen.findAllByText('The referee ended the game.')).length).toBeGreaterThan(0);
  expect(screen.queryByText(/started/)).toBeNull();
});

it('says who acted first over a sheet that covers the line beside the actions, and in the line without one', async () => {
  useActionLine.getState().setOnScreen(true);
  const page = (open: boolean) => (
    <KitProvider>
      <Drawer open={open} title="Wren">
        Sheet
      </Drawer>
    </KitProvider>
  );
  const { rerender } = render(page(true));
  act(() => announceNotice('table_changed', { noReferee: true, actedFirst: 'Bob acted first.' }));
  expect((await screen.findAllByText('Bob acted first.')).length).toBeGreaterThan(0);
  expect(useActionLine.getState().notice).toBeNull();
  rerender(page(false));
  act(() => announceNotice('table_changed', { noReferee: true, actedFirst: 'Bob moved the party first.' }));
  expect(useActionLine.getState().notice).toBe('Bob moved the party first.');
  useActionLine.getState().setOnScreen(false);
});

it('says that an act came too late also right after an act that went through', () => {
  vi.useFakeTimers();
  try {
    // Past the time in which the last test's named sentence holds off this one.
    vi.advanceTimersByTime(60_000);
    useActionLine.getState().setOnScreen(true);
    dropHeldNotice();
    announceNotice('table_changed', { noReferee: true });
    expect(useActionLine.getState().notice).toBe('The game changed before you acted.');
    useActionLine.getState().setOnScreen(false);
  } finally {
    vi.useRealTimers();
  }
});
