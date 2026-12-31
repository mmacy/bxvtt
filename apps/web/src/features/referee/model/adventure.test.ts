import { emptyContext, extendContextWithReferee } from '@bxvtt/shared/text';
import { describe, expect, it } from 'vitest';
import bell from '../../../../../../adventures/the-drowned-bell.json';
import {
  areaAt,
  areaCenter,
  asAdventure,
  doorNow,
  doorsAround,
  edgeKey,
  edgeRef,
  findArea,
  findLevel,
  transitionRef,
  trapBelief,
  trapState,
  trapStatus,
  type Adventure,
  type PlayRecord,
} from './adventure';
import {
  clauseRich,
  clauseText,
  conditionText,
  consequenceRich,
  consequenceText,
  encounterText,
  patternText,
  plainText,
  trapText,
  valuePart,
} from './describe';

const adventure = asAdventure(bell.payload as unknown as Record<string, unknown>) as Adventure;
const level1 = findLevel(adventure, 'priory', 1);
if (!level1) throw new Error('The Drowned Bell has no level 1.');
const ctx = extendContextWithReferee(emptyContext(), { adventure });

function record(partial: Partial<PlayRecord> = {}): PlayRecord {
  const none = new Set<string>();
  return {
    foundTraps: none,
    foundTricks: none,
    sprungTraps: none,
    removedTraps: none,
    unnoticedTraps: none,
    trapBeliefs: {},
    emptiedCaches: none,
    foundCaches: none,
    foundTransitions: none,
    resolvedEncounters: none,
    generatedTreasureAreas: none,
    generatedLairHoards: none,
    alertedAreas: none,
    explored: none,
    doors: {},
    areaTexts: new Map(),
    featureTexts: new Map(),
    ...partial,
  };
}

describe('edge keys', () => {
  it('names each edge once, from the cell on its south or east side', () => {
    expect(edgeKey(3, 4, 'south')).toBe('3,5:north');
    expect(edgeKey(3, 4, 'east')).toBe('4,4:west');
    expect(edgeKey(3, 4, 'west')).toBe('3,4:west');
    expect(edgeRef('priory', 2, 6, 17, 'east')).toBe('priory:2:7,17:west');
  });
});

describe('areas and doors', () => {
  it('finds the keyed area that holds a cell, and none in a corridor', () => {
    expect(areaAt(level1, 14, 22)?.name).toBe('Gatehouse stair');
    expect(areaAt(level1, 0, 0)).toBeNull();
  });

  it('lists the doors on an area’s walls with what lies beyond', () => {
    const guardroom = findArea(adventure, 'guardroom');
    if (!guardroom) throw new Error('no guardroom');
    const doors = doorsAround(level1, guardroom.area.cells, {}, 'priory');
    expect(doors.map((d) => d.direction).sort()).toEqual(['east', 'north']);
    expect(doors.every((d) => d.state === null)).toBe(true);
  });

  it('reads a door’s recorded state over the state it starts in', () => {
    const wardens = findArea(adventure, 'wardens_cell');
    if (!wardens) throw new Error('no warden’s cell');
    const spec = { kind: 'normal' as const, stuck: false, locked: true, starts_open: false, requires: null };
    expect(doorNow({ spec, state: null })).toMatchObject({ open: false, locked: true, secret: false });
    expect(
      doorNow({
        spec,
        state: {
          open: true,
          unlocked: true,
          unstuck: false,
          wedged: false,
          discovered: false,
          opened_by_party: true,
          known_stuck: false,
          known_not_locked: false,
          known_held: false,
          known_wizard_locked: false,
          wizard_lock_pick_failures: {},
        },
      }),
    ).toMatchObject({ open: true, locked: false });
    const secret = { ...spec, kind: 'secret' as const, locked: false };
    expect(doorNow({ spec: secret, state: null })).toMatchObject({ secret: true, found: false });
  });

  it('picks a cell inside the area to center on', () => {
    const chapter = findArea(adventure, 'chapter_house');
    if (!chapter) throw new Error('no chapter house');
    const [x, y] = areaCenter(chapter.area);
    expect(chapter.area.cells.some((c) => c[0] === x && c[1] === y)).toBe(true);
  });

  it('reports a trap removed over sprung over found', () => {
    const ref = 'priory:1:iron_chest';
    expect(trapStatus(record(), ref)).toBe('hidden');
    expect(trapStatus(record({ foundTraps: new Set([ref]) }), ref)).toBe('found');
    expect(trapStatus(record({ foundTraps: new Set([ref]), sprungTraps: new Set([ref]) }), ref)).toBe(
      'sprung',
    );
    expect(trapStatus(record({ sprungTraps: new Set([ref]), removedTraps: new Set([ref]) }), ref)).toBe(
      'removed',
    );
  });
});

describe('a trap the referee rules on', () => {
  const ref = 'priory:1:scriptorium';

  it('reads the engine record as armed, disarmed, or sprung', () => {
    expect(trapState(record(), ref)).toBe('armed');
    expect(trapState(record({ foundTraps: new Set([ref]) }), ref)).toBe('armed');
    expect(trapState(record({ sprungTraps: new Set([ref]) }), ref)).toBe('sprung');
    expect(trapState(record({ removedTraps: new Set([ref]) }), ref)).toBe('disarmed');
  });

  it('is not found to the players while the party never met it', () => {
    const unmet = { removedTraps: new Set([ref]), unnoticedTraps: new Set([ref]) };
    expect(trapState(record(unmet), ref)).toBe('disarmed');
    expect(trapStatus(record(unmet), ref)).toBe('hidden');
    const sprung = { sprungTraps: new Set([ref]), unnoticedTraps: new Set([ref]) };
    expect(trapStatus(record(sprung), ref)).toBe('hidden');
  });

  it('reads what the party last saw in the words of the control, and nothing when it has no belief', () => {
    expect(trapBelief(record(), ref)).toBeNull();
    expect(trapBelief(record({ trapBeliefs: { [ref]: 'found' } }), ref)).toBe('armed');
    expect(trapBelief(record({ trapBeliefs: { [ref]: 'sprung' } }), ref)).toBe('sprung');
    expect(trapBelief(record({ trapBeliefs: { [ref]: 'removed' } }), ref)).toBe('disarmed');
    expect(trapBelief(record({ trapBeliefs: { 'priory:1:other': 'found' } }), ref)).toBeNull();
  });
});

describe('descriptions', () => {
  it('describes trigger patterns and conditions by name', () => {
    const talk = adventure.triggers.find((t) => t.id === 'drain_folk_talk');
    expect(talk && patternText(talk.when, ctx)).toBe('The party enters the Drain Folk warren');
    expect(talk && clauseText({ pattern: talk.when, conditions: talk.conditions }, ctx, adventure)).toBe(
      'The party enters the Drain Folk warren, while the monsters of the Drain Folk warren are there and priory.hand isn\'t "taken".',
    );
    const winch = adventure.triggers.find((t) => t.id === 'sluice_runs');
    expect(winch && patternText(winch.when, ctx, adventure)).toBe(
      'The party selects "Turn the winch" in the sluice room',
    );
    const toll = adventure.triggers.find((t) => t.id === 'choir_toll');
    expect(toll && clauseText({ pattern: toll.when, conditions: toll.conditions }, ctx, adventure)).toBe(
      'The party enters the choir, while priory.prior isn\'t "laid_to_rest".',
    );
    const report = adventure.quests.find((q) => q.id === 'red_thumbs')?.objectives[1];
    expect(report && clauseText(report.when, ctx, adventure)).toBe(
      'The party returns to Hollin Ferry, while priory.gashnak is "beaten".',
    );
    expect(report && clauseRich(report.when, ctx, adventure)).toEqual([
      'The party returns to Hollin Ferry',
      ', while ',
      { flag: 'priory.gashnak' },
      ' is ',
      { value: 'beaten' },
      '.',
    ]);
    expect(
      conditionText(
        { condition_type: 'has_item', item_id: 'holy_water', consumes: true, negate: false },
        ctx,
      ),
    ).toBe('a member carries a vial of holy water, which is used up');
  });

  it('describes consequences and rewards, with party selectors in words', () => {
    const sluice = adventure.triggers.find((t) => t.id === 'sluice_runs');
    const lines = sluice?.consequences.map((c) => consequenceText(c, ctx, adventure));
    expect(lines).toEqual([
      'Set priory.sluice to "open".',
      'Open and unlock the door on the east side of cell 6, 17 on level 2.',
    ]);
    const first = sluice?.consequences[0];
    expect(first && consequenceRich(first, ctx, adventure)).toEqual([
      'Set ',
      { flag: 'priory.sluice' },
      ' to ',
      { value: 'open' },
      '.',
    ]);
    const reward = adventure.quests.find((q) => q.id === 'red_thumbs')?.rewards[1];
    expect(reward && consequenceText(reward, ctx, adventure)).toBe(
      'Award 100 experience points to each living member.',
    );
  });

  it('describes traps and keyed encounters', () => {
    const chest = findArea(adventure, 'wardens_cell')?.area.features.find((f) => f.id === 'iron_chest');
    expect(chest?.trap && trapText(chest.trap)).toBe(
      'It deals 2d4 damage. A save versus death ray or poison avoids it.',
    );
    const warden = findArea(adventure, 'wardens_cell')?.area.encounter;
    expect(warden && encounterText(warden, adventure)).toBe('Gashnak One-Ear and 2 goblins');
    const pit = findArea(adventure, 'bell_pit')?.area.encounter;
    expect(pit && encounterText(pit, adventure)).toBe(
      '1 drowned prior (seen as a robed corpse) and 2 zombies',
    );
  });
});

describe('flag values', () => {
  it('writes a value exactly as the adventure does, underscores and all', () => {
    const prior = adventure.triggers.find((t) => t.id === 'prior_falls')?.consequences[0];
    expect(prior && consequenceText(prior, ctx, adventure)).toBe('Set priory.prior to "laid_to_rest".');
  });

  it('reads a flag pattern by its key, and any value when the pattern names none', () => {
    expect(patternText({ pattern_type: 'flag_set', key: 'crypt.lever', value: 'pulled' }, ctx)).toBe(
      'crypt.lever is set to "pulled"',
    );
    expect(patternText({ pattern_type: 'flag_set', key: 'crypt.lever', value: null }, ctx)).toBe(
      'crypt.lever is set to any value',
    );
    expect(patternText({ pattern_type: 'flag_set', key: 'crypt.lever', value: true }, ctx)).toBe(
      'crypt.lever is set to true',
    );
  });

  it('notes the type of a value only when the same key uses the same text in two types', () => {
    const twoTypes = {
      ...adventure,
      triggers: [
        ...adventure.triggers,
        {
          id: 'count_text',
          when: { pattern_type: 'flag_set', key: 'crypt.count', value: '3' },
          conditions: [],
          repeatable: false,
          consequences: [{ command_type: 'set_flag', key: 'crypt.count', value: 3 }],
          narrative: null,
        },
      ],
    } as unknown as Adventure;
    expect(valuePart('crypt.count', '3', twoTypes)).toEqual({ value: '3', note: '(text)' });
    expect(valuePart('crypt.count', 3, twoTypes)).toEqual({ value: 3, note: '(number)' });
    expect(plainText([valuePart('crypt.count', 3, twoTypes)])).toBe('3 (number)');
    expect(valuePart('priory.prior', 'laid_to_rest', twoTypes)).toEqual({ value: 'laid_to_rest' });
  });
});

describe('wording in sentences', () => {
  it('names areas with an article and adventure items after their owner without one', async () => {
    const { areaInSentence } = await import('./describe');
    expect(areaInSentence('Gatehouse stair')).toBe('the gatehouse stair');
    expect(areaInSentence('Drain Folk warren')).toBe('the Drain Folk warren');
    expect(areaInSentence('The bell pit')).toBe('the bell pit');
    expect(areaInSentence('4. Old kitchen')).toBe('the old kitchen (4)');
    expect(areaInSentence('Guard post (5)')).toBe('the guard post (5)');
    const { default: toll } = await import('../../../../../../adventures/the-toll-bridge.json');
    const tollAdventure = asAdventure(toll.payload as unknown as Record<string, unknown>) as Adventure;
    const tollCtx = extendContextWithReferee(emptyContext(), { adventure: tollAdventure });
    const quest = tollAdventure.quests.find((q) => q.id === 'millers_strongbox');
    const kingsway = tollAdventure.quests.find((q) => q.id === 'open_the_kingsway');
    const find = quest?.objectives[0];
    expect(find && clauseText(find.when, tollCtx, tollAdventure)).toBe(
      "A member gets Miller Aske's strongbox.",
    );
    const portcullis = kingsway?.objectives.find((o) => o.id === 'raise_portcullis');
    // A flag pattern reads by its key, not by the event of the trigger that happens to set the flag.
    expect(portcullis && clauseText(portcullis.when, tollCtx, tollAdventure)).toBe(
      'bridge.portcullis is set to "raised".',
    );
  });
});

describe('a door held or wizard locked', () => {
  const spec = { kind: 'normal' as const, stuck: false, locked: false, starts_open: false, requires: null };
  const base = {
    open: false,
    wedged: false,
    discovered: false,
    unlocked: false,
    unstuck: false,
    opened_by_party: false,
    known_stuck: false,
    known_not_locked: false,
    known_held: false,
    known_wizard_locked: false,
    wizard_lock_pick_failures: {},
  };

  it('reads no hold and no lock on a door play never touched', () => {
    expect(doorNow({ spec, state: null })).toMatchObject({ heldUntilRound: null, wizardLocked: false });
  });

  it('reads a hold with the time it ends and whether the party knows of it', () => {
    const state = { ...base, held_until_round: 600, hold_caster_level: 3, known_held: true };
    expect(doorNow({ spec, state })).toMatchObject({ heldUntilRound: 600, knownHeld: true });
    expect(doorNow({ spec, state: { ...state, known_held: false } })).toMatchObject({ knownHeld: false });
  });

  it('reads a wizard lock the document starts the door with, and one that play lifted', () => {
    const written = { ...spec, wizard_lock_level: 5 };
    expect(doorNow({ spec: written, state: null }).wizardLocked).toBe(true);
    expect(doorNow({ spec: written, state: { ...base, wizard_lock_level: null } }).wizardLocked).toBe(false);
    expect(
      doorNow({ spec, state: { ...base, wizard_lock_level: 5, known_wizard_locked: true } }),
    ).toMatchObject({
      wizardLocked: true,
      knownWizardLocked: true,
    });
  });

  it('writes the reference of a hidden way as osrlib records it, with the side for a passage', () => {
    const stairs = { kind: 'stairs_down', position: [3, 3] } as never;
    const passage = { kind: 'passage', position: [18, 22], side: 'west' } as never;
    expect(transitionRef('priory', 2, stairs)).toBe('cell:priory:2:3,3');
    expect(transitionRef('priory', 2, passage)).toBe('cell:priory:2:18,22:west');
  });
});
