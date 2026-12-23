import { render, screen } from '@testing-library/react';
import { act } from 'react';
import { expect, it } from 'vitest';
import { KitProvider } from '@/ui';
import { announceNotice } from './session';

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
