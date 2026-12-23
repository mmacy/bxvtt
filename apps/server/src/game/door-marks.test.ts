import { describe, expect, it } from 'vitest';
import type { DoorMark, PlayerView } from '@bxvtt/shared/protocol';
import { afterDoorEvents, markRefusedDoor } from './door-marks';

const view = { location: { dungeon_id: 'cellar', level_number: 1 } } as PlayerView;
const mark = (edge: string, how: DoorMark['mark'], level_number = 1): DoorMark => ({
  dungeon_id: 'cellar',
  level_number,
  edge,
  mark: how,
});
const event = (code: string, direction: string) =>
  ({ event_type: 'door', code: `exploration.door.${code}`, x: 2, y: 3, direction }) as never;

describe('afterDoorEvents', () => {
  const marks = [mark('2,4:north', 'locked'), mark('3,3:west', 'stuck'), mark('2,4:north', 'locked', 2)];

  it('takes the mark off a door that opened and shut again in one command, on that level alone', () => {
    const events = [event('knocked', 'south'), event('swung_shut', 'south')];
    expect(afterDoorEvents(marks, view, events)).toEqual(marks.slice(1));
  });

  it('takes a locked mark off a door that somebody unlocked, and leaves a stuck one', () => {
    const events = [event('unlocked', 'south'), event('unlocked', 'east')];
    expect(afterDoorEvents(marks, view, events)).toEqual(marks.slice(1));
  });

  it.each(['not_locked', 'wizard_lock_dispelled'])('takes a locked mark off at %s', (code) => {
    expect(afterDoorEvents(marks, view, [event(code, 'south'), event(code, 'east')])).toEqual(marks.slice(1));
  });

  it('takes a stuck mark off a door whose hold somebody broke', () => {
    expect(afterDoorEvents(marks, view, [event('hold_broken', 'east')])).toEqual([marks[0], marks[2]]);
  });

  it('leaves the marks alone at any other event', () => {
    const events = [event('stuck', 'east'), event('closed', 'south')];
    expect(afterDoorEvents(marks, view, events)).toEqual(marks);
  });
});

describe('markRefusedDoor', () => {
  const edges = { '2,4:north': { kind: 'door', door_open: false }, '3,3:west': { kind: 'wall' } };
  const known = {
    location: { dungeon_id: 'cellar', level_number: 1, position: [2, 3] },
    explored: [{ dungeon_id: 'cellar', level_number: 1, edges }],
  } as unknown as PlayerView;
  const refuse = (marks: DoorMark[], direction: string, code: string) =>
    markRefusedDoor(marks, known, { command_type: 'open_door', direction }, [
      { code: `exploration.door.${code}`, params: {} },
    ]);

  it('says what the last refusal said', () => {
    expect(refuse([], 'south', 'stuck')).toEqual([mark('2,4:north', 'stuck')]);
    expect(refuse([mark('2,4:north', 'stuck')], 'south', 'locked')).toEqual([mark('2,4:north', 'locked')]);
  });

  it('takes a stuck mark off a door that turns out not to be stuck, and no other', () => {
    const others = [mark('2,4:north', 'stuck', 2), mark('5,5:west', 'stuck')];
    expect(refuse([mark('2,4:north', 'stuck'), ...others], 'south', 'not_stuck')).toEqual(others);
    expect(refuse([mark('2,4:north', 'locked')], 'south', 'not_stuck')).toEqual([
      mark('2,4:north', 'locked'),
    ]);
  });

  it('never marks what the players see as a wall, whatever the refusal', () => {
    expect(refuse([], 'east', 'stuck')).toEqual([]);
  });
});
