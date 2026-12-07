import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fixtureSnapshot } from '../testing/fixtures';
import { createFakeApi, renderWithTable } from '../testing/renderWithTable';
import { useAdventureDocument } from './referee';

/** Shows what one caller of the hook reads, and for the first caller a button that tries again. */
function Reader({ name, first = false }: { name: string; first?: boolean }) {
  const { data, error, retry } = useAdventureDocument();
  return (
    <>
      <p>{`${name}: ${data !== null ? 'loaded' : error !== null ? 'failed' : 'loading'}`}</p>
      {first && (
        <button type="button" onClick={retry}>
          Try again
        </button>
      )}
    </>
  );
}

describe('the adventure document', () => {
  it('loads again for every caller when one of them tries again', async () => {
    const api = createFakeApi();
    api.getAdventureDocument.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ name: 'Bell' });
    // A table and game of its own, so no other test's document is shared.
    const base = fixtureSnapshot('exploring', 'referee');
    if (base.game === null) throw new Error('The fixture has no game.');
    const snapshot = { ...base, game: { ...base.game, session_id: 'retry-test-session' } };
    const { user } = renderWithTable(
      <>
        <Reader name="strip" first />
        <Reader name="drawer" />
      </>,
      { api, snapshot, preferences: { refereeLens: true } },
    );
    await screen.findByText('drawer: failed');
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByText('drawer: loaded')).toBeInTheDocument());
    expect(screen.getByText('strip: loaded')).toBeInTheDocument();
  });
});
