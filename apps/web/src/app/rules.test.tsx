import { screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { fixtureSnapshot } from './testing/fixtures';
import { createFakeApi, renderWithTable } from './testing/renderWithTable';
import { useSpellDetail, useStandardEncounterTable } from './rules';

function SleepDetail() {
  const detail = useSpellDetail('sleep');
  if (detail.loading) return <p>Loading</p>;
  return <p>{detail.data ? detail.data.name : 'Failed'}</p>;
}

/** Shows Sleep's details while open, so closing and opening mounts the details again. */
function Reopenable() {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button type="button" onClick={() => setOpen(!open)}>
        Toggle
      </button>
      {open && <SleepDetail />}
    </>
  );
}

describe('useSpellDetail', () => {
  it('loads the spell catalog again outside a game when the details mount after a failed load', async () => {
    const api = createFakeApi();
    api.fullCatalog.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({
      catalog: 'spells',
      total: 1,
      items: [{ id: 'sleep', name: 'Sleep', level: 1, modes: [] }],
    } as never);
    const { user } = renderWithTable(<Reopenable />, { api, snapshot: fixtureSnapshot('lobby', 'player') });
    expect(await screen.findByText('Failed')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Toggle' }));
    await user.click(screen.getByRole('button', { name: 'Toggle' }));
    expect(await screen.findByText('Sleep')).toBeInTheDocument();
    expect(api.fullCatalog).toHaveBeenCalledTimes(2);
  });
});

function StandardTable({ level }: { level: number | null }) {
  const standard = useStandardEncounterTable(level);
  if (standard.error !== null) return <p>Failed</p>;
  return <p>{standard.data ? standard.data.label : 'Loading'}</p>;
}

describe('useStandardEncounterTable', () => {
  const tableFor = (path: string) => ({ id: 'level_x', label: `Table for ${path.slice(-1)}`, rows: [] });
  const reads = (api: ReturnType<typeof createFakeApi>) =>
    api.rules.mock.calls.map(([path]) => String(path)).filter((path) => path.startsWith('encounter-table'));

  it('asks for the table of the level number, and for nothing with null', async () => {
    const api = createFakeApi();
    api.rules.mockImplementation((path: string) => Promise.resolve(tableFor(path) as never));
    const { rerender } = renderWithTable(<StandardTable level={null} />, {
      api,
      snapshot: fixtureSnapshot('lobby', 'player'),
    });
    expect(reads(api)).toEqual([]);
    rerender(<StandardTable level={3} />);
    expect(await screen.findByText('Table for 3')).toBeInTheDocument();
    expect(reads(api)).toEqual(['encounter-table?level_number=3']);
  });

  it('asks once more after a failed read', async () => {
    const api = createFakeApi();
    api.rules.mockRejectedValueOnce(new Error('offline'));
    api.rules.mockImplementation((path: string) => Promise.resolve(tableFor(path) as never));
    renderWithTable(<StandardTable level={1} />, { api, snapshot: fixtureSnapshot('lobby', 'player') });
    expect(await screen.findByText('Table for 1')).toBeInTheDocument();
    expect(reads(api)).toHaveLength(2);
  });

  it('stops after one more read of a path that keeps failing', async () => {
    const api = createFakeApi();
    api.rules.mockRejectedValue(new Error('offline'));
    renderWithTable(<StandardTable level={1} />, { api, snapshot: fixtureSnapshot('lobby', 'player') });
    expect(await screen.findByText('Failed')).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(reads(api)).toHaveLength(2);
  });

  it('asks once more for the next level after a failure on the first', async () => {
    const api = createFakeApi();
    api.rules.mockImplementation((path: string) => {
      const second = reads(api).filter((read) => read === path).length > 1;
      // Level 1 never answers. Level 2 fails on its first read and answers on its second.
      return path.endsWith('=1') || !second
        ? Promise.reject(new Error('offline'))
        : Promise.resolve(tableFor(path) as never);
    });
    const { rerender } = renderWithTable(<StandardTable level={1} />, {
      api,
      snapshot: fixtureSnapshot('lobby', 'player'),
    });
    expect(await screen.findByText('Failed')).toBeInTheDocument();
    rerender(<StandardTable level={2} />);
    expect(await screen.findByText('Table for 2')).toBeInTheDocument();
    expect(reads(api).filter((path) => path.endsWith('=2'))).toHaveLength(2);
  });
});
