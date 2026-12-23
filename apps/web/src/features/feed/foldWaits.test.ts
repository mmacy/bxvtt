import type { GameEntry } from '@bxvtt/shared/protocol';
import { expect, it } from 'vitest';
import { foldWaits } from './FeedRows';

const said = (seq: number, command_type: string) => ({
  kind: 'entry' as const,
  key: String(seq),
  entry: { kind: 'game', seq, command_type } as GameEntry,
});

it('folds waits that say the same thing one after another, and nothing else', () => {
  const parts = [said(1, 'wait'), said(2, 'wait'), said(3, 'parley'), said(4, 'wait'), said(5, 'wait')];
  const lines: Record<number, string> = {
    1: 'The party waits.',
    2: 'The party waits.',
    3: 'The party waits.',
    4: 'The party waits.',
    5: 'The goblins attack.',
  };
  const folded = foldWaits(parts, (entry) => lines[entry.seq] ?? '');
  expect(folded.map(({ part, times }) => [part.kind === 'entry' ? part.entry.seq : null, times])).toEqual([
    [2, 2],
    [3, 1],
    [4, 1],
    [5, 1],
  ]);
});
