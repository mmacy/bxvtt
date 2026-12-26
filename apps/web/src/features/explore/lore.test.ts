import type { FeedEntry, GameEvent } from '@bxvtt/shared/protocol';
import { describe, expect, it } from 'vitest';
import {
  emptyLore,
  forgetHeardAtOpenDoors,
  learnFromEvents,
  learnFromFeed,
  learnFromRefusal,
  readStoredLore,
  useLoreStore,
  observeLocation,
  type PartyLocation,
} from './lore';

const at = (x: number, y: number, level = 1): PartyLocation => ({
  kind: 'dungeon',
  dungeon_id: 'priory',
  level_number: level,
  position: [x, y],
  facing: 'north',
});

const event = (fields: Record<string, unknown>) =>
  ({ visibility: 'player', ...fields }) as unknown as GameEvent;

describe('learnFromRefusal', () => {
  it('remembers a door that bxapi says is locked, on the side the party tried', () => {
    const lore = learnFromRefusal(
      emptyLore('s'),
      { command_type: 'open_door', direction: 'south' },
      [{ code: 'exploration.door.locked', params: {} }],
      at(2, 18),
    );
    // The south side of (2, 18) is the north side of (2, 19).
    expect(lore.doors['priory:1:2,19:north']).toEqual({ locked: true });
  });

  it('remembers who is locked out of a lock', () => {
    const lore = learnFromRefusal(
      emptyLore('s'),
      { command_type: 'pick_lock', direction: 'west', character_id: 'character-0002' },
      [{ code: 'exploration.lock.locked_out', params: { character: 'character-0002' } }],
      at(5, 5),
    );
    expect(lore.doors['priory:1:5,5:west']?.pickFailed).toEqual(['character-0002']);
  });

  it('learns nothing from a command without a direction', () => {
    const before = emptyLore('s');
    const after = learnFromRefusal(
      before,
      { command_type: 'search' },
      [{ code: 'exploration.door.locked', params: {} }],
      at(1, 1),
    );
    expect(after).toBe(before);
  });
});

describe('learnFromEvents', () => {
  it('follows a stuck door until it is forced open', () => {
    let lore = learnFromEvents(
      emptyLore('s'),
      [event({ event_type: 'door', code: 'exploration.door.stuck', x: 3, y: 4, direction: 'east' })],
      at(3, 4),
    );
    expect(lore.doors['priory:1:4,4:west']?.stuck).toBe(true);
    lore = learnFromEvents(
      lore,
      [event({ event_type: 'door', code: 'exploration.door.forced', x: 3, y: 4, direction: 'east' })],
      at(3, 4),
    );
    expect(lore.doors['priory:1:4,4:west']?.stuck).toBe(false);
  });

  it('records what a listener heard at the door beside the party', () => {
    const lore = learnFromEvents(
      emptyLore('s'),
      [
        event({
          event_type: 'listened',
          code: 'exploration.listen.heard',
          character_id: 'character-0001',
          direction: 'north',
        }),
      ],
      at(7, 7),
    );
    // Who heard it isn't kept: bxapi's `listen_rejections` says who it would refuse.
    expect(lore.doors['priory:1:7,7:north']).toEqual({ heard: 'noise' });
  });

  describe('what was heard at a door', () => {
    const KEY = 'priory:1:7,7:north';
    const listen = (member: string, code: 'heard' | 'silent') =>
      event({
        event_type: 'listened',
        code: `exploration.listen.${code}`,
        character_id: member,
        direction: 'north',
      });
    const door = (code: string) =>
      event({ event_type: 'door', code: `exploration.door.${code}`, x: 7, y: 7, direction: 'north' });
    const learn = (...events: GameEvent[]) => learnFromEvents(emptyLore('s'), events, at(7, 7)).doors[KEY];

    it('names each listener who heard nothing, until someone hears a noise', () => {
      const silent = [listen('character-0001', 'silent'), listen('character-0003', 'silent')];
      expect(learn(...silent)).toEqual({ heardNothing: ['character-0001', 'character-0003'] });
      expect(learn(...silent, listen('character-0002', 'heard'))).toEqual({ heard: 'noise' });
    });

    it('keeps a noise when a later listener hears nothing', () => {
      expect(learn(listen('character-0002', 'heard'), listen('character-0001', 'silent'))).toEqual({
        heard: 'noise',
      });
    });

    it.each(['opened', 'forced', 'knocked', 'hold_broken'])('goes when the door is %s', (code) => {
      const heard = listen('character-0002', 'heard');
      expect(learn(heard, door(code))).not.toHaveProperty('heard');
      expect(learn(listen('character-0001', 'silent'), door(code))).not.toHaveProperty('heardNothing');
      expect(learn(heard, door('stuck'))).toEqual({ heard: 'noise', stuck: true });
    });

    it('goes when the player view shows the door open', () => {
      const lore = learnFromEvents(emptyLore('s'), [listen('character-0002', 'heard')], at(7, 7));
      const view = (level_number: number, door_open: boolean) =>
        ({
          explored: [
            { dungeon_id: 'priory', level_number, edges: { '7,7:north': { kind: 'door', door_open } } },
          ],
        }) as unknown as Parameters<typeof forgetHeardAtOpenDoors>[1];
      expect(forgetHeardAtOpenDoors(lore, view(1, false))).toBe(lore);
      expect(forgetHeardAtOpenDoors(lore, view(2, true))).toBe(lore);
      expect(forgetHeardAtOpenDoors(lore, view(1, true)).doors[KEY]).toEqual({});
    });
  });

  it('learns nothing of who listened from a refusal, and reads only what it knows from a stored lore', () => {
    const refused = learnFromRefusal(
      emptyLore('s'),
      { command_type: 'listen_at_door', direction: 'north', character_id: 'character-0001' },
      [{ code: 'exploration.listen.already_tried', params: {} }],
      at(7, 7),
    );
    expect(refused.doors['priory:1:7,7:north']).toBeUndefined();
    const stored = {
      doors: { 'priory:1:7,7:north': { heard: 'silence', heardNothing: ['character-0001', 2] } },
    };
    window.sessionStorage.setItem('bxvtt.explore.lore.t.s', JSON.stringify(stored));
    expect(readStoredLore('t', 's').doors['priory:1:7,7:north']).toEqual({
      heardNothing: ['character-0001'],
    });
  });

  it('remembers a failed pick when bxapi accepts it and nothing unlocks', () => {
    const lore = learnFromEvents(emptyLore('s'), [], at(2, 2), {
      command_type: 'pick_lock',
      direction: 'east',
      character_id: 'character-0002',
    });
    expect(lore.doors['priory:1:3,2:west']?.pickFailed).toEqual(['character-0002']);
  });
});

describe('a pick at a door with no lock', () => {
  const command = { command_type: 'pick_lock', direction: 'east', character_id: 'character-0002' };

  it('does not mark the thief as having failed', () => {
    const noLock = event({
      event_type: 'door',
      code: 'exploration.door.not_locked',
      character_id: 'character-0002',
      x: 2,
      y: 2,
      direction: 'east',
    });
    const lore = learnFromEvents(emptyLore('s'), [noLock], at(2, 2), command);
    expect(lore.doors['priory:1:3,2:west']?.pickFailed).toBeUndefined();
  });

  it('keeps no memory of the refusal, because the map answers it', () => {
    const lore = learnFromRefusal(
      emptyLore('s'),
      command,
      [{ code: 'exploration.lock.not_locked', params: {} }],
      at(2, 2),
    );
    expect(lore.doors).toEqual({});
  });
});

describe('learnFromFeed', () => {
  const entry = (seq: number, revision: number, events: GameEvent[]) =>
    ({
      seq,
      created_at: '2026-11-22T05:18:28Z',
      user_id: null,
      visibility: 'everyone',
      to: [],
      kind: 'game',
      command_type: 'open_door',
      revision,
      session_id: 's',
      events,
      messages: [],
    }) as unknown as FeedEntry;

  it('visits each entry once as the feed grows, so the work is linear in its length', () => {
    const stats = { visited: 0 };
    const feed: FeedEntry[] = [];
    let lore = observeLocation(emptyLore('s'), 0, at(1, 1));
    for (let seq = 1; seq <= 5000; seq += 1) {
      feed.push(entry(seq, 0, []));
      lore = learnFromFeed(lore, feed, 's', 0, stats);
    }
    expect(stats.visited).toBe(5000);
    expect(lore.lastSeq).toBe(5000);
    // A call with nothing new visits nothing and returns the same lore.
    expect(learnFromFeed(lore, feed, 's', 0, stats)).toBe(lore);
    expect(stats.visited).toBe(5000);
  });

  it('reads each entry once, after this browser has seen its revision', () => {
    const opened = event({
      event_type: 'door',
      code: 'exploration.door.unlocked',
      x: 1,
      y: 1,
      direction: 'north',
    });
    let lore = observeLocation(emptyLore('s'), 4, at(1, 1));
    lore = learnFromFeed(lore, [entry(10, 5, [opened])], 's', 4);
    expect(lore.doors).toEqual({});
    lore = observeLocation(lore, 5, at(1, 1));
    lore = learnFromFeed(lore, [entry(10, 5, [opened])], 's', 5);
    expect(lore.doors['priory:1:1,1:north']).toEqual({ locked: false, unlocked: true });
    const again = learnFromFeed(lore, [entry(10, 5, [opened])], 's', 5);
    expect(again).toBe(lore);
  });
});

describe('stored lore', () => {
  it('keeps what the table learned across a reload of the page', () => {
    useLoreStore.setState({ byTable: {} });
    useLoreStore
      .getState()
      .update('tbl', 'ses', (lore) =>
        learnFromRefusal(
          lore,
          { command_type: 'open_door', direction: 'south' },
          [{ code: 'exploration.door.locked', params: {} }],
          at(2, 18),
        ),
      );
    // A reload starts with an empty store, and the first update reads what session storage kept.
    useLoreStore.setState({ byTable: {} });
    expect(readStoredLore('tbl', 'ses').doors).toEqual({ 'priory:1:2,19:north': { locked: true } });
    useLoreStore.getState().update('tbl', 'ses', (lore) => lore);
    expect(useLoreStore.getState().byTable['tbl']?.doors['priory:1:2,19:north']).toEqual({ locked: true });
  });
});

describe('light sources', () => {
  it('remembers what each member lit until it goes out', () => {
    let lore = learnFromEvents(
      emptyLore('s'),
      [
        event({
          event_type: 'light',
          code: 'exploration.light.lit',
          character_id: 'character-0003',
          source: 'lantern',
        }),
      ],
      at(1, 1),
    );
    expect(lore.lights).toEqual({ 'character-0003': 'lantern' });
    lore = learnFromEvents(
      lore,
      [
        event({
          event_type: 'light',
          code: 'exploration.light.expired',
          character_id: 'character-0003',
          source: 'lantern',
        }),
      ],
      at(1, 1),
    );
    expect(lore.lights).toEqual({});
  });
});
