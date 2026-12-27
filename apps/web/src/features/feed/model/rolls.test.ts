import type { FeedEntry, GameEntry, RollEntry } from '@bxvtt/shared/protocol';
import { emptyContext, type TextContext } from '@bxvtt/shared/text';
import { describe, expect, it } from 'vitest';
import { narrateEntry } from './narrate';
import { engineRolls, isReadersRoll, rollLister, type RollReader } from './rolls';
import { buildRows, type RowOptions } from './rows';

const RUTH = 'usr_ruthruthruthruthruthr';
const SAM = 'usr_samsamsamsamsamsamsam';
const ADA = 'usr_adaadaadaadaadaadaada';

const ctx: TextContext = {
  ...emptyContext(),
  members: { 'character-0001': { name: 'Flarg' }, 'character-0002': { name: 'Mazpar' } },
  monsters: { 'monster-0001': { label: 'goblin', labelPlural: 'goblins', tableName: 'Goblin 1' } },
};

/** Sam plays Flarg, Ada plays Mazpar, and Ruth referees. */
const seats = [
  { member_id: 'character-0001', user_id: SAM },
  { member_id: 'character-0002', user_id: ADA },
];
const reader = (userId: string, referee = false): RollReader => ({ userId, referee, seats });

const attack = (attacker: string, defender: string, numbers: boolean) => ({
  event_type: 'attack_rolled',
  code: 'combat.attack.hit',
  visibility: 'player',
  attacker_id: attacker,
  defender_id: defender,
  attack_name: 'Sword',
  back_stab: false,
  ...(numbers ? { roll: 14, modifier: 1, total: 15, required: 13, defender_ac: 6, natural: 14 } : {}),
});

let seq = 0;
function round(events: Array<Record<string, unknown>>): GameEntry {
  seq += 1;
  return {
    seq,
    created_at: '2026-11-21T20:00:00Z',
    user_id: RUTH,
    visibility: 'everyone',
    to: [],
    kind: 'game',
    command_type: 'resolve_battle_round',
    revision: seq,
    session_id: 'ses_one',
    events: events as GameEntry['events'],
    messages: events.map(() => ''),
  };
}

function handRoll(userId: string): RollEntry {
  seq += 1;
  return {
    seq,
    created_at: '2026-11-21T20:00:00Z',
    user_id: userId,
    visibility: 'everyone',
    to: [],
    kind: 'roll',
    expression: '1d20',
    comment: '',
    total: 7,
    rolls: [{ rolls: [7], modifier: 0, multiplier: 1, total: 7 }],
    seed: 1,
    secret: false,
  };
}

const fight = round([
  { event_type: 'battle_round', code: 'battle.round.started', visibility: 'player', round: 1 },
  attack('character-0001', 'monster-0001', true),
  attack('monster-0001', 'character-0002', true),
  {
    event_type: 'morale_checked',
    code: 'combat.morale.held',
    visibility: 'referee',
    subject: 'group-0001',
    score: 7,
    roll: 5,
    modifier: 0,
    held: true,
  },
]);

describe('the engine rolls of an entry', () => {
  it('gives a referee with the lens off what a player sees, and the lens every number', () => {
    const off = engineRolls(fight, ctx, false);
    expect(off.map((roll) => [roll.label, roll.badge, roll.detail])).toEqual([
      ["Flarg's attack on Goblin 1", 'Hit', 'Rolled 14 +1 = 15.'],
      ["Goblin 1's attack on Mazpar", 'Hit', undefined],
    ]);
    const on = engineRolls(fight, ctx, true);
    expect(on.map((roll) => roll.label)).toEqual([
      "Flarg's attack on Goblin 1",
      "Goblin 1's attack on Mazpar",
      "The monsters' morale",
    ]);
    expect(on[1]?.detail).toBe('Rolled 14 +1 = 15, needed 13 against armour class 6.');
    expect(on[2]?.refereeOnly).toBe(true);
  });

  it('names the groups that rolled initiative after a reload, as they stood at the roll', () => {
    const goblins = { label: 'goblin', label_plural: 'goblins' };
    const zombies = { label: 'zombie', label_plural: 'zombies' };
    const entry: GameEntry = {
      ...round([
        {
          event_type: 'tactical_initiative_rolled',
          code: 'combat.initiative.rolled',
          visibility: 'player',
          mode: 'side',
          entries: [{ key: 'party', rolls: [2], modifier: 0, total: 2 }, { key: 'monsters' }],
          winner: 'monsters',
          order: ['monster-0001', 'monster-0002', 'character-0001', 'monster-0003'],
          fixed: [{ key: 'monster-0003', place: 'last' }],
          unseen: [],
        },
        { event_type: 'death', code: 'combat.death', visibility: 'player', target_id: 'monster-0001' },
      ]),
      names: {
        members: {},
        groups: {
          'group-0001': { ...goblins, count: 1, size: 2, count_before: 2 },
          'group-0002': { ...zombies, count: 1, size: 1, count_before: 1 },
        },
        monsters: {
          'monster-0001': { ...goblins, name: 'Goblin 1', group_id: 'group-0001' },
          'monster-0002': { ...goblins, name: 'Goblin 2', group_id: 'group-0001' },
          'monster-0003': { ...zombies, name: 'Zombie', group_id: 'group-0002' },
        },
        items: {},
      },
    };
    const [roll] = engineRolls(entry, emptyContext(), false);
    expect(roll).toMatchObject({ label: 'Initiative against the goblins', badge: 'Enemy won' });
  });

  it('numbers groups that read alike as the story does, by the encounter the entry records', () => {
    const goblins = { label: 'goblin', label_plural: 'goblins', count: 2, size: 2, count_before: 2 };
    const total = (key: string, value: number) => ({ key, rolls: [value], modifier: 0, total: value });
    const entry: GameEntry = {
      ...round([
        {
          event_type: 'initiative_rolled',
          code: 'combat.initiative.rolled',
          visibility: 'player',
          mode: 'individual',
          entries: [total('character-0001', 1), total('group-0003', 4), total('group-0004', 5)],
          order: ['group-0004', 'group-0003', 'character-0001'],
          fixed: [],
        },
      ]),
      names: {
        members: {},
        groups: { 'group-0003': goblins, 'group-0004': goblins },
        monsters: {},
        items: {},
      },
    };
    // The reader's context still has the goblins of an encounter before this one.
    const base = emptyContext();
    base.groups['group-0001'] = { label: 'goblin', labelPlural: 'goblins', count: 0, size: 2 };
    const [roll] = engineRolls(entry, base, false);
    expect(roll?.label).toBe('Initiative against the second group of goblins and the first group of goblins');
    expect(roll?.detail).toMatch(
      /^The second group of goblins rolled 5\. The first group of goblins rolled 4\./,
    );
    const lines = narrateEntry(entry, base, { lens: false }).items.flatMap((item) =>
      item.kind === 'line' ? [item.line.detail] : [],
    );
    expect(lines).toEqual([roll?.detail]);
  });

  it('reads the game lines the same way with the lens off', () => {
    const lines = narrateEntry(fight, ctx, { lens: false }).items.flatMap((item) =>
      item.kind === 'line' ? [item.line.detail] : [],
    );
    expect(lines).toEqual(['Rolled 14 +1 = 15.', undefined]);
  });
});

describe('whose rolls', () => {
  const [flargs, goblins] = engineRolls(fight, ctx, false);
  const morale = engineRolls(fight, ctx, true)[2];

  it("gives a player the rolls for the characters in their seats now, and the referee the monsters'", () => {
    if (flargs === undefined || goblins === undefined || morale === undefined) throw new Error('no rolls');
    expect(isReadersRoll(flargs.owner, reader(SAM))).toBe(true);
    expect(isReadersRoll(flargs.owner, reader(ADA))).toBe(false);
    expect(isReadersRoll(goblins.owner, reader(SAM))).toBe(false);
    expect(isReadersRoll(goblins.owner, reader(RUTH, true))).toBe(true);
    expect(isReadersRoll(morale.owner, reader(RUTH, true))).toBe(true);
    expect(isReadersRoll({ kind: 'initiative' }, reader(SAM))).toBe(true);
    expect(isReadersRoll({ kind: 'initiative' }, reader(RUTH))).toBe(false);
  });

  it("follows the seat, so a character's rolls go to whoever plays them now", () => {
    if (flargs === undefined) throw new Error('no rolls');
    const moved = { userId: ADA, referee: false, seats: [{ member_id: 'character-0001', user_id: ADA }] };
    expect(isReadersRoll(flargs.owner, moved)).toBe(true);
    const empty = { userId: RUTH, referee: true, seats: [{ member_id: 'character-0001', user_id: null }] };
    expect(isReadersRoll(flargs.owner, empty)).toBe(true);
  });

  it('gives a referee with the lens off the characters nobody plays, and no monster', () => {
    if (flargs === undefined || goblins === undefined) throw new Error('no rolls');
    const solo: RollReader = {
      userId: RUTH,
      referee: false,
      playsEmptySeats: true,
      seats: [{ member_id: 'character-0001', user_id: null }],
    };
    expect(isReadersRoll(flargs.owner, solo)).toBe(true);
    expect(isReadersRoll({ kind: 'initiative' }, solo)).toBe(true);
    expect(isReadersRoll(goblins.owner, solo)).toBe(false);
    expect(isReadersRoll(flargs.owner, { ...solo, playsEmptySeats: false })).toBe(false);
  });

  it('gives a player both of their characters, and a referee in a seat that character but no other player’s', () => {
    const both = [
      { member_id: 'character-0001', user_id: SAM },
      { member_id: 'character-0002', user_id: SAM },
    ];
    const flarg = { kind: 'creature', id: 'character-0001' } as const;
    const mazpar = { kind: 'creature', id: 'character-0002' } as const;
    expect(isReadersRoll(flarg, { userId: SAM, referee: false, seats: both })).toBe(true);
    expect(isReadersRoll(mazpar, { userId: SAM, referee: false, seats: both })).toBe(true);
    const ruthPlays = [
      { member_id: 'character-0001', user_id: RUTH },
      { member_id: 'character-0002', user_id: ADA },
    ];
    expect(isReadersRoll(flarg, { userId: RUTH, referee: true, seats: ruthPlays })).toBe(true);
    expect(isReadersRoll(mazpar, { userId: RUTH, referee: true, seats: ruthPlays })).toBe(false);
    expect(
      isReadersRoll({ kind: 'creature', id: 'monster-0001' }, { userId: SAM, referee: false, seats: both }),
    ).toBe(false);
  });
});

describe('the Rolls filter', () => {
  const entries: FeedEntry[] = [
    handRoll(SAM),
    handRoll(RUTH),
    fight,
    round([{ event_type: 'battle_round', code: 'battle.round.started', visibility: 'player', round: 2 }]),
  ];
  const options = (userId: string, whose: 'everyone' | 'yours', query = ''): RowOptions => ({
    selfId: userId,
    lens: false,
    filter: 'rolls',
    query,
    textOf: () => '',
    unreadAfter: null,
    now: new Date('2026-11-21T21:00:00Z'),
    timeZone: 'UTC',
    whose,
    rollsOf: rollLister(ctx, false, whose, reader(userId)),
  });
  const listed = (opts: RowOptions) =>
    buildRows(entries, opts).flatMap((row) =>
      row.type === 'messages' || row.type === 'command' ? row.entries.map((entry) => entry.seq) : [],
    );

  it("lists every hand roll and every entry with an engine roll, and a round with none isn't listed", () => {
    expect(listed(options(SAM, 'everyone'))).toEqual([entries[0]?.seq, entries[1]?.seq, fight.seq]);
  });

  it("narrows to the reader's hand rolls and the entries with a roll of theirs", () => {
    expect(listed(options(SAM, 'yours'))).toEqual([entries[0]?.seq, fight.seq]);
    expect(rollLister(ctx, false, 'yours', reader(SAM))(fight).map((roll) => roll.label)).toEqual([
      "Flarg's attack on Goblin 1",
    ]);
  });

  it("puts the reader's members before the others in an initiative roll, each in the order of initiative", () => {
    const total = (key: string, value: number) => ({ key, rolls: [value], modifier: 0, total: value });
    const initiative = round([
      {
        event_type: 'tactical_initiative_rolled',
        code: 'combat.initiative.rolled',
        visibility: 'player',
        mode: 'individual',
        entries: [total('character-0001', 2), total('character-0002', 3), total('monster-0001', 6)],
        order: ['monster-0001', 'character-0002', 'character-0001'],
        fixed: [],
        unseen: [],
      },
    ]);
    const flarg = { id: 'character-0001', text: 'Flarg rolled 2.' };
    const mazpar = { id: 'character-0002', text: 'Mazpar rolled 3.' };
    const goblin = { id: 'monster-0001', text: 'Goblin 1 rolled 6.' };
    const [everyone] = rollLister(ctx, false, 'everyone', reader(SAM))(initiative);
    expect(everyone?.detailLines).toEqual([goblin, mazpar, flarg]);
    expect(everyone?.otherLines).toBeUndefined();
    const [sams] = rollLister(ctx, false, 'yours', reader(SAM))(initiative);
    expect([sams?.detailLines, sams?.otherLines]).toEqual([[flarg], [goblin, mazpar]]);
    const [ruths] = rollLister(ctx, true, 'yours', reader(RUTH, true))(initiative);
    expect([ruths?.detailLines, ruths?.otherLines]).toEqual([[goblin], [mazpar, flarg]]);
  });

  it("searches a roll's label and detail", () => {
    expect(listed(options(SAM, 'everyone', 'goblin 1'))).toEqual([fight.seq]);
    expect(listed(options(SAM, 'everyone', 'needed'))).toEqual([]);
  });
});
