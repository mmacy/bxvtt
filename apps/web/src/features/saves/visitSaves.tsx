import { isProblem } from '@bxvtt/shared/client';
import type { SaveEntry, TableDetail } from '@bxvtt/shared/protocol';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { describeProblem, getApi, underTitle, useGiveOrder, useTableId } from '@/app';
import { useHostKey } from '@/features/adventures/useHostKey';
import { Button } from '@/ui';
import { saveTitle } from './words';

export function saveGroups(saves: SaveEntry[], lasting: boolean) {
  if (!lasting) return [{ title: '', items: saves }];
  const current = saves.filter((s) => s.current);
  const earlier = new Map<string, SaveEntry[]>();
  for (const save of saves) {
    if (save.current) continue;
    const group = earlier.get(save.adventure_name) ?? [];
    group.push(save);
    earlier.set(save.adventure_name, group);
  }
  return [
    ...(current[0] ? [{ title: `${current[0].adventure_name}, this visit`, items: current }] : []),
    ...Array.from(earlier, ([name, items]) => ({ title: `${name}, earlier`, items })),
  ];
}

export function NewGame({ save, number }: { save: SaveEntry; number: number }) {
  const table = useTableId();
  const order = useGiveOrder();
  const navigate = useNavigate();
  const { withHostKey, hostKeyDialog } = useHostKey();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const start = async () => {
    setBusy(true);
    setError('');
    const request_id = crypto.getRandomValues(new Uint32Array(4)).join('-');
    try {
      const result = await withHostKey('start_game', (host_key) =>
        order(() =>
          getApi().request<TableDetail>(
            'POST',
            `/api/tables/${encodeURIComponent(table)}/saves/${encodeURIComponent(save.id)}/new-game`,
            { body: { game_number: number, request_id, host_key } },
          ),
        ),
      );
      if (result) navigate(`/tables/${result.id}`);
    } catch (e) {
      setError(
        isProblem(e, 'name_required')
          ? 'Choose your name.'
          : isProblem(e, 'forbidden')
            ? "You've reached your game limit."
            : underTitle(describeProblem(e)),
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <div>
      <Button
        size="sm"
        loading={busy}
        aria-label={`New game from “${saveTitle(save)}”`}
        onClick={() => void start()}
      >
        New game
      </Button>
      {error && <p role="alert">{error}</p>}
      {hostKeyDialog}
    </div>
  );
}
