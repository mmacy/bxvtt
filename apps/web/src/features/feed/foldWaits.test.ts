import type { GameEntry } from '@bxvtt/shared/protocol';
import { expect, it } from 'vitest';
import { foldLines, foldWaits } from './FeedRows';
import type { NarrationItem } from './model/narrate';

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

it('folds the rounds of a chase that say the same thing, and no other line', () => {
  const line = (key: string, text: string, eventType = 'pursuit') =>
    ({ kind: 'line', line: { key, text, eventType, visibility: 'player' } }) as unknown as NarrationItem;
  const folded = foldLines([
    line('a', 'The goblins give chase.'),
    line('b', '20 feet ahead.'),
    line('c', '20 feet ahead.'),
    line('d', '40 feet ahead.'),
    line('e', 'Wren falls.', 'damage'),
    line('f', 'Wren falls.', 'damage'),
  ]);
  expect(folded.map(({ key, times }) => [key, times])).toEqual([
    ['a', 1],
    ['b', 2],
    ['d', 1],
    ['e', 1],
    ['f', 1],
  ]);
});
