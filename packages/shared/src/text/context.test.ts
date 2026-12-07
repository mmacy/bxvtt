import { describe, expect, it } from 'vitest';
import {
  cloneContext,
  contextFromPlayerView,
  emptyContext,
  extendContextWithEntryNames,
  mergeContexts,
} from './context';
import { describeGameEntry } from './events';

/** A player view on the second level of a dungeon whose levels have names. */
const VIEW = {
  dungeons: [{ id: 'kiln', name: 'The Kiln Steps' }],
  explored: [
    { dungeon_id: 'kiln', level_number: 1, name: 'The Ash Gallery', areas: [] },
    { dungeon_id: 'kiln', level_number: 2, name: 'The Cinder Vault', areas: [] },
  ],
};

/** A game entry for taking the stairs down to level 2, with and without the level names the server records. */
function stairsDown(levels?: Record<string, string>) {
  return {
    command_type: 'use_stairs',
    events: [
      {
        event_type: 'location_entered',
        code: 'exploration.location.entered',
        visibility: 'player',
        location_kind: 'level',
        location_id: 'kiln',
        level_number: 2,
        dungeon_id: null,
        display_name: 'The Kiln Steps',
        area_name: '',
        narrative: null,
        via: 'stairs_down',
        transition_ref: null,
      },
    ],
    names: {
      members: {},
      groups: {},
      monsters: {},
      items: {},
      dungeons: { kiln: 'The Kiln Steps' },
      ...(levels === undefined ? {} : { levels }),
    },
  };
}

describe('level names in the text context', () => {
  it("reads level names from an entry's names, keeping an empty name", () => {
    const ctx = extendContextWithEntryNames(
      emptyContext(),
      stairsDown({ 'kiln:2': 'The Cinder Vault', 'kiln:3': '' }).names,
    );
    expect(ctx.levels).toEqual({ 'kiln:2': 'The Cinder Vault', 'kiln:3': '' });
    expect(cloneContext(ctx).levels).toEqual(ctx.levels);
    expect(mergeContexts(emptyContext(), ctx).levels).toEqual(ctx.levels);
  });

  it('never reads level names from a player view, so an older entry keeps what it recorded', () => {
    expect(contextFromPlayerView(VIEW).levels).toBeUndefined();
    const old = extendContextWithEntryNames(contextFromPlayerView(VIEW), stairsDown().names);
    expect(old.levels).toBeUndefined();
  });

  it("names a level in a feed line from the entry's names, never from the view", () => {
    const ctx = contextFromPlayerView(VIEW);
    const text = (levels?: Record<string, string>) =>
      describeGameEntry(stairsDown(levels), ctx).map((line) => line.text);
    expect(text({ 'kiln:2': 'The Cinder Vault' })).toEqual([
      'The party descends to the Cinder Vault in the Kiln Steps.',
    ]);
    // The view names level 2, but an entry that recorded no name for it reads as it was written.
    expect(text()).toEqual(['The party descends to level 2 of the Kiln Steps.']);
    expect(text({ 'kiln:2': '' })).toEqual(['The party descends to level 2 of the Kiln Steps.']);
  });
});
