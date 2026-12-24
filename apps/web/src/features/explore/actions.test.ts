import type { EdgeView, Rejection } from '@bxvtt/shared/bxapi';
import type { Member } from '@bxvtt/shared/protocol';
import { emptyContext } from '@bxvtt/shared/text';
import { describe, expect, it, vi } from 'vitest';
import { canSendCommand, partyHere, type HereFeature, type PermissionContext } from '@/app';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { addFeatureAtParty, hereFeature, partyCell, pileView } from '@/app/testing/views';
import type { MenuEntry } from '@/ui';
import {
  cacheEntries,
  cacheMoreEntries,
  cacheSnippet,
  cacheTakeEntry,
  doorEntries,
  doorLoreText,
  doorsHere,
  doorTrap,
  entryLabel,
  featureUseEntry,
  openTrapsHere,
  lightEntries,
  lightUnavailableReason,
  searchEntries,
  townEntries,
  transitionAction,
  transitionDescription,
  treasureEntries,
  type ActionContext,
} from './actions';

/** An edge's empty rejection maps. */
const NO_MAPS = { listen_rejections: {}, pick_lock_rejections: {} };

/** The player Sam controls Brenna (a fighter) and Wren (a thief). Ruth, the referee, controls everyone. */
function context(role: 'player' | 'referee', prepare?: (snapshot: Snapshot) => void) {
  const snapshot = fixtureSnapshot('exploring', role);
  prepare?.(snapshot);
  const game = snapshot.game;
  if (game === null) throw new Error('The fixture has no game.');
  const permissions: PermissionContext = {
    userId: snapshot.user.id,
    role,
    game,
    settings: snapshot.table.settings,
    lens: true,
  };
  const run = vi.fn();
  const ctx: ActionContext = {
    view: game.view,
    here: partyHere(game.view),
    can: (type, member) => canSendCommand(permissions, type, member).allowed,
    permission: (type, act) => canSendCommand(permissions, type, undefined, act),
    run,
    text: emptyContext(),
  };
  return { ctx, run };
}

function find(entries: MenuEntry[], label: string): MenuEntry | undefined {
  for (const entry of entries) {
    if (entryLabel(entry) === label) return entry;
    if (entry.type === 'submenu') {
      const inner = find(entry.items, label);
      if (inner) return inner;
    }
  }
  return undefined;
}

function select(entries: MenuEntry[], label: string): void {
  const entry = find(entries, label);
  if (!entry || (entry.type !== undefined && entry.type !== 'item'))
    throw new Error(`No item named ${label}.`);
  entry.onSelect?.();
}

describe('doorEntries', () => {
  it('offers a closed door’s actions, with member actions for the members the player controls', () => {
    const { ctx, run } = context('player');
    const entries = doorEntries(ctx, 'north', { open: false, wedged: false });
    const labels = entries.map(entryLabel);
    expect(labels).toEqual([
      'Door to the north',
      'Open door',
      'Force door',
      'Pick lock: Wren',
      'Listen at door',
      'Wedge shut with a spike',
    ]);
    const force = find(entries, 'Force door');
    expect(force?.type === 'submenu' && force.items.map(entryLabel)).toEqual([
      'Wren (2 in 6)',
      'Brenna (1 in 6)',
    ]);
    select(entries, 'Pick lock: Wren');
    expect(run).toHaveBeenCalledWith(
      { command_type: 'pick_lock', direction: 'north', character_id: 'character-0002' },
      expect.objectContaining({ nothingText: expect.stringContaining('Wren') }),
    );
  });

  it('offers to close an open door, and nothing to close when it is wedged', () => {
    const { ctx } = context('player');
    expect(doorEntries(ctx, 'east', { open: true, wedged: false }).map(entryLabel)).toEqual([
      'Door to the east',
      'Close door',
      'Wedge open with a spike',
    ]);
    expect(doorEntries(ctx, 'east', { open: true, wedged: true }).map(entryLabel)).toEqual([
      'Door to the east',
    ]);
  });

  it('lists every member to a referee', () => {
    const { ctx } = context('referee');
    const force = find(doorEntries(ctx, 'north', { open: false, wedged: false }), 'Force door');
    expect(force?.type === 'submenu' && force.items).toHaveLength(4);
  });

  it('shows what the table learned about the door', () => {
    const { ctx } = context('player');
    const entries = doorEntries(
      ctx,
      'north',
      { open: false, wedged: false },
      { locked: true, heard: 'silence' },
    );
    expect(entryLabel(entries[1] ?? { type: 'separator' })).toBe(
      'The door is locked. No sound came from beyond the door.',
    );
  });
});

describe('doorLoreText', () => {
  it('names the members whose picks failed', () => {
    const party = context('player').ctx.view.party;
    expect(doorLoreText({ pickFailed: ['character-0002'] }, party)).toBe("Wren couldn't pick the lock.");
    expect(doorLoreText(undefined, party)).toBeNull();
  });
});

describe('searchEntries', () => {
  it('offers each kind of search with every living member, and sends the kind and the searcher', () => {
    const { ctx, run } = context('player');
    const entries = searchEntries(ctx);
    expect(entries.map(entryLabel)).toEqual([
      'Search for secret doors',
      'Search for room traps',
      'Search for construction tricks',
    ]);
    const traps = entries[1];
    if (traps?.type !== 'submenu') throw new Error('Expected a submenu.');
    expect(traps.items.map(entryLabel)).toEqual(['Brenna', 'Wren', 'Osric', 'Tamsin']);
    const first = traps.items[0];
    if (first?.type === undefined || first.type === 'item') first?.onSelect?.();
    expect(run).toHaveBeenCalledWith(
      { command_type: 'search', kind: 'room_traps', character_id: 'character-0001' },
      expect.anything(),
    );
  });
});

describe('cacheEntries', () => {
  const cache = hereFeature({ id: 'feature:chest', description: 'An iron-bound chest.', areaId: 'hall' });

  it('takes a cache in reach, and lets a thief check it for traps', () => {
    const { ctx, run } = context('player');
    const entries = cacheEntries(ctx, cache);
    expect(entries.map(entryLabel)).toEqual(['Take', 'Give all to one member', 'Check for traps: Wren']);
    select(entries, 'Take');
    expect(run).toHaveBeenCalledWith({ command_type: 'take_treasure', feature_id: 'feature:chest' });
  });

  it('offers to take anyway, or to disarm, a cache whose trap the party found', () => {
    const { ctx } = context('player');
    const trapped: HereFeature = { ...cache, trapState: 'found' };
    expect(cacheEntries(ctx, trapped).map(entryLabel)).toEqual([
      'Take anyway',
      'Give all to one member',
      'Disarm trap: Wren',
    ]);
  });

  it('offers nothing for a cache out of reach or emptied, because bxapi accepts none of the commands for it', () => {
    const { ctx } = context('player');
    expect(cacheEntries(ctx, { ...cache, inReach: false })).toEqual([]);
    expect(cacheEntries(ctx, { ...cache, emptied: true })).toEqual([]);
  });

  it('keeps taking apart from the other actions, which the scene panel puts under More', () => {
    const { ctx } = context('player');
    expect(cacheTakeEntry(ctx, cache)).toMatchObject({ label: 'Take' });
    expect(cacheTakeEntry(ctx, { ...cache, inReach: false })).toBeNull();
    expect(cacheMoreEntries(ctx, cache).map(entryLabel)).toEqual([
      'Give all to one member',
      'Check for traps: Wren',
    ]);
  });

  it('keeps Take for a guarded treasure, unavailable with the refusal, and offers nothing more', () => {
    const { ctx, run } = context('player');
    const guarded = { ...cache, guarded: true };
    const take = cacheTakeEntry(ctx, guarded);
    expect(take).toMatchObject({
      label: 'Take',
      disabled: true,
      disabledReason: 'That treasure is guarded.',
    });
    take?.onSelect?.();
    expect(run).not.toHaveBeenCalled();
    expect(cacheMoreEntries(ctx, guarded)).toEqual([]);
  });

  it('offers no trap action once the trap has sprung or been disarmed', () => {
    const { ctx } = context('player');
    expect(cacheMoreEntries(ctx, { ...cache, trapState: 'sprung' }).map(entryLabel)).toEqual([
      'Give all to one member',
    ]);
  });
});

describe('cacheSnippet', () => {
  it('names a treasure by the start of its description', () => {
    expect(cacheSnippet({ description: 'An iron-bound chest.' })).toBe('An iron-bound chest.');
    expect(cacheSnippet({ description: 'A casket of silver and crystal, its lid inlaid with pearl.' })).toBe(
      'A casket of silver and crystal, its lid…',
    );
    expect(cacheSnippet({ description: '' })).toBeNull();
  });
});

describe('giving a whole treasure to one member', () => {
  it('lists the members who may take it, and is left out when there is none', () => {
    const { ctx } = context('player');
    const chest = hereFeature({ id: 'feature:chest' });
    const label = 'Give all to one member';
    const takers = () => {
      const entry = find(cacheMoreEntries(ctx, chest), label);
      return entry?.type === 'submenu' ? entry.items.map(entryLabel) : null;
    };
    expect(takers()).toEqual(['Brenna', 'Wren', 'Osric', 'Tamsin']);
    const only = (allowed: string[]): void => {
      ctx.can = (type, member) =>
        type === 'take_treasure' && (member === undefined || allowed.includes(member));
    };
    only(['character-0002']);
    expect(takers()).toEqual(['Wren']);
    only([]);
    expect(takers()).toBeNull();
  });
});

describe('treasureEntries', () => {
  it('names the treasure and the dropped goods when both lie here, with the scene panel’s verbs', () => {
    const { ctx } = context('player');
    const here = ctx.here;
    if (!here) throw new Error('The party is in town.');
    const chest = hereFeature({ id: 'feature:chest' });
    here.caches = [chest, { ...chest, id: 'feature:emptied', emptied: true }];
    here.pile = pileView();
    const labels = treasureEntries(ctx).map(entryLabel);
    expect(labels).toEqual(
      expect.arrayContaining(['Treasure', 'Take', 'Dropped goods', 'Pick up dropped goods']),
    );
    // The emptied cache offers nothing, so the one left needs no number.
    expect(labels).not.toContain('Treasure 2');
    here.caches = [{ ...chest, emptied: true }];
    expect(treasureEntries(ctx).map(entryLabel)).toEqual(['Pick up dropped goods']);
  });

  it('names each treasure by its description when several lie here', () => {
    const { ctx } = context('player');
    const here = ctx.here;
    if (!here) throw new Error('The party is in town.');
    const chest = hereFeature({ id: 'feature:chest', description: 'An iron-bound chest.' });
    here.caches = [chest, { ...chest, id: 'feature:satchel', description: 'A rotted satchel.' }];
    here.pile = null;
    const labels = treasureEntries(ctx).map(entryLabel);
    expect(labels).toEqual(expect.arrayContaining(['An iron-bound chest.', 'A rotted satchel.']));
    expect(labels.filter((label) => label.startsWith('Treasure'))).toEqual([]);
  });

  it('numbers the rolled treasures, and leaves out the treasures out of reach', () => {
    const { ctx } = context('player');
    const here = ctx.here;
    if (!here) throw new Error('The party is in town.');
    here.caches = [
      hereFeature({ id: 'feature:far', inReach: false }),
      hereFeature({ id: 'feature:hoard' }),
      hereFeature({ id: 'feature:chest', description: 'An iron-bound chest.' }),
    ];
    here.pile = null;
    const labels = treasureEntries(ctx).map(entryLabel);
    expect(labels.filter((label) => label.startsWith('Treasure') || label.startsWith('An '))).toEqual([
      'Treasure 2',
      'An iron-bound chest.',
    ]);
  });
});

describe('lightEntries', () => {
  it('lights the torches the player’s members carry', () => {
    const { ctx, run } = context('player');
    const entries = lightEntries(ctx);
    expect(entries.map(entryLabel)).toEqual(['Brenna lights a torch']);
    select(entries, 'Brenna lights a torch');
    expect(run).toHaveBeenCalledWith(
      { command_type: 'light_source', character_id: 'character-0001', item_id: 'torch', until_lit: true },
      expect.anything(),
    );
  });
});

describe('the order of the Light menu', () => {
  it('has the viewer’s own characters before a friend’s', () => {
    const { ctx } = context('referee');
    const all = lightEntries(ctx).map(entryLabel);
    expect(all.length).toBeGreaterThan(1);
    const last = ctx.view.party.findLast((member) =>
      all.some((label) => label.startsWith(`${member.name} lights`)),
    );
    if (last === undefined) throw new Error('Nobody has a light.');
    expect(entryLabel(lightEntries({ ...ctx, own: [last.id] })[0] ?? { type: 'separator' })).toMatch(
      new RegExp(`^${last.name} lights`),
    );
  });
});

describe('lightUnavailableReason', () => {
  it('says no one has a light when no living member carries or burns one', () => {
    const { ctx } = context('player');
    const empty = { ...ctx, view: { ...ctx.view, party: [], effects: [] } };
    expect(lightUnavailableReason(empty, () => ({ allowed: true, reason: null }))).toBe(
      'No one in the party carries a torch or lantern.',
    );
  });

  it('gives the permission’s reason when a member holds a light the viewer may not use', () => {
    const { ctx } = context('player');
    const reason = 'Ruth plays Brenna.';
    const seen: string[] = [];
    const text = lightUnavailableReason(ctx, (memberId) => {
      seen.push(memberId);
      return { allowed: false, reason };
    });
    expect(text).toBe(reason);
    expect(seen).toContain('character-0001');
  });
});

describe('transitions', () => {
  it('names the action and the transition from its kind', () => {
    expect(transitionAction({ kind: 'stairs_down' })).toBe('Go down the stairs');
    expect(transitionDescription({ kind: 'stairs_up' })).toBe('Stairs up');
    expect(transitionDescription({ kind: 'chute' })).toBe("There's a chute here.");
    expect(transitionDescription({ kind: 'trapdoor' })).toBe("There's a trapdoor here.");
  });
});

describe('townEntries', () => {
  it('offers the way back to town only while the player view says the party can travel', () => {
    expect(
      townEntries(context('player', (s) => s.game && (s.game.view.can_travel_to_town = false)).ctx),
    ).toEqual([]);
    const { ctx, run } = context('player', (s) => s.game && (s.game.view.can_travel_to_town = true));
    const [entry, ...rest] = townEntries(ctx);
    expect(rest).toEqual([]);
    expect(entry && entryLabel(entry)).toBe('Return to town');
    if (entry?.type === undefined || entry.type === 'item') entry?.onSelect?.();
    expect(run).toHaveBeenCalledWith({ command_type: 'travel_to_town' });
  });

  it('offers nothing to a viewer who may not send the trip', () => {
    const { ctx } = context('player', (s) => {
      if (s.game) {
        s.game.view.can_travel_to_town = true;
        s.game.caller_user_id = null;
      }
      s.table.settings.caller_user_id = null;
    });
    expect(townEntries(ctx)).toEqual([]);
  });
});

const BRENNA = 'character-0001';
const WREN = 'character-0002';
const OSRIC = 'character-0003';
const TAMSIN = 'character-0004';
const PARTY_IDS = [BRENNA, WREN, OSRIC, TAMSIN];

const rejection = (code: string): Rejection => ({ code, params: {} });

/** A rejection map with the codes given for each member, and an empty entry for every other member. */
function memberMap(codes: Record<string, string[]>): Record<string, Rejection[]> {
  return Object.fromEntries(PARTY_IDS.map((id) => [id, (codes[id] ?? []).map(rejection)]));
}

/** The same code for every member except those left out. */
function allBut(code: string, except: string[] = []): Record<string, string[]> {
  return Object.fromEntries(PARTY_IDS.filter((id) => !except.includes(id)).map((id) => [id, [code]]));
}

/** Puts a door on the north side of the party's cell, with `fields` on top. */
function withNorthDoor(fields: Partial<EdgeView>): (snapshot: Snapshot) => void {
  return (snapshot) => {
    const { level, position } = partyCell(snapshot);
    level.edges[`${position[0]},${position[1]}:north`] = {
      kind: 'door',
      door_open: false,
      door_wedged: false,
      trap_state: null,
      listen_rejections: {},
      pick_lock_rejections: {},
      ...fields,
    };
  };
}

const CLOSED = { open: false, wedged: false };

describe('doorEntries, from the door’s rejection maps', () => {
  it('lists a member who already listened after the others, off, with the reason', () => {
    const { ctx, run } = context(
      'referee',
      withNorthDoor({ listen_rejections: memberMap({ [BRENNA]: ['exploration.listen.already_tried'] }) }),
    );
    const listen = find(doorEntries(ctx, 'north', CLOSED), 'Listen at door');
    if (listen?.type !== 'submenu') throw new Error('No list.');
    expect(listen.items.map(entryLabel)).toEqual(['Wren', 'Osric', 'Tamsin', 'Brenna']);
    expect(listen.items.at(-1)).toMatchObject({
      disabled: true,
      disabledReason: 'Brenna has already listened at this door.',
    });
    select(doorEntries(ctx, 'north', CLOSED), 'Wren');
    expect(run).toHaveBeenCalledWith(
      { command_type: 'listen_at_door', direction: 'north', character_id: WREN },
      expect.anything(),
    );
  });

  it('keeps the list when one member is left and another is refused', () => {
    const { ctx } = context(
      'player',
      withNorthDoor({ listen_rejections: memberMap({ [BRENNA]: ['exploration.listen.already_tried'] }) }),
    );
    const listen = find(doorEntries(ctx, 'north', CLOSED), 'Listen at door');
    expect(listen?.type === 'submenu' && listen.items.map(entryLabel)).toEqual(['Wren', 'Brenna']);
  });

  it('keeps Listen at door, disabled, with who already listened, when no one the viewer controls can', () => {
    const { ctx } = context(
      'player',
      withNorthDoor({
        listen_rejections: memberMap({
          [BRENNA]: ['exploration.listen.already_tried'],
          [WREN]: ['exploration.listen.already_tried'],
        }),
      }),
    );
    const listen = find(doorEntries(ctx, 'north', CLOSED), 'Listen at door');
    expect(listen).toMatchObject({
      disabled: true,
      disabledReason: 'Brenna and Wren have already listened at this door.',
    });
  });

  it('says everyone listened when every living member did', () => {
    const { ctx } = context(
      'referee',
      withNorthDoor({ listen_rejections: memberMap(allBut('exploration.listen.already_tried')) }),
    );
    expect(find(doorEntries(ctx, 'north', CLOSED), 'Listen at door')).toMatchObject({
      disabled: true,
      disabledReason: 'Everyone has already listened at this door.',
    });
  });

  it('puts the dark before an attempt already made', () => {
    const { ctx } = context(
      'player',
      withNorthDoor({
        listen_rejections: memberMap({
          [BRENNA]: ['exploration.action.requires_light'],
          [WREN]: ['exploration.listen.already_tried'],
        }),
      }),
    );
    expect(find(doorEntries(ctx, 'north', CLOSED), 'Listen at door')).toMatchObject({
      disabledReason: "It's too dark for Brenna. Wren has already listened at this door.",
    });
  });

  it('offers Pick lock to a thief whose entry is empty, with no thief skill test of the browser’s own', () => {
    const { ctx } = context(
      'player',
      withNorthDoor({
        pick_lock_rejections: memberMap({ [BRENNA]: ['exploration.lock.not_a_thief'] }),
      }),
    );
    expect(doorEntries(ctx, 'north', CLOSED).map(entryLabel)).toContain('Pick lock: Wren');
  });

  it('says a thief cannot try a lock again, and names no one who could never pick one', () => {
    const { ctx } = context(
      'player',
      withNorthDoor({
        pick_lock_rejections: memberMap({
          [BRENNA]: ['exploration.lock.not_a_thief'],
          [WREN]: ['exploration.lock.locked_out'],
        }),
      }),
    );
    expect(find(doorEntries(ctx, 'north', CLOSED), 'Pick lock')).toMatchObject({
      disabled: true,
      disabledReason: "Wren can't try this lock again until they gain a level.",
    });
  });

  it('leaves Pick lock out when the viewer controls no one who could pick a lock', () => {
    const { ctx } = context(
      'player',
      withNorthDoor({ pick_lock_rejections: memberMap(allBut('exploration.lock.not_a_thief', [OSRIC])) }),
    );
    // Sam controls Brenna and Wren only, and both are refused for a reason that is not a reason.
    const labels = doorEntries(ctx, 'north', CLOSED).map(entryLabel);
    expect(labels.some((label) => label.startsWith('Pick lock'))).toBe(false);
  });

  it('leaves Pick lock out once bxapi says the door has no lock', () => {
    const { ctx } = context(
      'player',
      withNorthDoor({
        pick_lock_rejections: memberMap({
          [BRENNA]: ['exploration.lock.not_a_thief'],
          [WREN]: ['exploration.lock.not_locked'],
        }),
      }),
    );
    const labels = doorEntries(ctx, 'north', CLOSED).map(entryLabel);
    expect(labels.some((label) => label.startsWith('Pick lock'))).toBe(false);
  });

  it('offers every living member the viewer controls at a door of a stored game, and the thieves for Pick lock', () => {
    const { ctx } = context('player', withNorthDoor({ listen_rejections: {}, pick_lock_rejections: {} }));
    const labels = doorEntries(ctx, 'north', CLOSED).map(entryLabel);
    expect(labels).toContain('Pick lock: Wren');
    const listen = find(doorEntries(ctx, 'north', CLOSED), 'Listen at door');
    expect(listen?.type === 'submenu' && listen.items.map(entryLabel)).toEqual(['Brenna', 'Wren']);
  });

  it('never reads what the lore remembers to decide who is offered', () => {
    const { ctx } = context('player', withNorthDoor({ listen_rejections: memberMap({}) }));
    // The lore says Wren failed a pick, and its line says so, but bxapi's map decides she is still offered.
    const lore = { pickFailed: [WREN] };
    const entries = doorEntries(ctx, 'north', CLOSED, lore);
    expect(find(entries, 'Pick lock: Wren')).toBeDefined();
    expect(entries.map(entryLabel)).toContain("Wren couldn't pick the lock.");
    const listen = find(entries, 'Listen at door');
    expect(listen?.type === 'submenu' && listen.items.map(entryLabel)).toEqual(['Brenna', 'Wren']);
  });
});

describe('a door with a trap the party knows', () => {
  it('reads the trap from the edge, and none from an edge without the field', () => {
    const { ctx } = context('player', withNorthDoor({ trap_state: 'found' }));
    expect(doorsHere(ctx.view)).toEqual([
      { direction: 'north', open: false, wedged: false, trap: 'found', held: false, wizardLocked: false },
    ]);
    expect(doorTrap({ trap_state: 'sprung' })).toBe('sprung');
    expect(doorTrap({ trap_state: 'removed' })).toBe('removed');
    expect(doorTrap({ trap_state: 'armed' as never })).toBeNull();
    expect(doorTrap({})).toBeNull();
    expect(doorTrap(null)).toBeNull();
  });

  it('reads a hold and a wizard lock the party knows of, and neither from a view without the fields', () => {
    const held = context('player', withNorthDoor({ door_held: true, door_wizard_locked: true })).ctx;
    expect(doorsHere(held.view)).toMatchObject([{ held: true, wizardLocked: true }]);
    const stored = context('player', withNorthDoor({ door_held: null })).ctx;
    expect(doorsHere(stored.view)).toMatchObject([{ held: false, wizardLocked: false }]);
  });

  it('lists a known trap beyond an open side, and no door, wall, or opening without one', () => {
    const { ctx } = context('player', (snapshot) => {
      const { level, position } = partyCell(snapshot);
      const [x, y] = position;
      level.edges[`${x},${y}:north`] = { kind: 'door', door_open: true, trap_state: 'found', ...NO_MAPS };
      level.edges[`${x + 1},${y}:west`] = { kind: 'open', trap_state: 'sprung', ...NO_MAPS };
      level.edges[`${x},${y + 1}:north`] = { kind: 'open', trap_state: null, ...NO_MAPS };
      level.edges[`${x},${y}:west`] = { kind: 'wall', ...NO_MAPS };
    });
    expect(openTrapsHere(ctx.view)).toEqual([{ direction: 'east', trap: 'sprung' }]);
  });

  it('keeps the label "Open door" for every trap state, and sends open_door', () => {
    for (const trap of ['found', 'sprung', 'removed', undefined] as const) {
      const { ctx, run } = context('player', withNorthDoor(trap ? { trap_state: trap } : {}));
      const entries = doorEntries(ctx, 'north', CLOSED);
      expect(find(entries, 'Open door')).toMatchObject({ icon: 'door-open' });
      select(entries, 'Open door');
      expect(run).toHaveBeenCalledWith({ command_type: 'open_door', direction: 'north' });
    }
  });
});

describe('searchEntries, from the view’s search rejections', () => {
  /** `search_rejections` where each member has the codes given for each kind. */
  function searchMap(codes: Record<string, Record<string, string[]>>) {
    return (snapshot: Snapshot) => {
      const { view } = partyCell(snapshot);
      view.search_rejections = Object.fromEntries(
        PARTY_IDS.map((id) => [
          id,
          Object.fromEntries(
            ['secret_doors', 'room_traps', 'construction'].map((kind) => [
              kind,
              (codes[id]?.[kind] ?? []).map(rejection),
            ]),
          ),
        ]),
      );
    };
  }

  it('turns a member off who already searched, for that kind only', () => {
    const { ctx } = context(
      'player',
      searchMap({ [BRENNA]: { secret_doors: ['exploration.search.already_tried'] } }),
    );
    const entries = searchEntries(ctx);
    const secret = entries[0];
    const traps = entries[1];
    if (secret?.type !== 'submenu') throw new Error('No list.');
    expect(secret.items.map(entryLabel)).toEqual(['Wren', 'Osric', 'Tamsin', 'Brenna']);
    expect(secret.items.at(-1)).toMatchObject({
      disabled: true,
      disabledReason: 'Brenna has already searched here for secret doors.',
    });
    expect(traps?.type === 'submenu' && traps.items.map(entryLabel)).toEqual([
      'Brenna',
      'Wren',
      'Osric',
      'Tamsin',
    ]);
  });

  it('keeps a kind nobody can search, disabled, with the reason', () => {
    const everyone = Object.fromEntries(
      PARTY_IDS.map((id) => [id, { secret_doors: ['exploration.search.already_tried'] }]),
    );
    const { ctx } = context('player', searchMap(everyone));
    const entries = searchEntries(ctx);
    expect(entries.map(entryLabel)).toEqual([
      'Search for secret doors',
      'Search for room traps',
      'Search for construction tricks',
    ]);
    expect(entries[0]).toMatchObject({
      disabled: true,
      disabledReason: 'Everyone has already searched here for secret doors.',
    });
    expect(entries[1]).not.toHaveProperty('disabled');
  });

  it('names the dark before the search already made, as the maintainer’s dwarf example does', () => {
    const { ctx } = context(
      'player',
      searchMap({
        [BRENNA]: { secret_doors: ['exploration.action.requires_light'] },
        [WREN]: { secret_doors: ['exploration.action.requires_light'] },
        [OSRIC]: { secret_doors: ['exploration.action.requires_light'] },
        [TAMSIN]: { secret_doors: ['exploration.search.already_tried'] },
      }),
    );
    expect(searchEntries(ctx)[0]).toMatchObject({
      disabledReason:
        "It's too dark for Brenna, Wren, and Osric. Tamsin has already searched here for secret doors.",
    });
  });

  it('lists every living member when the view has no search rejections, as a stored game does', () => {
    const { ctx } = context('player', (snapshot) => {
      const { view } = partyCell(snapshot);
      view.search_rejections = {};
    });
    const first = searchEntries(ctx)[0];
    expect(first?.type === 'submenu' && first.items).toHaveLength(4);
  });
});

describe('searchEntries, with a friend in a game with no referee', () => {
  const friend = { user_id: 'usr_ruth', name: 'Ruth' } as Member;

  it("asks the friend for their members' searches, and lists the ones bxapi would refuse off", () => {
    const { ctx, run } = context('player', (snapshot) => {
      const { view } = partyCell(snapshot);
      view.search_rejections = Object.fromEntries(
        PARTY_IDS.map((id) => [
          id,
          { secret_doors: id === TAMSIN ? [rejection('exploration.action.requires_light')] : [] },
        ]),
      );
    });
    const ask = vi.fn();
    const theirs = [OSRIC, TAMSIN];
    const entries = searchEntries({
      ...ctx,
      can: (_type, member) => member === undefined || !theirs.includes(member),
      friendOf: (_type, member) => (theirs.includes(member) ? friend : null),
      ask,
    });
    const [secret] = entries;
    if (secret?.type !== 'submenu') throw new Error('No list.');
    expect(secret.items.map(entryLabel)).toEqual([
      'Your characters',
      'Brenna',
      'Wren',
      'Ruth',
      'Osric',
      'Tamsin',
    ]);
    expect(secret.items[4]).toMatchObject({ description: 'Ask Ruth' });
    expect(secret.items[5]).toMatchObject({ disabled: true, disabledReason: "It's too dark for Tamsin." });
    expect(secret.items[5]).not.toHaveProperty('description');
    select([secret], 'Osric');
    expect(run).not.toHaveBeenCalled();
    expect(ask).toHaveBeenCalledWith({ command_type: 'search', kind: 'secret_doors', character_id: OSRIC });
  });
});

describe('cacheMoreEntries, from the treasure’s rejection maps', () => {
  /** A treasure the party found a trap on, with `fields` on top, and the cache `context` finds for it. */
  function trapped(fields: { inspect?: Record<string, string[]>; remove?: Record<string, string[]> }) {
    return context('player', (snapshot) => {
      addFeatureAtParty(snapshot, {
        id: 'feature:chest',
        description: 'An iron-bound chest.',
        trap_state: fields.remove ? 'found' : null,
        inspect_rejections: memberMap(fields.inspect ?? {}),
        remove_trap_rejections: memberMap(fields.remove ?? {}),
      });
    });
  }

  function cacheOf(ctx: ActionContext) {
    const cache = ctx.here?.caches.find((entry) => entry.id === 'feature:chest');
    if (!cache) throw new Error('The treasure is not here.');
    return cache;
  }

  it('offers Check for traps to the thief whose entry is empty', () => {
    const { ctx } = trapped({ inspect: { [BRENNA]: ['exploration.trap.not_a_thief'] } });
    expect(cacheMoreEntries(ctx, cacheOf(ctx)).map(entryLabel)).toContain('Check for traps: Wren');
  });

  it('keeps Check for traps, disabled, when the thief already checked', () => {
    const { ctx } = trapped({
      inspect: { [BRENNA]: ['exploration.trap.not_a_thief'], [WREN]: ['exploration.search.already_tried'] },
    });
    expect(find(cacheMoreEntries(ctx, cacheOf(ctx)), 'Check for traps')).toMatchObject({
      disabled: true,
      disabledReason: 'Wren has already checked this treasure for traps.',
    });
  });

  it('keeps Disarm trap, disabled, when the thief already tried', () => {
    const { ctx } = trapped({
      remove: { [BRENNA]: ['exploration.trap.not_a_thief'], [WREN]: ['exploration.search.already_tried'] },
    });
    expect(find(cacheMoreEntries(ctx, cacheOf(ctx)), 'Disarm trap')).toMatchObject({
      disabled: true,
      disabledReason: 'Wren has already tried to disarm this trap.',
    });
  });

  it('offers Disarm trap to a thief whose entry is empty', () => {
    const { ctx, run } = trapped({ remove: { [BRENNA]: ['exploration.trap.not_a_thief'] } });
    select(cacheMoreEntries(ctx, cacheOf(ctx)), 'Disarm trap: Wren');
    expect(run).toHaveBeenCalledWith(
      { command_type: 'remove_treasure_trap', feature_id: 'feature:chest', character_id: WREN },
      undefined,
    );
  });
});

describe('featureUseEntry', () => {
  const lever = hereFeature({ id: 'feature:aa', kind: 'custom', useLabel: 'Pull the lever' });
  /** The fixture's game predates `use_feature`, so it lists the command as the party's, as bxapi 0.19.0 does. */
  const withUse = (snapshot: Snapshot) => {
    const take = snapshot.game?.commands.find((command) => command.command_type === 'take_treasure');
    if (take === undefined) throw new Error('The fixture lists no take_treasure.');
    snapshot.game?.commands.push({ ...take, command_type: 'use_feature' });
  };

  it("works a feature with the author's label and its handle", () => {
    const { ctx, run } = context('player', withUse);
    const entry = featureUseEntry(ctx, lever);
    expect(entry).toMatchObject({ label: 'Pull the lever', disabled: false, disabledReason: null });
    entry?.onSelect?.();
    expect(run).toHaveBeenCalledWith({ command_type: 'use_feature', feature_id: 'feature:aa' });
  });

  it("keeps the button, unavailable with the author's refusal, while a gate refuses", () => {
    const { ctx } = context('player', withUse);
    const refusal: Rejection = {
      code: 'exploration.feature.gate_refused',
      params: { feature: 'feature:aa', refusal: 'The winch is locked' },
    };
    expect(featureUseEntry(ctx, { ...lever, useRejections: [refusal] })).toMatchObject({
      disabled: true,
      disabledReason: 'The winch is locked.',
    });
  });

  it('offers nothing for a feature without a use', () => {
    const { ctx } = context('player');
    expect(featureUseEntry(ctx, { ...lever, useLabel: '' })).toBeNull();
  });
});
