import { describe, expect, it } from 'vitest';
import type { TrackMember, TrackState } from './playback';
import { fitTray, LEAVER_ROW, splitLeavers, tallestColumn } from './tray';

function member(id: string, advance: number, patch: Partial<TrackMember> = {}): TrackMember {
  return { id, name: id, advance, down: false, ...patch } as TrackMember;
}

const ids = (list: readonly TrackMember[]) => list.map((entry) => entry.id);

describe('splitLeavers', () => {
  const wren = member('wren', 0);
  const theo = member('theo', -20);

  it('keeps a deserter on the scale up to 30 feet behind the rearmost of the others', () => {
    const near = member('wat', -50, { deserting: true });
    expect(ids(splitLeavers([wren, theo, near]).onScale)).toEqual(['wren', 'theo', 'wat']);
    const far = member('wat', -60, { deserting: true });
    expect(ids(splitLeavers([wren, theo, far]).leavers)).toEqual(['wat']);
  });

  it('moves every deserter behind the others once one of them is in the tray, or on a tight track', () => {
    const slow = member('wat', -25, { deserting: true });
    const far = member('hild', -60, { deserting: true });
    expect(ids(splitLeavers([wren, theo, slow, far]).leavers)).toEqual(['wat', 'hild']);
    expect(ids(splitLeavers([wren, theo, slow], { tight: true }).leavers)).toEqual(['wat']);
    // One who still stands level with the last of the others stays with them.
    const level = member('nell', -20, { deserting: true });
    expect(splitLeavers([wren, theo, level], { tight: true }).leavers).toEqual([]);
  });

  it('never moves someone who isn’t deserting, however far back they are', () => {
    expect(splitLeavers([wren, member('osric', -400)]).leavers).toEqual([]);
  });

  it('puts the nearest deserter first', () => {
    const far = [member('a', -360, { deserting: true }), member('b', -120, { deserting: true })];
    expect(ids(splitLeavers([wren, ...far]).leavers)).toEqual(['b', 'a']);
  });

  it('counts from the party line when only deserters stand', () => {
    const { onScale, leavers } = splitLeavers([
      member('a', -20, { deserting: true }),
      member('b', -90, { deserting: true }),
    ]);
    expect(ids(onScale)).toEqual(['a']);
    expect(ids(leavers)).toEqual(['b']);
  });
});

describe('fitTray', () => {
  it('shows two deserters, and one when the fallen need the room', () => {
    expect(fitTray(2 * LEAVER_ROW, 2, 0)).toEqual({ leavers: 2, fallen: 0 });
    expect(fitTray(2 * LEAVER_ROW, 2, 1).leavers).toBe(1);
    expect(fitTray(3 * LEAVER_ROW, 5, 0).leavers).toBe(2);
  });

  it('shows as many of the fallen as fit under a deserter, with a place for the count', () => {
    const { leavers, fallen } = fitTray(LEAVER_ROW + 40, 1, 5);
    expect({ leavers, fallen }).toEqual({ leavers: 1, fallen: 1 });
  });

  it('shows all the fallen when nobody deserts', () => {
    expect(fitTray(20, 0, 8)).toEqual({ leavers: 0, fallen: 8 });
  });
});

describe('tallestColumn', () => {
  const state = (ranks: string[][] | null, down: string[] = []): TrackState =>
    ({
      ranks,
      groups: [],
      members: Object.fromEntries(
        ['a', 'b', 'c'].map((id) => [id, member(id, 0, { down: down.includes(id) })]),
      ),
    }) as unknown as TrackState;

  it('is the longest rank of those who stand in any state, or everyone standing with no ranks', () => {
    expect(tallestColumn([state([['a', 'b'], ['c']]), state([['a'], ['b'], ['c']])])).toBe(2);
    expect(tallestColumn([state([['a', 'b'], ['c']], ['a'])])).toBe(1);
    expect(tallestColumn([state(null, ['a'])])).toBe(2);
  });
});
