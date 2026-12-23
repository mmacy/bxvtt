import { describe, expect, it } from 'vitest';
import type { DoorMark, PlayerView } from '@bxvtt/shared/protocol';
import { afterDoorEvents } from './door-marks';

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

  it('leaves the marks alone at any other event', () => {
    const events = [event('stuck', 'east'), event('closed', 'south')];
    expect(afterDoorEvents(marks, view, events)).toEqual(marks);
  });
});
