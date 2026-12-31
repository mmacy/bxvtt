import { memberTest, redactForPlayers, type GameEvent } from '@bxvtt/shared/protocol';
import { contextFromPlayerView, emptyContext, type EventLine } from '@bxvtt/shared/text';
import { describe, expect, it } from 'vitest';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { fightEvents, summarizeFight, xpSentence } from './fight';
import {
  applyEvent,
  beatDuration,
  beatText,
  buildBeats,
  PACE,
  digestRound,
  monsterGroupsFromRound,
  roundMonsterGroups,
  sliceBeats,
  trackFromView,
  trackStates,
  sightChanges,
  groupLooks,
  type AnyEvent,
} from './playback';
import { beatCase } from './beats.fixtures';
import { BRENNA, HILD, withCompany } from './company.fixtures';

function battle() {
  const game = fixtureSnapshot('battle', 'player').game;
  if (!game) throw new Error('No game in the fixture.');
  return { view: game.view, encounter: game.view.encounter ?? null, party: game.view.party };
}

const p = (event: Record<string, unknown>): AnyEvent => ({ visibility: 'player', ...event }) as AnyEvent;

/** A round as bxapi reported it in a real game, trimmed to the parts that matter here. */
const round: AnyEvent[] = [
  p({ event_type: 'battle_round', code: 'battle.round.started', round: 2 }),
  p({
    event_type: 'initiative_rolled',
    code: 'combat.initiative.rolled',
    mode: 'side',
    entries: [],
    winner: 'party',
    order: ['character-0001', 'group-0001'],
  }),
  p({
    event_type: 'member_moved',
    code: 'battle.member.moved',
    character_id: 'character-0001',
    move: 'close',
    advance_feet: 35,
    group_id: 'group-0001',
    distance_feet: 5,
  }),
  p({
    event_type: 'member_moved',
    code: 'battle.member.moved',
    character_id: 'character-0002',
    move: 'close',
    advance_feet: 20,
    group_id: 'group-0001',
    distance_feet: 20,
  }),
  p({
    event_type: 'attack_rolled',
    code: 'combat.attack.hit',
    attacker_id: 'character-0001',
    defender_id: 'monster-0002',
    attack_name: 'Sword',
    roll: 15,
    modifier: -1,
    total: 14,
    required: 13,
    defender_ac: 6,
  }),
  p({
    event_type: 'damage_dealt',
    code: 'combat.damage.dealt',
    target_id: 'monster-0002',
    attacker_id: 'character-0001',
    amount: 6,
    rolls: [6],
    keys: [],
    non_regenerable: false,
  }),
  p({ event_type: 'death', code: 'combat.death.died', target_id: 'monster-0002' }),
  p({
    event_type: 'attack_rolled',
    code: 'combat.attack.hit',
    attacker_id: 'monster-0001',
    defender_id: 'character-0001',
    attack_name: 'weapon',
    roll: 17,
    modifier: 0,
    total: 17,
    required: 14,
    defender_ac: 4,
  }),
  p({
    event_type: 'damage_dealt',
    code: 'combat.damage.dealt',
    target_id: 'character-0001',
    attacker_id: 'monster-0001',
    amount: 3,
    rolls: [3],
    keys: [],
    non_regenerable: false,
  }),
  {
    event_type: 'morale_checked',
    code: 'combat.morale.broke',
    visibility: 'referee',
    subject: 'group-0001',
    score: 7,
    roll: 9,
    modifier: 0,
    held: false,
  },
  p({ event_type: 'monster_fled', code: 'battle.side.fled', group_id: 'group-0001' }),
  {
    event_type: 'effect_ticked',
    code: 'effects.effect.ticked',
    visibility: 'referee',
    effect_id: 'effect-0001',
    kind: 'x',
    target_ref: 'y',
    round: 2,
  },
];

describe('sliceBeats', () => {
  it('joins an attack with its damage, and moves made together', () => {
    const slices = sliceBeats(round.filter((e) => e.visibility === 'player'));
    expect(slices.map((s) => s.map((e) => e.event_type))).toEqual([
      ['battle_round'],
      ['initiative_rolled'],
      ['member_moved', 'member_moved'],
      ['attack_rolled', 'damage_dealt'],
      ['death'],
      ['attack_rolled', 'damage_dealt'],
      ['monster_fled'],
    ]);
  });
});

describe('buildBeats', () => {
  const lookup = (id: string) => (id.startsWith('monster-') ? 'group-0001' : null);

  it('keeps referee events out of a player’s playback and bookkeeping out of everyone’s', () => {
    const { view } = battle();
    const ctx = contextFromPlayerView(view);
    const player = buildBeats(round, ctx, { includeReferee: false, lookup });
    const referee = buildBeats(round, ctx, { includeReferee: true, lookup });
    // A beat can join a referee event with the public one that says the same, so this looks inside every beat.
    const hidden = (beats: ReturnType<typeof buildBeats>) =>
      beats
        .flatMap((b) => [...b.events, ...(b.applies ?? [])])
        .filter((e) => e.visibility === 'referee')
        .map((e) => e.event_type);
    expect(hidden(player)).toEqual([]);
    expect(hidden(referee)).toContain('morale_checked');
    expect(player.some((b) => b.events.some((e) => e.event_type === 'monster_fled'))).toBe(true);
    expect(referee.flatMap((b) => b.events).some((e) => e.event_type === 'effect_ticked')).toBe(false);
  });

  it('floats damage over the target token and shows the attack roll', () => {
    const { view } = battle();
    const beats = buildBeats(round, contextFromPlayerView(view), { includeReferee: false, lookup });
    const hit = beats.find((b) => b.roll !== null && b.focus[0] === 'character-0001');
    expect(hit?.pops).toEqual([{ tokenId: 'group-0001', kind: 'damage', text: '−6' }]);
    expect(hit?.roll).toEqual({ natural: 15, modifier: -1, total: 14, hit: true });
    expect(hit?.lines[0]?.text).toMatch(/Brenna hits/);
  });

  it('names a group by how many were alive at each beat', () => {
    const ctx = emptyContext();
    ctx.groups['group-0001'] = { label: 'goblin', labelPlural: 'goblins', count: 1, size: 2 };
    const moved = (distance: number) =>
      p({
        event_type: 'group_moved',
        code: 'battle.group.moved',
        group_id: 'group-0001',
        distance_feet: distance,
      });
    const events = [
      moved(10),
      p({ event_type: 'death', code: 'combat.death.died', target_id: 'monster-0001' }),
      moved(5),
    ];
    const beats = buildBeats(events, ctx, {
      includeReferee: false,
      lookup,
      groupCounts: { alive: { 'group-0001': 2 }, monsterGroups: { 'monster-0001': 'group-0001' } },
    });
    const lines = beats.flatMap((beat) => beat.lines.map((line) => line.text));
    expect(lines.filter((text) => text.includes('feet away'))).toEqual([
      'The goblins are 10 feet away.',
      'The goblin is 5 feet away.',
    ]);
  });
});

describe('a retainer who deserts as their employer falls', () => {
  const lookup = (id: string) => (id.startsWith('monster-') ? 'group-0001' : null);
  const events = [
    ...round.slice(7, 9),
    p({ event_type: 'death', code: 'combat.death.died', target_id: BRENNA }),
    p({
      event_type: 'control_changed',
      code: 'session.retainer.deserting',
      character_id: HILD,
      controller_id: null,
      previous_controller_id: BRENNA,
      cause: null,
    }),
  ];

  it('starts to desert in a beat after the blow', () => {
    const view = withCompany('battle', 'player').game?.view;
    if (!view) throw new Error('No game in the fixture.');
    const beats = buildBeats(events, contextFromPlayerView(view), { includeReferee: false, lookup });
    const start = trackFromView(view.encounter ?? null, view.party, view);
    const states = trackStates(start, beats, lookup);
    const deserting = states.map((state) => state.members[HILD]?.deserting === true);
    const fell = beats.findIndex((beat) => beat.events.some((event) => event.event_type === 'death'));
    const deserts = beats.findIndex((beat) =>
      beat.events.some((event) => event.event_type === 'control_changed'),
    );
    expect(fell).toBeGreaterThanOrEqual(0);
    expect(deserts).toBeGreaterThan(fell);
    expect(beats[deserts]?.lines.map((line) => line.text).join(' ')).toMatch(/Hild/);
    expect(deserting.indexOf(true)).toBeGreaterThan(fell);
    expect(deserting.at(-1)).toBe(true);
  });
});

describe('a desertion as bxapi states it', () => {
  const lookup = (id: string) => (id.startsWith('monster-') ? 'group-0001' : null);
  const fell = p({ event_type: 'death', code: 'combat.death.died', target_id: BRENNA });
  const terms = p({
    event_type: 'retainer_set',
    code: 'session.retainer.set',
    character_id: HILD,
    employer_id: BRENNA,
    wage_cp_per_day: 50,
    treasure_share_pct: 0,
    xp_share_pct: 50,
    owed_cp: 0,
    deserting: true,
  });
  const orders = p({
    event_type: 'control_changed',
    code: 'session.retainer.deserting',
    character_id: HILD,
    controller_id: null,
    previous_controller_id: BRENNA,
    cause: 'employer_fell',
  });
  const removed = p({
    event_type: 'member_removed',
    code: 'session.party.member_removed',
    character_id: HILD,
    name: 'Hild',
    kind: 'retainer',
    reason: 'deserted',
    removed_with: null,
  });

  /** The beats' lines about the desertion, and the beat at which the badge comes. */
  function played(events: Parameters<typeof buildBeats>[0]) {
    const view = withCompany('battle', 'player').game?.view;
    if (!view) throw new Error('No game in the fixture.');
    const beats = buildBeats(events, contextFromPlayerView(view), { includeReferee: false, lookup });
    const start = trackFromView(view.encounter ?? null, view.party, view);
    const states = trackStates(start, beats, lookup).map((state) => state.members[HILD]?.deserting === true);
    const told = beats.flatMap((beat, index) =>
      beat.lines.filter((line) => /desert/.test(line.text)).map((line) => ({ index, text: line.text })),
    );
    // The first state is the one before any beat.
    return { told, badge: states.indexOf(true) - (states.length - beats.length) };
  }

  it('is one beat, with the badge at that beat', () => {
    const { told, badge } = played([fell, terms, orders]);
    expect(told.map((line) => line.text)).toEqual([
      'Hild has lost their employer, Brenna, and is deserting.',
    ]);
    expect(badge).toBe(told[0]?.index);
  });

  it('shows the badge for a deserter whose orders the referee already gave', () => {
    const { told, badge } = played([fell, terms]);
    expect(told.map((line) => line.text)).toEqual(['Hild is deserting.']);
    expect(badge).toBe(told[0]?.index);
  });

  it('is one beat when they leave in the same round', () => {
    const { told, badge } = played([fell, terms, orders, round[7] as never, removed]);
    expect(told).toHaveLength(1);
    expect(told[0]?.text).toMatch(/deserts the party/);
    expect(badge).toBe(told[0]?.index);
  });
});

describe('the pace of a beat', () => {
  const line = (text: string, detail?: string): EventLine => ({
    text,
    detail,
    category: 'battle',
    tone: 'neutral',
    icon: 'sword',
    actorIds: [],
    code: 'test',
    eventType: 'test',
    visibility: 'player',
  });

  it('gives a line reading time in proportion to its length, between a floor and a ceiling', () => {
    const short = beatDuration([line('Round 2 begins.')], []);
    const attack = line(
      'Mazpar misses a goblin with a dagger.',
      'Rolled 6 +1 = 7, needed 13 against armour class 6.',
    );
    expect(short).toBe(PACE.minMs);
    expect(beatDuration([attack], [])).toBe(PACE.settleMs + beatText([attack]).length * PACE.perCharMs);
    expect(beatDuration([attack], [])).toBeGreaterThan(2000);
    const wall = Array.from({ length: 6 }, () => attack);
    expect(beatDuration(wall, [])).toBe(PACE.maxMs);
  });

  it('counts the text the strip shows: the first line, its numbers, two more lines, and how many it leaves out', () => {
    const lines = [line('One.', '1 + 1'), line('Two.'), line('Three.'), line('Four.'), line('Five.')];
    expect(beatText(lines)).toBe('One. 1 + 1 Two. Three. And 2 more.');
  });

  it('holds a death and a spell longer than a miss of the same length', () => {
    const text = [line('A goblin falls.')];
    const miss = beatDuration(text, [p({ event_type: 'attack_rolled', code: 'combat.attack.missed' })]);
    const death = beatDuration(text, [p({ event_type: 'death', code: 'combat.death.died' })]);
    const spell = beatDuration(text, [p({ event_type: 'spell_cast', code: 'magic.spell.cast' })]);
    const end = beatDuration(text, [p({ event_type: 'battle_ended', code: 'battle.ended.victory' })]);
    expect(death - miss).toBe(PACE.holdMs.death);
    expect(spell - miss).toBe(PACE.holdMs.spell);
    expect(end - miss).toBe(PACE.holdMs.end);
  });

  it('plays a member gaining the dead condition and dying as one beat, held as a death', () => {
    const { view } = battle();
    const events = [
      p({
        event_type: 'condition_gained',
        code: 'effects.condition.gained',
        target_id: 'character-0001',
        condition: 'dead',
      }),
      p({ event_type: 'death', code: 'combat.death.died', target_id: 'character-0001' }),
    ];
    const beats = buildBeats(events, contextFromPlayerView(view), {
      includeReferee: false,
      lookup: () => null,
    });
    expect(beats).toHaveLength(1);
    expect(beats[0]?.events).toHaveLength(2);
    expect(beats[0]?.durationMs).toBe(PACE.minMs + PACE.holdMs.death);
  });

  it('paces a real round so each attack can be read, in about twenty seconds at normal speed', () => {
    const { view } = battle();
    const lookup = (id: string) => (id.startsWith('monster-') ? 'group-0001' : null);
    const beats = buildBeats(round, contextFromPlayerView(view), { includeReferee: false, lookup });
    for (const beat of beats.filter((b) => b.roll !== null))
      expect(beat.durationMs).toBeGreaterThanOrEqual(2000);
    const total = beats.reduce((sum, beat) => sum + beat.durationMs, 0);
    expect(total).toBeGreaterThan(8000);
    expect(total).toBeLessThan(20_000);
  });
});

describe('the battlefield during playback', () => {
  it('moves members, lowers hit points, and counts the slain', () => {
    const { encounter, party } = battle();
    const lookup = () => 'group-0001';
    const start = trackFromView(encounter, party);
    const brenna = start.members['character-0001'];
    if (!brenna || brenna.hp === null) throw new Error('No Brenna.');
    let state = start;
    for (const event of round) state = applyEvent(state, event, lookup);
    expect(state.members['character-0001']?.advance).toBe(35);
    expect(state.members['character-0001']?.hp).toBe(brenna.hp - 3);
    expect(state.groups['group-0001']?.count).toBe((start.groups['group-0001']?.count ?? 0) - 1);
    expect(state.groups['group-0001']?.fleeing).toBe(true);
    // The start state is never changed.
    expect(start.members['character-0001']?.advance).toBe(0);
  });

  it("sets a member's hit points from the players' report of them", () => {
    const { encounter, party } = battle();
    const lookup = () => 'group-0001';
    const start = trackFromView(encounter, party);
    const report = p({
      event_type: 'hit_points_reported',
      code: 'combat.state.hit_points',
      target_id: 'character-0001',
      current_hp: 2,
      max_hp: 9,
    });
    expect(applyEvent(start, report, lookup).members['character-0001']).toMatchObject({ hp: 2, maxHp: 9 });
  });

  it('gives a state for every beat', () => {
    const { view, encounter, party } = battle();
    const lookup = () => 'group-0001';
    const beats = buildBeats(round, contextFromPlayerView(view), { includeReferee: false, lookup });
    expect(trackStates(trackFromView(encounter, party), beats, lookup)).toHaveLength(beats.length);
  });
});

describe('fleeing and escaping groups', () => {
  const lookup = () => 'group-0001';
  const fled = p({ event_type: 'monster_fled', code: 'battle.side.fled', group_id: 'group-0001' });
  const escaped = p({ event_type: 'monster_escaped', code: 'battle.side.escaped', group_id: 'group-0001' });

  it('keeps a fleeing group on the track until it escapes', () => {
    const { encounter, party } = battle();
    const start = trackFromView(encounter, party);
    const running = applyEvent(start, fled, lookup);
    expect(running.groups['group-0001']).toMatchObject({ fleeing: true, fled: false });
    expect(applyEvent(running, escaped, lookup).groups['group-0001']).toMatchObject({
      fleeing: true,
      fled: true,
    });
  });

  it('starts a group that the view shows running as fleeing', () => {
    const { encounter, party } = battle();
    if (!encounter) throw new Error('No encounter in the fixture.');
    const running = { ...encounter, groups: encounter.groups.map((group) => ({ ...group, fleeing: true })) };
    expect(trackFromView(running, party).groups['group-0001']?.fleeing).toBe(true);
  });

  it('sums up a group that got away as escaped, not as fleeing', () => {
    expect(digestRound([fled, escaped], lookup)).toMatchObject({ fleeing: [], escaped: ['group-0001'] });
  });
});

describe('the melee on the track during playback', () => {
  const lookup = () => 'group-0001';
  /** The fixture's battle, with the whole party in melee with the goblins 5 feet past the line, as before round 3 of seed 7. */
  function engaged() {
    const { encounter, party } = battle();
    if (!encounter) throw new Error('No encounter in the fixture.');
    const ids = party.map((m) => m.id);
    const start = trackFromView(
      {
        ...encounter,
        advance_feet: Object.fromEntries(ids.map((id) => [id, 25])),
        groups: encounter.groups.map((g) => ({ ...g, distance_feet: 30, front_rank: ids })),
      },
      party,
    );
    return { start, ids };
  }

  /** A group's move as osrlib 2.16.0 reports it, with the ranks after the move. */
  const moved = (distance: number, frontRank: string[], ranks: string[][]) =>
    p({
      event_type: 'group_moved',
      code: 'battle.group.moved',
      group_id: 'group-0001',
      distance_feet: distance,
      ranks,
      front_rank: ranks[0] ?? [],
      group_front_ranks: { 'group-0001': frontRank },
    });

  it('takes a group that breaks and runs out of melee when its move says so (seed 7, round 3)', () => {
    const { start, ids } = engaged();
    // The events of that round, up to the goblin's move.
    const fled = applyEvent(
      start,
      p({ event_type: 'monster_fled', code: 'battle.side.fled', group_id: 'group-0001' }),
      lookup,
    );
    // It broke, but it still stands where it fought until it moves.
    expect(fled.groups['group-0001']).toMatchObject({ fleeing: true, frontRank: ids });
    const ran = applyEvent(fled, moved(90, [], [ids]), lookup);
    expect(ran.groups['group-0001']).toMatchObject({ distance: 90, fleeing: true, frontRank: [] });
  });

  it('leaves the melee as the view had it for a move recorded before the events stated ranks', () => {
    const { start, ids } = engaged();
    const ran = applyEvent(
      start,
      p({ event_type: 'group_moved', code: 'battle.group.moved', group_id: 'group-0001', distance_feet: 90 }),
      lookup,
    );
    expect(ran.groups['group-0001']).toMatchObject({ distance: 90, frontRank: ids });
  });

  /** Seed 7, round 3: the goblin breaks, runs to 90 feet, and then takes a blow struck as it turned (R-12). */
  function blowOnTheRun(code: 'combat.attack.hit' | 'combat.attack.missed') {
    const { start, ids } = engaged();
    const { view } = battle();
    const [attacker] = ids;
    if (!attacker) throw new Error('The fixture needs a member.');
    const events = [
      p({ event_type: 'monster_fled', code: 'battle.side.fled', group_id: 'group-0001' }),
      moved(90, [], [ids]),
      p({
        event_type: 'attack_rolled',
        code,
        attacker_id: attacker,
        defender_id: 'monster-0002',
        attack_name: 'Dagger',
        roll: 16,
        modifier: 2,
        total: 18,
        defender_retreating: true,
      }),
      ...(code === 'combat.attack.hit'
        ? [
            p({
              event_type: 'damage_dealt',
              code: 'combat.damage.dealt',
              target_id: 'monster-0002',
              attacker_id: attacker,
              amount: 4,
              rolls: [4],
              keys: [],
              non_regenerable: false,
            }),
          ]
        : []),
    ];
    const beats = buildBeats(events, contextFromPlayerView(view), { includeReferee: false, lookup });
    const states = trackStates(start, beats, lookup);
    const at = beats.findIndex((beat) => beat.roll !== null);
    return { attacker, beats, blow: beats[at], state: states[at] };
  }

  it('leaves a group struck as it turned to run where its move put it, and pops the damage there (R-12)', () => {
    const { attacker, blow, state } = blowOnTheRun('combat.attack.hit');
    expect(blow?.pops).toEqual([{ tokenId: 'group-0001', kind: 'damage', text: '−4' }]);
    expect(blow?.focus).toEqual([attacker, 'group-0001']);
    expect(blow?.roll).toEqual({ natural: 16, modifier: 2, total: 18, hit: true });
    expect(state?.groups['group-0001']).toMatchObject({ distance: 90, fleeing: true, frontRank: [] });
  });

  it('words the blow with the moment the group turned to run, with the dice under it (R-4, R-12, R-13)', () => {
    const { beats } = blowOnTheRun('combat.attack.hit');
    expect(beats.map((beat) => beat.lines.map((line) => line.text))).toEqual([
      ["The goblins' morale breaks."],
      ['The goblins are 90 feet away.'],
      ['Brenna hits Goblin 2 from behind with a dagger for 4 damage.'],
    ]);
    expect(beats[2]?.lines[0]?.detail).toBe('Rolled 16 +2 = 18. Damage dice: 4.');
  });

  it('pops a miss on a group struck at as it turned to run, where its move put it (R-12)', () => {
    const { blow, state } = blowOnTheRun('combat.attack.missed');
    expect(blow?.pops).toEqual([{ tokenId: 'group-0001', kind: 'miss', text: 'Miss' }]);
    expect(state?.groups['group-0001']).toMatchObject({ distance: 90, frontRank: [] });
  });

  describe('a monster’s attack on a member who declared a retreat (R-11)', () => {
    const hit = (extra: Record<string, unknown> = {}) =>
      p({
        event_type: 'attack_rolled',
        code: 'combat.attack.hit',
        attacker_id: 'monster-0001',
        defender_id: 'character-0002',
        attack_name: 'Club',
        defender_retreating: true,
        ...extra,
      });
    const damage = p({
      event_type: 'damage_dealt',
      code: 'combat.damage.dealt',
      target_id: 'character-0002',
      attacker_id: 'monster-0001',
      amount: 3,
      rolls: [3],
      keys: [],
      non_regenerable: false,
    });

    it('says the blow on a retreating member came from behind, and shows a player no numbers', () => {
      const { view } = battle();
      const ctx = contextFromPlayerView(view);
      const name = ctx.members['character-0002']?.name;
      // A player's copy of a monster's attack keeps `defender_retreating` and loses the numbers.
      const numbers = { roll: 14, modifier: 0, total: 14, required: 12, defender_ac: 4, natural: 14 };
      const { events } = redactForPlayers(
        [hit(numbers), damage] as unknown as GameEvent[],
        ['', ''],
        memberTest(Object.keys(ctx.members)),
      );
      expect(events[0]).toMatchObject({ defender_retreating: true });
      expect(events[0]).not.toHaveProperty('roll');
      const beats = buildBeats(events as AnyEvent[], ctx, { includeReferee: false, lookup });
      expect(beats).toHaveLength(1);
      expect(beats[0]?.lines[0]?.text).toBe(`Goblin 1 hits ${name} from behind with a club for 3 damage.`);
      expect(beats[0]?.lines[0]?.detail).toBeUndefined();
      expect(beats[0]?.roll).toBeNull();
    });

    it('shows the referee the dice on the same line', () => {
      const { view } = battle();
      const ctx = contextFromPlayerView(view);
      const name = ctx.members['character-0002']?.name;
      const numbers = { roll: 14, modifier: 0, total: 14, required: 12, defender_ac: 4, natural: 14 };
      const beats = buildBeats([hit(numbers), damage], ctx, { includeReferee: true, lookup });
      expect(beats[0]?.lines[0]?.text).toBe(`Goblin 1 hits ${name} from behind with a club for 3 damage.`);
      expect(beats[0]?.lines[0]?.detail).toContain('Rolled 14');
    });
  });

  it('keeps the melee of a group that closes in, as its move states it', () => {
    const { start, ids } = engaged();
    const closer = applyEvent(start, moved(28, ids, [ids]), lookup);
    expect(closer.groups['group-0001']?.frontRank).toEqual(ids);
  });

  it('closes up the rows behind a member who dies when the ranks event says so, and drops their place', () => {
    const { start, ids } = engaged();
    const [first, ...rest] = ids;
    if (!first) throw new Error('The fixture needs a member.');
    const died = applyEvent(
      start,
      p({ event_type: 'death', code: 'combat.death.died', target_id: first }),
      lookup,
    );
    // The death alone changes no rank: the engine states the new ones right after it.
    expect(died.groups['group-0001']?.frontRank).toEqual(ids);
    expect(died.members[first]?.advance).toBeNull();
    const closed = applyEvent(
      died,
      p({
        event_type: 'party_ranks_changed',
        code: 'battle.ranks.changed',
        ranks: [rest],
        front_rank: rest,
        group_front_ranks: { 'group-0001': rest },
      }),
      lookup,
    );
    expect(closed.groups['group-0001']?.frontRank).toEqual(rest);
    expect(closed.ranks).toEqual([rest]);
    expect(closed.partyFrontRank).toEqual(rest);
  });
});

describe('a monster that gets back up', () => {
  it('counts it on its group again', () => {
    const { encounter, party } = battle();
    const lookup = () => 'group-0001';
    const start = trackFromView(encounter, party);
    const count = start.groups['group-0001']?.count ?? 0;
    const died = applyEvent(
      start,
      p({ event_type: 'death', code: 'combat.death.died', target_id: 'monster-0002' }),
      lookup,
    );
    const back = applyEvent(
      died,
      p({ event_type: 'monster_revived', code: 'effects.regeneration.revived', target_id: 'monster-0002' }),
      lookup,
    );
    expect(died.groups['group-0001']?.count).toBe(count - 1);
    expect(back.groups['group-0001']?.count).toBe(count);
  });
});

describe('a hide attempt', () => {
  it('plays as a beat on the member, and never says whether it worked', () => {
    const { view } = battle();
    const hide = p({
      event_type: 'hide_attempted',
      code: 'battle.hide.attempted',
      character_id: 'character-0002',
    });
    const beats = buildBeats([hide], contextFromPlayerView(view), {
      includeReferee: false,
      lookup: () => null,
    });
    expect(beats).toHaveLength(1);
    expect(beats[0]?.focus).toEqual(['character-0002']);
    expect(beats[0]?.pops).toEqual([{ tokenId: 'character-0002', kind: 'hide', text: 'Hiding' }]);
  });
});

describe('digestRound', () => {
  it('sums up who won initiative, the damage, the slain, and who flees', () => {
    const digest = digestRound(round, () => 'group-0001');
    expect(digest).toMatchObject({
      round: 2,
      wonInitiative: 'party',
      damageDealt: 6,
      damageTaken: 3,
      slain: [{ groupId: 'group-0001', count: 1 }],
      fleeing: ['group-0001'],
    });
  });
});

describe('a round of a chase', () => {
  const event = (event_type: string, code: string): AnyEvent => p({ event_type, code });

  it('marks a round of running, and the evasion that starts it, as a chase', () => {
    expect(digestRound([event('pursuit', 'encounter.pursuit.round')], () => null).chase).toBe(true);
    expect(digestRound([event('evasion', 'encounter.evasion.failed')], () => null).chase).toBe(true);
  });

  it('leaves a battle round unmarked', () => {
    expect(digestRound(round, () => 'group-0001').chase).toBe(false);
  });
});

describe('naming monsters for players', () => {
  it('learns a monster’s group from the attack its attacker declared', () => {
    const pairs = monsterGroupsFromRound(round, { 'character-0001': { target_group_id: 'group-0002' } });
    expect(pairs).toEqual([['monster-0002', 'group-0002']]);
  });

  it('names monsters from the entry after the encounter has closed', () => {
    const entry = {
      seq: 1,
      created_at: '2026-11-22T05:20:00Z',
      user_id: null,
      visibility: 'everyone' as const,
      to: [],
      kind: 'game' as const,
      command_type: 'resolve_battle_round',
      revision: 9,
      session_id: 's',
      messages: [],
      events: round as never,
      names: {
        members: { 'character-0001': 'Brenna' },
        groups: {},
        monsters: { 'monster-0002': { label: 'skeleton', label_plural: 'skeletons' } },
        items: {},
      },
    };
    const fight = fightEvents([entry], 1, emptyContext());
    expect(fight.ctx.monsters['monster-0002']?.label).toBe('skeleton');
    const beats = buildBeats(fight.events, fight.ctx, { includeReferee: false, lookup: () => null });
    expect(beats.some((b) => b.lines.some((l) => l.text.startsWith('Brenna hits a skeleton')))).toBe(true);
  });
});

describe('summarizeFight', () => {
  it('reports a victory with the defeated, their experience, the loot, and the fallen', () => {
    const { view } = battle();
    const events: AnyEvent[] = [
      p({ event_type: 'battle_round', code: 'battle.round.started', round: 3 }),
      p({ event_type: 'death', code: 'combat.death.died', target_id: 'character-0002' }),
      p({ event_type: 'battle_ended', code: 'battle.ended.victory' }),
      p({ event_type: 'encounter_ended', code: 'encounter.ended', outcome: 'victory' }),
      p({
        event_type: 'monster_defeated',
        code: 'battle.monster.defeated',
        monster_id: 'monster-0001',
        template_id: 'goblin',
        outcome: 'slain',
        xp: 5,
      }),
      p({
        event_type: 'monster_defeated',
        code: 'battle.monster.defeated',
        monster_id: 'monster-0002',
        template_id: 'goblin',
        outcome: 'slain',
        xp: 5,
      }),
      p({
        event_type: 'monster_defeated',
        code: 'battle.monster.defeated',
        monster_id: 'monster-0003',
        template_id: 'goblin',
        outcome: 'fled',
        xp: 5,
      }),
      p({
        event_type: 'loot_dropped',
        code: 'encounter.loot.dropped',
        item_ids: ['dagger'],
        coins_gp_value: 12,
      }),
    ];
    const summary = summarizeFight(events, contextFromPlayerView(view));
    expect(summary.title).toBe('The goblins are beaten');
    expect(summary.rounds).toBe(3);
    expect(summary.defeated.map((d) => d.text)).toEqual(['2 goblins slain', 'a goblin escaped']);
    expect(xpSentence(summary, { referee: true })).toBe(
      'The defeated monsters are worth 15 experience points to the party.',
    );
    // A monster's worth gives away its Hit Dice, so a player sees nothing until the party is awarded (L-12c).
    expect(xpSentence(summary)).toBeNull();
    expect(summary.loot).toEqual(['coins worth 12 gp', 'a dagger']);
    expect(summary.fallen).toEqual(['Wren']);
  });

  it('lists the exact coins of the loot, so copper alone still shows', () => {
    const { view } = battle();
    const loot = (coins: Record<string, number>, gp: number) =>
      p({
        event_type: 'loot_dropped',
        code: 'encounter.loot.dropped',
        item_ids: [],
        coins_gp_value: gp,
        coins,
      });
    const summary = summarizeFight(
      [loot({ pp: 0, gp: 3, ep: 0, sp: 4, cp: 0 }, 3), loot({ pp: 0, gp: 0, ep: 0, sp: 0, cp: 39 }, 0)],
      contextFromPlayerView(view),
    );
    expect(summary.loot).toEqual(['3 gold pieces', '4 silver pieces', '39 copper pieces']);
  });

  it('reports the experience a character gained when the one-level limit cut the award', () => {
    const { view } = battle();
    const summary = summarizeFight(
      [
        p({
          event_type: 'xp_awarded',
          code: 'session.xp.awarded',
          character_id: 'character-0001',
          award: 5000,
          modified_award: 5000,
          gained: 3999,
          clamped: true,
          level_after: 2,
        }),
        p({
          event_type: 'xp_awarded',
          code: 'session.xp.awarded',
          character_id: 'character-0002',
          award: 40,
          modified_award: 44,
          gained: null,
          level_after: 1,
        }),
      ],
      contextFromPlayerView(view),
    );
    expect(summary.awards.map((award) => award.xp)).toEqual([3999, 44]);
  });
});

describe('the ranks and places the events state (osrlib 2.16.0)', () => {
  const lookup = () => null;
  const { encounter, party } = battle();
  const ids = party.map((m) => m.id);
  const [a, b, c] = ids;

  it('sets a member’s advance and the rows from a move, and stops drawing stale ranks only for a stored move', () => {
    if (!a || !b) throw new Error('The fixture needs two members.');
    const start = trackFromView(encounter, party);
    const moved = applyEvent(
      start,
      p({
        event_type: 'member_moved',
        code: 'battle.member.closed',
        character_id: a,
        move: 'close',
        advance_feet: 20,
        group_id: 'group-0001',
        distance_feet: 10,
        ranks: [[a], ids.slice(1)],
        front_rank: [a],
        group_front_ranks: { 'group-0001': [a] },
      }),
      lookup,
    );
    expect(moved.members[a]?.advance).toBe(20);
    expect(moved.ranks).toEqual([[a], ids.slice(1)]);
    expect(moved.groups['group-0001']?.frontRank).toEqual([a]);
    expect(moved.rankAdvance?.[a]).toBe(20);
    const stored = applyEvent(
      start,
      p({ event_type: 'member_moved', code: 'battle.member.closed', character_id: a, advance_feet: 20 }),
      lookup,
    );
    expect(stored.ranks).toEqual(start.ranks);
    expect(stored.rankAdvance?.[a]).not.toBe(20);
  });

  it('moves the party line: every advance and every group distance', () => {
    if (!a || !b) throw new Error('The fixture needs two members.');
    const state = applyEvent(
      trackFromView(encounter, party),
      p({
        event_type: 'party_line_moved',
        code: 'battle.line.moved',
        feet: 10,
        advance_feet: { [a]: 0, [b]: -10 },
        group_distance_feet: { 'group-0001': 40 },
      }),
      lookup,
    );
    expect(state.members[a]?.advance).toBe(0);
    expect(state.members[b]?.advance).toBe(-10);
    expect(state.groups['group-0001']?.distance).toBe(40);
  });

  it('builds a battle’s start from its events, with the labels of the encounter that opened it', () => {
    if (!a || !b || !c) throw new Error('The fixture needs three members.');
    let state = trackFromView(null, party);
    for (const event of [
      p({
        event_type: 'encounter_started',
        code: 'encounter.started',
        group_labels: ['kobold'],
        group_labels_plural: ['kobolds'],
        group_counts: [3],
      }),
      p({
        event_type: 'battle_started',
        code: 'battle.started',
        advance_feet: { [a]: 0, [b]: 0, [c]: 0 },
        group_distance_feet: { 'group-0004': 30 },
        group_member_ids: { 'group-0004': ['monster-0007', 'monster-0008', 'monster-0009'] },
      }),
      p({
        event_type: 'party_ranks_changed',
        code: 'battle.ranks.changed',
        ranks: [[a, b], [c]],
        front_rank: [a, b],
        group_front_ranks: { 'group-0004': [] },
      }),
    ])
      state = applyEvent(state, event, lookup);
    expect(state.groupOrder).toEqual(['group-0004']);
    expect(state.groups['group-0004']).toMatchObject({
      label: 'kobold',
      labelPlural: 'kobolds',
      count: 3,
      distance: 30,
      frontRank: [],
      memberIds: ['monster-0007', 'monster-0008', 'monster-0009'],
    });
    expect(state.ranks).toEqual([[a, b], [c]]);
    // A monster's damage lands on the group the start listed it in, with no lookup.
    const struck = applyEvent(
      state,
      p({ event_type: 'death', code: 'combat.death.died', target_id: 'monster-0008' }),
      lookup,
    );
    expect(struck.groups['group-0004']?.count).toBe(2);
  });

  it('splits a group as the event says, with the source group’s label', () => {
    const state = applyEvent(
      trackFromView(encounter, party),
      p({
        event_type: 'monster_fled',
        code: 'battle.side.fled',
        group_id: 'group-0009',
        source_group_id: 'group-0001',
        monster_ids: ['monster-0002'],
        distance_feet: 60,
      }),
      lookup,
    );
    const source = state.groups['group-0001'];
    expect(state.groupOrder.at(-1)).toBe('group-0009');
    expect(state.groups['group-0009']).toMatchObject({
      label: source?.label,
      distance: 60,
      count: 1,
      fleeing: true,
      memberIds: ['monster-0002'],
    });
    expect(source?.memberIds).not.toContain('monster-0002');
  });

  it('clears both groups’ conditions on a split, because nothing says which monster had them', () => {
    const start = trackFromView(encounter, party);
    const source = start.groups['group-0001'];
    if (!source) throw new Error('The fixture needs group-0001.');
    const asleep = {
      ...start,
      groups: { ...start.groups, [source.id]: { ...source, conditions: { asleep: 2 } } },
    };
    const state = applyEvent(
      asleep,
      p({
        event_type: 'monsters_left_behind',
        code: 'battle.group.left_behind',
        group_id: 'group-0009',
        source_group_id: 'group-0001',
        count: 1,
        monster_ids: ['monster-0002'],
        distance_feet: 30,
      }),
      lookup,
    );
    expect(state.groups['group-0001']?.conditions).toEqual({});
    expect(state.groups['group-0009']?.conditions).toEqual({});
  });

  it('applies a command between rounds beat by beat, as a round does', () => {
    if (!encounter) throw new Error('The fixture needs an encounter.');
    const { view } = battle();
    const joined = p({
      event_type: 'encounter_group_joined',
      code: 'encounter.group.joined',
      group_id: 'group-0009',
      label: 'goblin',
      label_plural: 'goblins',
      count: 3,
      monster_ids: ['monster-0091', 'monster-0092', 'monster-0093'],
      distance_feet: 5,
    });
    const beats = buildBeats([joined], contextFromPlayerView(view), { includeReferee: false, lookup });
    expect(beats.length).toBeGreaterThan(0);
    const states = trackStates(trackFromView(encounter, party), beats, lookup);
    expect(states.at(-1)?.groupOrder).toContain('group-0009');
    expect(states.at(-1)?.groups['group-0009']?.memberIds).toEqual([
      'monster-0091',
      'monster-0092',
      'monster-0093',
    ]);
  });

  it('applies a ranks event at the beat of the event before it, and one that opens the round at its first beat', () => {
    if (!a) throw new Error('The fixture needs a member.');
    const { view } = battle();
    const ranks = p({
      event_type: 'party_ranks_changed',
      code: 'battle.ranks.changed',
      ranks: [ids.slice(1)],
      front_rank: ids.slice(1),
      group_front_ranks: { 'group-0001': [] },
    });
    const events = [
      ranks,
      p({ event_type: 'battle_round', code: 'battle.round.started', round: 2 }),
      p({ event_type: 'death', code: 'combat.death.died', target_id: a }),
      ranks,
    ];
    const beats = buildBeats(events, contextFromPlayerView(view), { includeReferee: false, lookup });
    expect(beats).toHaveLength(2);
    expect(beats[0]?.applies?.map((e) => e.event_type)).toEqual(['party_ranks_changed', 'battle_round']);
    expect(beats[1]?.applies?.map((e) => e.event_type)).toEqual(['death', 'party_ranks_changed']);
    const states = trackStates(trackFromView(encounter, party), beats, lookup);
    expect(states[1]?.ranks).toEqual([ids.slice(1)]);
  });
});

describe('a blow at a fallen creature', () => {
  it('plays one beat on the attacker and the group, with a muted pop of its damage and no die', () => {
    const { view, party } = battle();
    const attacker = party[0]?.id ?? '';
    const events = [
      p({
        event_type: 'fallen_struck',
        code: 'battle.fallen.struck',
        character_id: attacker,
        target_id: 'monster-0001',
        group_id: 'group-0001',
        item_id: null,
        item_names: {},
        item_names_plural: {},
        missile: false,
      }),
      p({
        event_type: 'damage_dealt',
        code: 'combat.damage.dealt',
        target_id: 'monster-0001',
        attacker_id: attacker,
        amount: 5,
        rolls: [5],
        keys: [],
        non_regenerable: false,
      }),
    ];
    const beats = buildBeats(events, contextFromPlayerView(view), {
      includeReferee: false,
      lookup: () => null,
    });
    expect(beats).toHaveLength(1);
    expect(beats[0]?.lines[0]?.text).toMatch(/strikes the fallen Goblin 1 with bare hands for 5 damage\.$/);
    expect(beats[0]?.focus).toEqual([attacker, 'group-0001']);
    expect(beats[0]?.pops).toEqual([{ tokenId: 'group-0001', kind: 'fallen', text: '5' }]);
    expect(beats[0]?.roll).toBeNull();
  });
});

describe('who won initiative', () => {
  it('names a side under side initiative and under individual initiative', () => {
    const lookup = () => null;
    const side = p({
      event_type: 'initiative_rolled',
      mode: 'side',
      entries: [],
      winner: 'monsters',
      order: ['monster-0001', 'character-0001'],
    });
    const individual = p({
      event_type: 'initiative_rolled',
      mode: 'individual',
      entries: [],
      order: ['character-0002', 'monster-0001'],
    });
    expect(digestRound([side], lookup).wonInitiative).toBe('monsters');
    expect(digestRound([individual], lookup).wonInitiative).toBe('party');
  });
});

describe('event types from a newer engine', () => {
  const silent = [
    p({ event_type: 'party_ranks_changed', code: 'party.ranks.changed' }),
    p({ event_type: 'party_line_moved', code: 'party.line.moved' }),
  ];
  const lookup = () => 'group-0001';

  it('leaves the battlefield as it was', () => {
    const { encounter, party } = battle();
    const state = trackFromView(encounter, party);
    for (const event of silent) expect(applyEvent(state, event, lookup)).toBe(state);
  });

  it('plays no beat for them, with or without a message from bxapi', () => {
    const ctx = emptyContext();
    const beats = buildBeats(silent, ctx, {
      includeReferee: false,
      messages: ['The ranks close.', 'x'],
      lookup,
    });
    expect(beats).toEqual([]);
  });

  it('plays the beats around them as before, and still plays another unknown type from its message', () => {
    const ctx = emptyContext();
    const unknown = p({ event_type: 'something_new', code: 'new.thing.happened' });
    const said = 'Something new happened.';
    const plain = buildBeats([round[0] as AnyEvent, unknown], ctx, {
      includeReferee: false,
      messages: ['', said],
      lookup,
    });
    const mixed = buildBeats(
      [silent[0] as AnyEvent, round[0] as AnyEvent, silent[1] as AnyEvent, unknown],
      ctx,
      {
        includeReferee: false,
        messages: ['The ranks close.', '', 'The line moves.', said],
        lookup,
      },
    );
    const texts = (beats: ReturnType<typeof buildBeats>) =>
      beats.map((beat) => beat.lines.map((line) => line.text));
    expect(texts(mixed)).toEqual(texts(plain));
    expect(texts(mixed).flat()).toContain(said);
  });
});

describe('the playback on osrlib 2.18.0 (spec 218, section 2)', () => {
  const r = (event: Record<string, unknown>): AnyEvent => ({ visibility: 'referee', ...event }) as AnyEvent;
  const drip = [
    p({
      event_type: 'attack_rolled',
      code: 'combat.attack.missed',
      attacker_id: 'monster-0002',
      defender_id: 'character-0001',
      attack_name: 'weapon',
      missile: false,
    }),
    r({
      event_type: 'effect_expired',
      code: 'effects.effect.expired',
      kind: 'splash_douse',
      target_ref: 'monster-0001',
    }),
    p({
      event_type: 'damage_dealt',
      code: 'combat.damage.dealt',
      target_id: 'monster-0001',
      attacker_id: null,
      amount: 4,
      rolls: [4],
      keys: ['fire'],
      non_regenerable: false,
    }),
  ];

  it('plays a flask’s second die where its event sits, with a pop on the group, no attacker, and no die (Q-9)', () => {
    const { view, party } = battle();
    const attacker = party[0]?.id ?? '';
    for (const includeReferee of [false, true]) {
      const beats = buildBeats(
        drip.map((e) => (e.attacker_id === 'monster-0002' ? { ...e, defender_id: attacker } : e)),
        contextFromPlayerView(view),
        { includeReferee, lookup: () => 'group-0001' },
      );
      expect(beats).toHaveLength(2);
      const last = beats[1];
      // The referee's beat holds the liquid's effect with its damage, so the two read as one line.
      expect(last?.events.map((e) => e.event_type)).toEqual(
        includeReferee ? ['effect_expired', 'damage_dealt'] : ['damage_dealt'],
      );
      expect(last?.pops).toEqual([{ tokenId: 'group-0001', kind: 'damage', text: '−4' }]);
      expect(last?.roll).toBeNull();
      expect(last?.focus).not.toContain('monster-0002');
    }
  });

  it('gives a splash effect with no damage after it no beat (Q-8)', () => {
    const beats = buildBeats(
      [
        r({
          event_type: 'effect_expired',
          code: 'effects.effect.expired',
          kind: 'splash_douse',
          target_ref: 'monster-0001',
        }),
      ],
      emptyContext(),
      { includeReferee: true, lookup: () => 'group-0001' },
    );
    expect(beats).toHaveLength(0);
  });

  it('plays a mirror image as its own beat on both tokens, with no pop and no die (Q-11)', () => {
    const { view, party } = battle();
    const caster = party[0]?.id ?? '';
    const beats = buildBeats(
      [
        p({
          event_type: 'attack_rolled',
          code: 'combat.attack.hit',
          attacker_id: 'monster-0002',
          defender_id: caster,
          attack_name: 'weapon',
          missile: false,
        }),
        p({
          event_type: 'mirror_image_destroyed',
          code: 'effects.mirror_image.destroyed',
          target_id: caster,
          attacker_id: 'monster-0002',
        }),
      ],
      contextFromPlayerView(view),
      { includeReferee: false, lookup: () => 'group-0001' },
    );
    expect(beats).toHaveLength(2);
    const image = beats[1];
    expect(image?.events.map((e) => e.event_type)).toEqual(['mirror_image_destroyed']);
    expect(image?.focus).toEqual(expect.arrayContaining([caster, 'group-0001']));
    expect(image?.pops).toEqual([]);
    expect(image?.roll).toBeNull();
  });

  it('lights the group that holds the monster struck, not the group the blow was declared at (Q-1)', () => {
    const groups = [
      { id: 'group-0001', members: [{ id: 'monster-0001' }] },
      { id: 'group-0002', members: [{ id: 'monster-0002' }] },
    ];
    const events = [
      p({
        event_type: 'attack_rolled',
        code: 'combat.attack.hit',
        attacker_id: 'character-0001',
        defender_id: 'monster-0002',
        missile: false,
      }),
    ];
    const pairs = roundMonsterGroups(groups, events, { 'character-0001': { target_group_id: 'group-0001' } });
    expect(pairs.get('monster-0002')).toBe('group-0002');
    // A monster the view doesn't list still takes the declared group, which is all there is to go on.
    expect(
      roundMonsterGroups([], events, { 'character-0001': { target_group_id: 'group-0001' } }).get(
        'monster-0002',
      ),
    ).toBe('group-0001');
  });

  it('reads initiative with a fixed place and changes nothing on the board (Q-12, Q-15, Q-16)', () => {
    const { encounter, party } = battle();
    const start = trackFromView(encounter, party);
    const fixed = p({
      event_type: 'initiative_rolled',
      code: 'combat.initiative.rolled',
      mode: 'side',
      entries: [{ key: 'party', rolls: [4], modifier: 0, total: 4 }],
      winner: 'party',
      order: ['character-0001', 'group-0001'],
      fixed: [{ key: 'group-0001', place: 'last' }],
    });
    const stored = { ...fixed, fixed: undefined };
    // The party rolled against nobody in the first, and against the group in the second.
    for (const [event, text, won] of [
      [fixed, "The monsters don't roll for initiative.", null],
      [stored, 'The party wins initiative.', 'party'],
    ] as const) {
      const beats = buildBeats([event], emptyContext(), { includeReferee: false, lookup: () => null });
      expect(beats).toHaveLength(1);
      expect(beats[0]?.lines[0]?.text).toBe(text);
      expect(trackStates(start, beats, () => null)[0]).toEqual(start);
      expect(digestRound([event], () => null).wonInitiative).toBe(won);
    }
  });

  it('gives the round to the side that won the roll when a group leads the order without one (F-2)', () => {
    // The player's copy from bxapi 0.10.0, seeds 3 and 1: a pit viper, Brenna, and two goblins.
    const viper = (winner: string, order: string[]) =>
      p({
        event_type: 'initiative_rolled',
        code: 'combat.initiative.rolled',
        mode: 'side',
        entries: [{ key: 'party', rolls: [5], modifier: 0, total: 5 }, { key: 'monsters' }],
        winner,
        order,
        fixed: [{ key: 'group-0001', place: 'first' }],
      });
    expect(
      digestRound([viper('party', ['group-0001', 'character-0001', 'group-0002'])], () => null).wonInitiative,
    ).toBe('party');
    expect(
      digestRound([viper('monsters', ['group-0001', 'group-0002', 'character-0001'])], () => null)
        .wonInitiative,
    ).toBe('monsters');
  });

  it('lists only the groups that rolled, and names no winner when a side had nobody who rolled', () => {
    const initiative = (order: string[], fixed: string[]) =>
      digestRound(
        [
          p({
            event_type: 'initiative_rolled',
            code: 'combat.initiative.rolled',
            mode: 'side',
            entries: [],
            winner: 'monsters',
            order,
            fixed: fixed.map((key) => ({ key, place: 'last' })),
          }),
        ],
        () => null,
      );
    expect(initiative(['group-0002', 'character-0001', 'group-0001'], ['group-0001'])).toMatchObject({
      wonInitiative: 'monsters',
      rolledInitiative: ['group-0002'],
    });
    expect(initiative(['character-0001', 'group-0001'], ['group-0001']).wonInitiative).toBeNull();
    expect(initiative(['group-0002'], []).wonInitiative).toBeNull();
  });
});

describe('a group that comes into sight or goes out of it (osrlib 2.19.0)', () => {
  const turned = p({
    event_type: 'condition_gained',
    code: 'effects.condition.gained',
    target_id: 'monster-0001',
    condition: 'turned',
  });

  function seen(by: string[], counts: Record<string, number> = {}) {
    const { encounter, party } = battle();
    if (!encounter) throw new Error('No encounter.');
    const groups = encounter.groups.map((g) => ({ ...g, seen_by: by, condition_counts: counts }));
    return { encounter: { ...encounter, groups }, party };
  }

  it('applies a condition event about any group, because the engine sends none about a group nobody sees', () => {
    const lookup = () => 'group-0001';
    const dark = seen([]);
    const start = trackFromView(dark.encounter, dark.party);
    expect(applyEvent(start, turned, lookup).groups['group-0001']?.conditions).toEqual({ turned: 1 });
    expect(digestRound([turned], lookup).conditions).toEqual([
      { tokenId: 'group-0001', condition: 'turned', count: 1 },
    ]);
  });

  it("takes a group's conditions from the view after a command when the group comes into sight", () => {
    const lookup = () => 'group-0001';
    const dark = seen([]);
    const lit = seen(['character-0001'], { turned: 2 });
    const changes = sightChanges(dark.encounter, lit.encounter);
    expect(changes).toEqual({ 'group-0001': { turned: 2 } });
    const beats = buildBeats([turned], emptyContext(), { includeReferee: false, lookup });
    const states = trackStates(trackFromView(dark.encounter, dark.party), beats, lookup, changes);
    expect(states.at(-1)?.groups['group-0001']?.conditions).toEqual({ turned: 2 });
  });

  it('reads nothing from seen_by outside a battle, or when it does not change', () => {
    const dark = seen([]);
    expect(sightChanges({ ...dark.encounter, in_battle: false }, seen(['character-0001']).encounter)).toEqual(
      {},
    );
    expect(sightChanges(dark.encounter, seen([]).encounter)).toEqual({});
  });
});

describe('the conditions of a monster that dies', () => {
  const lookup = () => 'group-0001';
  const gained = (target_id: string, condition: string) =>
    p({ event_type: 'condition_gained', code: 'effects.condition.gained', target_id, condition });
  const death = (target_id: string) => p({ event_type: 'death', code: 'combat.death.died', target_id });

  /** The battle with three wolves, `helpless` of them asleep in the view. */
  function wolves(helpless: string[]) {
    const { encounter, party } = battle();
    const [group] = encounter?.groups ?? [];
    if (!encounter || !group) throw new Error('The fixture needs a group.');
    const members = ['monster-0001', 'monster-0002', 'monster-0003'].map((id) => ({
      id,
      status: 'alive' as const,
      helpless: helpless.includes(id),
      conditions: helpless.includes(id) ? ['asleep'] : [],
    }));
    const counts: Record<string, number> = helpless.length > 0 ? { asleep: helpless.length } : {};
    return trackFromView(
      { ...encounter, groups: [{ ...group, id: 'group-0001', count: 3, members, condition_counts: counts }] },
      party,
    );
  }

  it('leave the count with it when they came in the same round', () => {
    const events = [
      gained('monster-0001', 'asleep'),
      gained('monster-0002', 'asleep'),
      gained('monster-0003', 'asleep'),
      gained('monster-0001', 'dead'),
      death('monster-0001'),
    ];
    const state = events.reduce((at, event) => applyEvent(at, event, lookup), wolves([]));
    expect(state.groups['group-0001']).toMatchObject({ count: 2, conditions: { asleep: 2 } });
  });

  it('leave the count with it when the view before the round marked it helpless', () => {
    const start = wolves(['monster-0002', 'monster-0003']);
    expect(applyEvent(start, death('monster-0002'), lookup).groups['group-0001']).toMatchObject({
      count: 2,
      conditions: { asleep: 1 },
    });
    expect(applyEvent(start, death('monster-0001'), lookup).groups['group-0001']).toMatchObject({
      count: 2,
      conditions: { asleep: 2 },
    });
  });
});

describe("a referee's condition event about a group nobody sees (osrlib 2.19.0)", () => {
  it('counts nothing on the board or in the round chips, because the view the board starts from shows none', () => {
    const { encounter, party } = battle();
    if (!encounter) throw new Error('No encounter.');
    const groups = encounter.groups.map((g) => ({ ...g, seen_by: [], condition_counts: {} }));
    const start = trackFromView({ ...encounter, groups }, party);
    const asleep = p({
      event_type: 'condition_gained',
      code: 'effects.condition.gained',
      target_id: 'monster-0001',
      condition: 'asleep',
      visibility: 'referee',
    });
    const lookup = () => 'group-0001';
    expect(applyEvent(start, asleep, lookup).groups['group-0001']?.conditions).toEqual({});
    expect(digestRound([asleep], lookup).conditions).toEqual([]);
  });
});

describe('a group count the events state (#135)', () => {
  it("shows the count a group's move states", () => {
    const { encounter, party } = battle();
    const start = trackFromView(encounter, party);
    const moved = p({
      event_type: 'group_moved',
      code: 'battle.group.moved',
      group_id: 'group-0001',
      distance_feet: 40,
      label: 'goblin',
      label_plural: 'goblins',
      count: 1,
    });
    expect(applyEvent(start, moved, () => 'group-0001').groups['group-0001']).toMatchObject({
      distance: 40,
      count: 1,
    });
  });
});

describe('a whole-party retreat that ends the encounter at once (osrlib 2.18.0)', () => {
  it('reads as the party escaping, as a retreat into a chase does', () => {
    const events = [
      p({ event_type: 'battle_round', code: 'battle.round.started', round: 2 }),
      p({ event_type: 'group_moved', code: 'battle.group.moved', group_id: 'group-0001', distance_feet: 54 }),
      p({ event_type: 'battle_ended', code: 'battle.ended.fled' }),
      p({ event_type: 'evasion', code: 'encounter.evasion.succeeded' }),
      p({ event_type: 'encounter_ended', code: 'encounter.ended', outcome: 'evaded' }),
    ];
    const summary = summarizeFight(events, emptyContext());
    expect(summary.outcome).toBe('fled');
    expect(summary.title).toBe('The party escapes');
    expect(digestRound(events, () => null).outcome).toBe('fled');
  });
});

describe('a chase that ends a battle', () => {
  it('has the title of any other escape, and no sentence that says it again', () => {
    const summary = summarizeFight(
      [
        p({ event_type: 'battle_round', code: 'battle.round.started', round: 2 }),
        p({ event_type: 'battle_ended', code: 'battle.ended.fled' }),
        p({ event_type: 'encounter_ended', code: 'encounter.ended', outcome: 'escaped' }),
      ],
      emptyContext(),
    );
    expect(summary).toMatchObject({ outcome: 'escaped', title: 'The party escapes', sentence: '' });
  });
});

describe('a party that falls between rounds (osrlib 2.18.0)', () => {
  it('plays the referee’s damage beat by beat, with the monsters where they stood', () => {
    const { view, encounter, party } = battle();
    const start = trackFromView(encounter, party);
    const [first, second] = party;
    if (!first || !second) throw new Error('The fixture needs two members.');
    const events = [
      p({
        event_type: 'damage_dealt',
        code: 'combat.damage.dealt',
        target_id: second.id,
        attacker_id: null,
        amount: 50,
        rolls: [],
        keys: [],
        non_regenerable: false,
      }),
      p({ event_type: 'death', code: 'combat.death.died', target_id: second.id }),
      p({
        event_type: 'party_ranks_changed',
        code: 'party.ranks.changed',
        ranks: [[first.id]],
        front_rank: [first.id],
        group_front_ranks: { 'group-0001': [first.id] },
      }),
      p({ event_type: 'battle_ended', code: 'battle.ended.defeat' }),
    ];
    const beats = buildBeats(events, contextFromPlayerView(view), {
      includeReferee: false,
      lookup: () => null,
    });
    const states = trackStates(start, beats, () => null);
    // Before the beat of the death, the member still stands.
    const deathAt = beats.findIndex((b) => b.events.some((e) => e.event_type === 'death'));
    expect(deathAt).toBeGreaterThanOrEqual(0);
    if (deathAt > 0) expect(states[deathAt - 1]?.members[second.id]?.down).toBe(false);
    const last = states.at(-1);
    expect(last?.members[second.id]?.down).toBe(true);
    expect(last?.members[second.id]?.advance).toBeNull();
    expect(last?.groups['group-0001']?.distance).toBe(start.groups['group-0001']?.distance);
    expect(last?.groups['group-0001']?.count).toBe(start.groups['group-0001']?.count);
    expect(last?.groups['group-0001']?.frontRank).toEqual([first.id]);
  });
});

describe('the new battle beats, from rounds the engine played (osrlib 2.19.0 to 2.21.0)', () => {
  /** The beats and the board after each, for one of the engine's rounds, as a player's browser plays it. */
  function play(name: Parameters<typeof beatCase>[0]) {
    const round = beatCase(name);
    const members = new Map(
      (round.before.encounter?.groups ?? []).flatMap((g) => (g.members ?? []).map((m) => [m.id, g.id])),
    );
    const lookup = (id: string) => members.get(id) ?? null;
    const ctx = contextFromPlayerView({ encounter: round.before.encounter, party: round.before.party });
    const beats = buildBeats(round.events, ctx, { includeReferee: false, lookup });
    const start = trackFromView(round.before.encounter, round.before.party);
    const states = trackStates(start, beats, lookup, {}, groupLooks(round.after.encounter));
    const at = (type: string) => beats.findIndex((b) => b.events.some((e) => e.event_type === type));
    /** The board just before beat `i`. */
    const before = (i: number) => (i === 0 ? start : states[i - 1]);
    return { round, beats, start, states, at, before };
  }

  it('lights the waker and the sleeper, and clears the asleep marker at the waking beat and not before (B-9)', () => {
    const { beats, states, at, before, start } = play('wake');
    const woke = at('sleeper_woken');
    expect(woke).toBeGreaterThanOrEqual(0);
    const beat = beats[woke];
    expect(beat?.focus).toEqual(expect.arrayContaining(['character-0002', 'character-0001']));
    expect(beat?.lines.map((l) => l.text)).toEqual(['Wren shakes Flarg awake.']);
    // The end of the sleep plays in the waking's beat and has none of its own.
    expect(at('condition_removed')).toBe(woke);
    expect(start.members['character-0001']?.conditions).toContain('asleep');
    for (let i = 0; i < woke; i += 1)
      expect(states[i]?.members['character-0001']?.conditions).toContain('asleep');
    expect(before(woke)?.members['character-0001']?.conditions).toContain('asleep');
    expect(states[woke]?.members['character-0001']?.conditions).not.toContain('asleep');
  });

  it("lights the group's token, and its look follows the view after the reveal from that beat and not before (B-11)", () => {
    const { round, beats, states, at, before, start } = play('reveal');
    const revealed = at('monster_revealed');
    expect(revealed).toBeGreaterThanOrEqual(0);
    expect(beats[revealed]?.focus).toContain('group-0001');
    // Before the beat, the group reads as the goblins it appeared to be, as an undisguised group would.
    const shown = round.before.encounter?.groups[0];
    expect(start.groups['group-0001']).toMatchObject({ label: shown?.label, categories: shown?.categories });
    for (let i = 0; i < revealed; i += 1)
      expect(states[i]?.groups['group-0001']?.categories).toEqual(shown?.categories);
    expect(before(revealed)?.groups['group-0001']?.categories).toEqual(['person']);
    // From the beat, the token reads as the view after the round does. The engine keeps the group's label.
    const after = round.after.encounter?.groups[0];
    expect(states[revealed]?.groups['group-0001']).toMatchObject({
      label: after?.label,
      labelPlural: after?.label_plural,
      categories: after?.categories,
    });
    expect(states[revealed]?.groups['group-0001']?.categories).toEqual([]);
  });

  it('takes the label the view after the reveal states, when it differs, at the beat and not before (B-11)', () => {
    const { round } = play('reveal');
    const after = structuredClone(round.after.encounter);
    const group = after?.groups[0];
    if (!after || !group) throw new Error('No group after the round.');
    group.label = 'doppelgänger';
    group.label_plural = 'doppelgängers';
    const lookup = () => 'group-0001';
    const ctx = contextFromPlayerView({ encounter: round.before.encounter, party: round.before.party });
    const beats = buildBeats(round.events, ctx, { includeReferee: false, lookup });
    const states = trackStates(
      trackFromView(round.before.encounter, round.before.party),
      beats,
      lookup,
      {},
      groupLooks(after),
    );
    const revealed = beats.findIndex((b) => b.events.some((e) => e.event_type === 'monster_revealed'));
    expect(states[revealed - 1]?.groups['group-0001']?.label).toBe('goblin');
    expect(states[revealed]?.groups['group-0001']?.label).toBe('doppelgänger');
  });

  it("pops on the vampires' token in its own death style, and the death after it adds no beat (B-12)", () => {
    const { beats, states, at, before } = play('sunlight');
    const dust = at('monster_disintegrated');
    expect(dust).toBeGreaterThanOrEqual(0);
    const beat = beats[dust];
    expect(beat?.lines.map((l) => l.text)).toEqual(['Vampire 1 crumbles to dust in the sunlight.']);
    expect(beat?.pops).toEqual([{ tokenId: 'group-0001', kind: 'crumble', text: 'Slain' }]);
    expect(at('death')).toBe(dust);
    expect(beats.filter((b) => b.events.some((e) => e.event_type === 'death'))).toHaveLength(1);
    expect(beats.flatMap((b) => b.pops).filter((pop) => pop.kind === 'death')).toEqual([]);
    expect(before(dust)?.groups['group-0001']?.count).toBe(2);
    expect(states[dust]?.groups['group-0001']?.count).toBe(1);
  });

  it("lights the sprites' token and the cursed member together, then plays the save (B-13)", () => {
    const { beats, at } = play('curse');
    const curse = at('joint_spell');
    expect(curse).toBeGreaterThanOrEqual(0);
    expect(beats[curse]?.focus).toEqual(expect.arrayContaining(['group-0001', 'character-0001']));
    expect(beats[curse]?.lines.map((l) => l.text)).toEqual(['5 of the 6 sprites curse Flarg together.']);
    expect(beats[curse + 1]?.events.map((e) => e.event_type)).toEqual(['saving_throw_rolled']);
    // Nothing on the board says what the curse does: the player's copy has no ruling, and no beat pops one.
    expect(beats.flatMap((b) => b.events).some((e) => e.event_type === 'hit_effect_due')).toBe(false);
    expect(beats.flatMap((b) => b.pops)).toEqual([]);
  });
});
