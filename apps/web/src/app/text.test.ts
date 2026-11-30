import type { GameEvent } from '@bxvtt/shared/protocol';
import { contextFromPlayerView, describeEvent, emptyContext } from '@bxvtt/shared/text';
import { describe, expect, it } from 'vitest';
import { enteredArea, exploredLevel, playerView } from './testing/views';

/** A player's copy of a sprung room trap: the area's handle, and no authored reference. */
const SPRUNG = {
  event_type: 'trap',
  code: 'exploration.trap.sprung',
  visibility: 'player',
  character_id: 'character-0001',
  area_handle: 'area:kitchen',
  feature_id: null,
} as unknown as GameEvent;

/** The text for the trap event, from a view whose one entered area is `area`. */
function lineFor(area: ReturnType<typeof enteredArea>) {
  const base = emptyContext();
  base.members['character-0001'] = { name: 'Wren' };
  const view = playerView({
    explored: [exploredLevel({ dungeon_id: 'priory', level_number: 1, areas: [area] })],
  });
  return describeEvent(SPRUNG, contextFromPlayerView(view, base));
}

describe('a room trap named by the area handle', () => {
  it('names the area when the view carries the handle', () => {
    const line = lineFor(enteredArea({ id: 'kitchen', name: 'Old kitchen', handle: 'area:kitchen' }));
    expect(line.text).toBe('A trap springs on Wren.');
    expect(line.detail).toBe('Trap: Old kitchen.');
  });

  it('writes the line without a name when the view carries an empty handle', () => {
    const line = lineFor(enteredArea({ id: 'kitchen', name: 'Old kitchen', handle: '' }));
    expect(line.text).toBe('A trap springs on Wren.');
    expect(line.detail).toBeUndefined();
    expect(JSON.stringify(line)).not.toContain('kitchen');
  });

  it('writes the line without a name when the view lacks the handle field, as a stored view does', () => {
    const area = enteredArea({ id: 'kitchen', name: 'Old kitchen' });
    delete (area as { handle?: string }).handle;
    expect('handle' in area).toBe(false);
    const line = lineFor(area);
    expect(line.text).toBe('A trap springs on Wren.');
    expect(line.detail).toBeUndefined();
    expect(JSON.stringify(line)).not.toContain('kitchen');
  });
});
