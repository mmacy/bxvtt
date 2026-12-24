import type { TacticalState } from '@bxvtt/shared/protocol';
import { act, screen, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { useDeclareCommands } from './hooks';

const WREN = 'character-0002';

/** A battle on the grid in which this person has declared for Wren, and whose answer is still on its way. */
async function declaring() {
  const snapshot = fixtureSnapshot('tactical-declare', 'player');
  const { tactical } = snapshot;
  if (!tactical) throw new Error('The fixture has no declare step.');
  const Declare = () => {
    const { store } = useDeclareCommands();
    return (
      <button type="button" onClick={() => void store(WREN, {})}>
        Declare
      </button>
    );
  };
  const { api, store, user } = renderWithTable(<Declare />, { snapshot });
  let answer: (state: TacticalState) => void = () => {};
  api.declareTactical.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  await user.click(screen.getByRole('button', { name: 'Declare' }));
  const late: TacticalState = { ...tactical, declared: [WREN] };
  return {
    store,
    late,
    arrive: async () => {
      await act(async () => answer(late));
      await waitFor(() => expect(store.getState().pendingDeclaration).toBe(false));
    },
  };
}

it('keeps the open round when a friend started it before the answer to a declaration arrived', async () => {
  const { store, late, arrive } = await declaring();
  const open = { ...late, revision: late.revision + 1, round_open: true, declared: [] };
  act(() => store.getState().receive({ type: 'tactical', tactical: late }));
  act(() => store.getState().receive({ type: 'tactical', tactical: open }));
  await arrive();
  expect(store.getState().tactical).toEqual(open);
});

it('takes the answer when the server has pushed nothing since', async () => {
  const { store, late, arrive } = await declaring();
  await arrive();
  expect(store.getState().tactical).toEqual(late);
});
