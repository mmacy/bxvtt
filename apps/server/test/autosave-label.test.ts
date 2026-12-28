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
    dungeons: [{ id: 'priory', name: "the priory on Corvane's Holm" }],
  } as unknown as PlayerView;
}

describe('an autosave label for meeting monsters', () => {
  it('counts groups that share a label once, as the feed does', () => {
    const before = view('exploring', []);
    const after = view('encounter', [
      { label: 'goblin', label_plural: 'goblins', count: 2 },
      { label: 'goblin', label_plural: 'goblins', count: 3 },
    ]);
    expect(autosaveLabel(before, after)).toBe(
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
    expect(autosaveLabel(before, after)).toBe(
      "Autosave: Met 5 goblins and a hobgoblin in the priory on Corvane's Holm, level 1",
    );
  });
});

describe('an autosave label for a battle on a grid', () => {
  it('labels a tactical battle that opens from exploring as it labels an abstract one', () => {
    const before = view('exploring', []);
    const abstract = autosaveLabel(before, view('battle', []));
    expect(abstract).toBe("Autosave: Before the battle in the priory on Corvane's Holm, level 1");
    expect(autosaveLabel(before, view('tactical', []))).toBe(abstract);
  });

  it('makes no autosave when a battle goes from an encounter to a grid, because the encounter made one', () => {
    expect(autosaveLabel(view('encounter', []), view('tactical', []))).toBeNull();
  });
});

describe('an autosave label in the wilderness', () => {
  it('labels a battle that a march opens, and names no place', () => {
    const before = { ...view('traveling', []), location: { kind: 'wilderness' } } as PlayerView;
    expect(autosaveLabel(before, { ...before, mode: 'battle' })).toBe('Autosave: Before the battle');
  });
});

describe('an autosave label in a town', () => {
  it('says that the party arrives, on a first visit and a return alike', () => {
    const town = { ...view('town', []), location: { kind: 'town' } } as PlayerView;
    const hex = { ...view('traveling', []), location: { kind: 'wilderness' } } as PlayerView;
    expect(autosaveLabel(hex, town)).toBe('Autosave: Arrived in Hollin Ferry');
    expect(autosaveLabel(view('exploring', []), town)).toBe('Autosave: Arrived in Hollin Ferry');
  });
});

describe('an autosave label in a dungeon that has no name', () => {
  it("says the dungeon, and not the author's ID of it", () => {
    const unnamed = { ...view('exploring', []), dungeons: [{ id: 'priory', name: '', description: '' }] };
    const town = { ...unnamed, location: { kind: 'town' } } as PlayerView;
    expect(autosaveLabel(town, unnamed)).toBe('Autosave: Entered the dungeon');
  });
});
