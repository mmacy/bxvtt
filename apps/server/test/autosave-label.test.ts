import type { PlayerView } from '@bxvtt/shared/protocol';
import { describe, expect, it } from 'vitest';
import { autosaveLabel } from '../src/game/saves';

/** The parts of a player view that an autosave label reads. */
function view(
  mode: string,
  groups: Array<{ label: string; label_plural: string; count: number }>,
): PlayerView {
  return {
    mode,
    location: { kind: 'dungeon', dungeon_id: 'priory', level_number: 1 },
    town_name: 'Hollin Ferry',
    encounter: { groups },
  } as unknown as PlayerView;
}

describe('an autosave label for meeting monsters', () => {
  const names = { priory: "the priory on Corvane's Holm" };

  it('counts groups that share a label once, as the feed does', () => {
    const before = view('exploring', []);
    const after = view('encounter', [
      { label: 'goblin', label_plural: 'goblins', count: 2 },
      { label: 'goblin', label_plural: 'goblins', count: 3 },
    ]);
    expect(autosaveLabel(before, after, names)).toBe(
      "Autosave: Met 5 goblins in the priory on Corvane's Holm, level 1",
    );
  });

  it('keeps groups with different labels apart, in the order they appear', () => {
    const before = view('exploring', []);
    const after = view('encounter', [
      { label: 'goblin', label_plural: 'goblins', count: 2 },
      { label: 'hobgoblin', label_plural: 'hobgoblins', count: 1 },
      { label: 'goblin', label_plural: 'goblins', count: 3 },
    ]);
    expect(autosaveLabel(before, after, names)).toBe(
      "Autosave: Met 5 goblins and a hobgoblin in the priory on Corvane's Holm, level 1",
    );
  });
});
