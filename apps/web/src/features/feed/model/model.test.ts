import type {
  Arrival,
  ChatEntry,
  FeedEntry,
  GameEntry,
  PlayerView,
  RollEntry,
  SystemEntry,
} from '@bxvtt/shared/protocol';
import { redactForPlayers } from '@bxvtt/shared/protocol';
import { emptyContext, type TextContext } from '@bxvtt/shared/text';
import { describe, expect, it } from 'vitest';
import { parseComposer, matchSlashCommands, type Recipient } from './commands';
import { arrivalPlaces, currentGameStart, roomTextLookup, startDescription } from './arrival';
import { addDie, EMPTY_TRAY, parseDiceExpression, rollSentence, rollView, trayExpression } from './dice';
import { markupText, parseMarkup } from './markup';
import { movementRunText, movementSteps, narrateEntry, readerEntry } from './narrate';
import {
  buildRows,
  commandLabel,
  isRefereeCommand,
  estimateRowHeight,
  isEntryVisible,
  type FeedRow,
  type RowOptions,
} from './rows';
import { systemSentence } from './text';
import { soundFor } from '../sounds';

const RUTH = 'usr_ruthruthruthruthruthr';
const SAM = 'usr_samsamsamsamsamsamsam';
const ADA = 'usr_adaadaadaadaadaadaada';

let seq = 0;
function base(userId: string | null, minute = 0) {
  seq += 1;
  return {
    seq,
    created_at: `2026-11-21T20:${String(minute).padStart(2, '0')}:00Z`,
    user_id: userId,
    visibility: 'everyone' as const,
    to: [] as string[],
  };
}

function chat(userId: string, text: string, extra: Partial<ChatEntry> = {}, minute = 0): ChatEntry {
  return { ...base(userId, minute), kind: 'chat', text, ...extra };
}

function roll(
  userId: string,
  expression: string,
  values: number[],
  modifier = 0,
  extra: Partial<RollEntry> = {},
): RollEntry {
  const total = values.reduce((a, b) => a + b, 0) + modifier;
  return {
    ...base(userId),
    kind: 'roll',
    expression,
    comment: '',
    total,
    rolls: [{ rolls: values, modifier, multiplier: 1, total }],
    seed: 1,
    secret: false,
    ...extra,
  };
}

function game(
  userId: string,
  commandType: string | null,
  events: Array<Record<string, unknown>>,
  extra: Partial<GameEntry> = {},
): GameEntry {
  return {
    ...base(userId),
    kind: 'game',
    command_type: commandType,
    revision: seq,
    session_id: 'ses_one',
    events: events as GameEntry['events'],
    messages: events.map(() => 'message'),
    ...extra,
  };
}

function step(facing: string, code = 'exploration.party.moved') {
  return { event_type: 'party_moved', code, visibility: 'player', x: 1, y: 1, facing };
}

function system(code: SystemEntry['code'], params: SystemEntry['params'] = {}): SystemEntry {
  return { ...base(RUTH), kind: 'system', code, params };
}

const ctx: TextContext = { ...emptyContext(), members: { 'character-0001': { name: 'Brenna' } } };

function rows(entries: FeedEntry[], options: Partial<RowOptions> = {}): FeedRow[] {
  return buildRows(entries, {
    selfId: SAM,
    lens: false,
    filter: 'all',
    query: '',
    textOf: (entry) => (entry.kind === 'chat' ? entry.text : ''),
    unreadAfter: null,
    now: new Date('2026-11-21T21:00:00Z'),
    timeZone: 'UTC',
    ...options,
  });
}

const types = (list: FeedRow[]) => list.map((row) => row.type);

describe('dice expressions', () => {
  it('reads what bxapi accepts', () => {
    expect(parseDiceExpression('2d6+1')).toEqual({ count: 2, sides: 6, modifier: 1, multiplier: 1 });
    expect(parseDiceExpression('d%')).toEqual({ count: 1, sides: 100, modifier: 0, multiplier: 1 });
    expect(parseDiceExpression('3d6x10')?.multiplier).toBe(10);
    expect(parseDiceExpression('1d4-1')?.modifier).toBe(-1);
  });

  it('turns down what bxapi refuses', () => {
    expect(parseDiceExpression('2d6+1d4')).toBeNull();
    expect(parseDiceExpression('banana')).toBeNull();
    expect(parseDiceExpression('0d6')).toBeNull();
  });

  it('marks a natural 20 or 1 only on a single d20', () => {
    expect(rollView(roll(SAM, '1d20+2', [20], 2)).natural).toBe(20);
    expect(rollView(roll(SAM, 'd20', [1])).natural).toBe(1);
    expect(rollView(roll(SAM, '2d20', [20, 3])).natural).toBeNull();
    expect(rollView(roll(SAM, '1d6', [1])).natural).toBeNull();
  });

  it('draws dice the kit has and lists the rest', () => {
    expect(rollView(roll(SAM, '2d6', [3, 4])).drawn).toEqual([
      { sides: 6, value: 3 },
      { sides: 6, value: 4 },
    ]);
    expect(rollView(roll(SAM, '1d3', [2])).drawn).toBeNull();
    expect(
      rollView(
        roll(
          SAM,
          '20d6',
          Array.from({ length: 20 }, () => 3),
        ),
      ).drawn,
    ).toBeNull();
  });

  it('says the roll in a sentence', () => {
    const entry = roll(SAM, '2d6+1', [4, 3], 1, { comment: 'for damage' });
    expect(rollSentence('Sam', entry)).toBe('Sam rolled 2d6+1 for damage: 4 and 3, plus 1, total 8.');
  });

  it('builds a tray roll of one kind of die', () => {
    let tray = addDie(EMPTY_TRAY, 6);
    tray = addDie(tray, 6);
    expect(trayExpression({ ...tray, modifier: -1 })).toBe('2d6-1');
    expect(trayExpression(addDie(tray, 20))).toBe('1d20');
    expect(trayExpression(EMPTY_TRAY)).toBeNull();
  });
});

describe('the composer', () => {
  const recipients: Recipient[] = [
    { user_id: RUTH, name: 'Ruth', role: 'referee' },
    { user_id: ADA, name: 'Ada Lovelace', role: 'player' },
    { user_id: 'usr_ada2', name: 'Ada', role: 'player' },
  ];
  const parse = (text: string, referee = false) => parseComposer(text, { recipients, selfId: SAM, referee });

  it('sends plain text as chat', () => {
    expect(parse('  Hello there  ')).toEqual({ kind: 'chat', text: 'Hello there' });
  });

  it('checks a roll before it goes out', () => {
    expect(parse('/r 2d6+1 for damage')).toMatchObject({ kind: 'roll', expression: '2d6+1', secret: false });
    expect(parse('/roll 2x6').kind).toBe('error');
    expect(parse('/roll')).toMatchObject({ kind: 'error' });
  });

  it('lets only a referee roll in secret', () => {
    expect(parse('/roll secret 1d20').kind).toBe('error');
    expect(parse('/roll secret 1d20', true)).toMatchObject({ kind: 'roll', secret: true });
  });

  it('whispers to the member with the longest matching name', () => {
    expect(parse('/w Ada Lovelace meet me at the door')).toMatchObject({
      kind: 'whisper',
      to: [ADA],
      text: 'meet me at the door',
    });
    expect(parse('/w ada hi')).toMatchObject({ kind: 'whisper', to: ['usr_ada2'], text: 'hi' });
    expect(parse('/whisper referees is the door trapped?')).toMatchObject({ kind: 'whisper', to: [RUTH] });
    expect(parse('/w Nobody hi').kind).toBe('error');
    expect(parse('/w Ruth').kind).toBe('error');
  });

  it('explains an unknown command', () => {
    expect(parse('/dance')).toEqual({
      kind: 'error',
      message: 'Unknown command /dance. Type / to see available commands.',
    });
    expect(parse('/help')).toEqual({ kind: 'help' });
  });

  it('suggests commands as you type a slash', () => {
    expect(matchSlashCommands('/', false).map((c) => c.usage)).not.toContain('/roll secret 1d20');
    expect(matchSlashCommands('/', true).map((c) => c.usage)).toContain('/roll secret 1d20');
    expect(matchSlashCommands('/w', false).map((c) => c.insert)).toEqual(['/w ']);
    expect(matchSlashCommands('/roll 1d20', false)).toEqual([]);
    expect(matchSlashCommands('hello', false)).toEqual([]);
  });
});

describe('chat formatting', () => {
  it('parses bold, italic, struck text, and code', () => {
    expect(parseMarkup('a **big** _quiet_ ~~old~~ `/roll`')).toEqual([
      { type: 'text', text: 'a ' },
      { type: 'strong', children: [{ type: 'text', text: 'big' }] },
      { type: 'text', text: ' ' },
      { type: 'em', children: [{ type: 'text', text: 'quiet' }] },
      { type: 'text', text: ' ' },
      { type: 'del', children: [{ type: 'text', text: 'old' }] },
      { type: 'text', text: ' ' },
      { type: 'code', text: '/roll' },
    ]);
  });

  it('leaves unmatched marks and markup as typed text', () => {
    expect(parseMarkup('2 * 3 = 6 and snake_case_name')).toEqual([
      { type: 'text', text: '2 * 3 = 6 and snake_case_name' },
    ]);
    expect(markupText(parseMarkup('<img src=x onerror=alert(1)> **hi**'))).toBe(
      '<img src=x onerror=alert(1)> hi',
    );
  });
});

describe('game entries', () => {
  const hidden = {
    event_type: 'wandering_check',
    code: 'exploration.wandering.checked',
    visibility: 'referee',
    encounter: false,
    roll: 4,
    chance: 1,
  };

  it('shows referee events only through the lens', () => {
    const entry = game(SAM, 'search', [
      {
        event_type: 'search_completed',
        code: 'exploration.search.nothing',
        visibility: 'player',
        character_id: 'character-0001',
        kind: 'secret_doors',
        found: [],
      },
      hidden,
    ]);
    const open = narrateEntry(entry, ctx, { lens: true });
    const closed = narrateEntry(entry, ctx, { lens: false });
    expect(open.items).toHaveLength(2);
    expect(closed.items).toHaveLength(1);
    expect(closed.text).toContain('Brenna searches');
  });

  it('gives a party member’s death the most weight', () => {
    const entry = game(SAM, 'resolve_battle_round', [
      { event_type: 'battle_round', code: 'battle.round.started', visibility: 'player', round: 2 },
      { event_type: 'death', code: 'combat.death.died', visibility: 'player', target_id: 'character-0001' },
    ]);
    const narration = narrateEntry(entry, ctx, { lens: false });
    expect(narration.headline).toBe('Round 2');
    expect(narration.weight).toBe('critical');
  });

  it('folds a run of battle moves into one line that names only the groups that moved', () => {
    const named: TextContext = {
      ...ctx,
      groups: {
        'group-0001': { label: 'goblin', labelPlural: 'goblins', count: 3 },
        'group-0002': { label: 'The warden', labelPlural: 'wardens', count: 1 },
        'group-0003': { label: 'ogre', labelPlural: 'ogres', count: 1 },
      },
    };
    const moved = (groupId: string, feet: number) => ({
      event_type: 'group_moved',
      code: 'battle.group.moved',
      visibility: 'player',
      group_id: groupId,
      distance_feet: feet,
    });
    const member = {
      event_type: 'member_moved',
      code: 'battle.member.moved',
      visibility: 'player',
      character_id: 'character-0001',
      group_id: 'group-0001',
      move: 'close',
      distance_feet: 10,
    };
    const summary = (events: Array<Record<string, unknown>>) => {
      const [item] = narrateEntry(game(SAM, 'resolve_battle_round', events), named, { lens: false }).items;
      return item?.kind === 'cluster' ? item.summary : null;
    };
    expect(summary([member, moved('group-0001', 30), moved('group-0001', 20), moved('group-0002', 40)])).toBe(
      'One party member moves, and the goblins and the warden move 3 times.',
    );
    expect(summary([moved('group-0002', 50), moved('group-0002', 40), moved('group-0002', 30)])).toBe(
      'The warden moves 3 times.',
    );
  });

  it('collapses party movement into one line', () => {
    const entry = game(SAM, 'move_party', [step('north')]);
    expect(movementSteps(entry, false)?.steps).toEqual([{ turned: false, facing: 'north' }]);
    expect(
      movementSteps(
        game(SAM, 'move_party', [
          step('north'),
          { event_type: 'location_entered', code: 'x', visibility: 'player' },
        ]),
        false,
      ),
    ).toBeNull();
    expect(
      movementRunText([
        { turned: false, facing: 'north' },
        { turned: false, facing: 'east' },
        { turned: true, facing: 'west' },
      ]),
    ).toBe('The party moves 2 steps and faces west.');
    expect(movementRunText([{ turned: false, facing: 'north' }])).toBe('The party moves north.');
    expect(
      movementRunText([
        { turned: false, facing: 'north' },
        { turned: false, facing: 'north' },
      ]),
    ).toBe('The party moves 2 steps north.');
    expect(movementRunText([{ turned: true, facing: 'west' }])).toBe('The party turns to face west.');
    expect(
      movementRunText([
        { turned: true, facing: 'west' },
        { turned: true, facing: 'north' },
        { turned: true, facing: 'east' },
      ]),
    ).toBe('The party turns to face east.');
  });
});

describe('feed rows', () => {
  it('groups one author’s messages and starts a new group for a whisper', () => {
    const list = rows([
      chat(SAM, 'one'),
      chat(SAM, 'two'),
      chat(SAM, 'psst', { visibility: 'users', to: [RUTH] }),
      chat(RUTH, 'three'),
    ]);
    expect(types(list)).toEqual(['day', 'messages', 'messages', 'messages']);
    const first = list[1];
    expect(first?.type === 'messages' && first.entries.map((e) => e.kind === 'chat' && e.text)).toEqual([
      'one',
      'two',
    ]);
  });

  it('starts a new group after a pause', () => {
    const list = rows([chat(SAM, 'early', {}, 0), chat(SAM, 'late', {}, 20)]);
    expect(types(list)).toEqual(['day', 'messages', 'messages']);
  });

  it('folds a run of steps into one line under one heading, and gives the next move the same heading', () => {
    const list = rows([
      game(SAM, 'move_party', [step('north')]),
      game(SAM, 'move_party', [step('north')]),
      game(SAM, 'turn_party', [step('east', 'exploration.party.turned')]),
      game(SAM, 'search', [
        {
          event_type: 'search_completed',
          code: 'exploration.search.nothing',
          visibility: 'player',
          character_id: 'character-0001',
          kind: 'secret_doors',
          found: [],
        },
      ]),
    ]);
    expect(types(list)).toEqual(['day', 'command', 'command']);
    const moves = list[1];
    expect(moves?.type === 'command' && moves.parts.map((part) => part.kind)).toEqual(['steps']);
    expect(
      moves?.type === 'command' && moves.parts[0]?.kind === 'steps' && moves.parts[0].steps,
    ).toHaveLength(3);

    const walk = rows([
      game(SAM, 'move_party', [step('east')]),
      game(SAM, 'move_party', [
        step('east'),
        { event_type: 'location_entered', code: 'x', visibility: 'player' },
      ]),
    ]);
    expect(types(walk)).toEqual(['day', 'command']);
    const group = walk[1];
    expect(group?.type === 'command' && group.parts.map((part) => part.kind)).toEqual(['steps', 'entry']);
  });

  it('hides referee-only entries without the lens', () => {
    const secret = roll(RUTH, '1d6', [3], 0, { secret: true, visibility: 'referees' });
    const note = game(
      RUTH,
      'record_note',
      [{ event_type: 'note_recorded', code: 'session.note.recorded', visibility: 'referee', text: 'x' }],
      { visibility: 'referees' },
    );
    expect(isEntryVisible(secret, SAM, false)).toBe(false);
    expect(isEntryVisible(secret, RUTH, false)).toBe(true);
    expect(isEntryVisible(note, RUTH, false)).toBe(false);
    expect(isEntryVisible(note, RUTH, true)).toBe(true);
    expect(types(rows([secret, note], { selfId: RUTH, lens: true, filter: 'hidden' }))).toEqual([
      'day',
      'messages',
      'command',
    ]);
  });

  it('filters and searches', () => {
    const entries = [chat(SAM, 'the door is stuck'), roll(SAM, '1d6', [2]), chat(RUTH, 'push harder')];
    expect(types(rows(entries, { filter: 'rolls' }))).toEqual(['day', 'messages']);
    const found = rows(entries, { query: 'DOOR' });
    expect(found.filter((row) => row.type === 'messages')).toHaveLength(1);
  });

  it('marks where unread entries from others begin', () => {
    const entries = [chat(SAM, 'mine'), chat(RUTH, 'new'), chat(RUTH, 'newer')];
    const firstSeq = entries[0]?.seq ?? 0;
    expect(types(rows(entries, { unreadAfter: firstSeq }))).toEqual([
      'day',
      'messages',
      'unread',
      'messages',
    ]);
  });

  it('marks a new session', () => {
    const list = rows([
      system('game_started', { session_id: 'ses_one', adventure_name: 'The Drowned Bell' }),
      game(SAM, 'search', [
        {
          event_type: 'search_completed',
          code: 'exploration.search.nothing',
          visibility: 'player',
          character_id: 'character-0001',
          kind: 'secret_doors',
          found: [],
        },
      ]),
      game(
        SAM,
        'search',
        [
          {
            event_type: 'search_completed',
            code: 'exploration.search.nothing',
            visibility: 'player',
            character_id: 'character-0001',
            kind: 'secret_doors',
            found: [],
          },
        ],
        { session_id: 'ses_two' },
      ),
    ]);
    expect(types(list)).toEqual(['day', 'session', 'command', 'session', 'command']);
  });
});

describe('referee detail', () => {
  it('shows the cell of a step only through the lens', () => {
    const entry = game(SAM, 'move_party', [
      step('north'),
      {
        event_type: 'door',
        code: 'exploration.door.opened',
        visibility: 'player',
        direction: 'north',
        x: 1,
        y: 1,
      },
    ]);
    const open = narrateEntry(entry, ctx, { lens: true });
    const closed = narrateEntry(entry, ctx, { lens: false });
    expect(closed.text).toContain('The party moves north.');
    const lines = (narration: typeof open) =>
      narration.items.flatMap((item) => (item.kind === 'line' ? [item.line] : []));
    expect(lines(open).some((line) => line.refereeDetail !== undefined)).toBe(true);
    expect(lines(closed).every((line) => line.refereeDetail === undefined)).toBe(true);
  });
});

describe('sounds', () => {
  it('chimes for a whisper to you and clatters for a roll', () => {
    expect(soundFor([chat(RUTH, 'psst', { visibility: 'users', to: [SAM] })], SAM)).toBe('whisper');
    expect(soundFor([chat(SAM, 'psst', { visibility: 'users', to: [RUTH] })], SAM)).toBeNull();
    expect(soundFor([roll(SAM, '1d20', [12])], SAM)).toBe('roll');
    expect(soundFor([chat(RUTH, 'hello')], SAM)).toBeNull();
  });

  it('chimes for a level gained over a whisper and a roll in the same batch', () => {
    const level = game(RUTH, 'award_xp', [
      {
        event_type: 'leveled_up',
        code: 'session.level.gained',
        visibility: 'player',
        character_id: 'character-0001',
        level_before: 1,
        level_after: 2,
        hp_gained: 4,
        hp_roll: 4,
        con_applied: false,
        title: null,
      },
    ]);
    expect(
      soundFor([chat(RUTH, 'psst', { visibility: 'users', to: [SAM] }), roll(SAM, '1d20', [12]), level], SAM),
    ).toBe('level');
  });
});

describe('recorded names', () => {
  it('names a monster from the names the server recorded with the entry', () => {
    const entry = game(SAM, 'resolve_battle_round', [
      {
        event_type: 'attack_rolled',
        code: 'combat.attack.missed',
        visibility: 'player',
        attacker_id: 'monster-0001',
        defender_id: 'character-0001',
        roll: 3,
        modifier: 0,
        total: 3,
        target: 12,
        armour_class: 7,
        attack_name: 'short sword',
      },
    ]);
    const before = narrateEntry(entry, ctx, { lens: false }).text;
    entry.names = {
      members: {},
      groups: {},
      monsters: { 'monster-0001': { label: 'goblin', label_plural: 'goblins' } },
      items: {},
    };
    const after = narrateEntry(entry, ctx, { lens: false }).text;
    expect(before).toContain('A monster misses Brenna');
    expect(after).toContain('A goblin misses Brenna');
  });
});

describe("a companion's roll", () => {
  const rolled = game(
    SAM,
    'resolve_battle_round',
    [
      {
        event_type: 'initiative_rolled',
        code: 'battle.initiative.rolled',
        visibility: 'player',
        entries: [
          { key: 'character-0001', rolls: [4], modifier: 0, total: 4 },
          { key: 'character-0009', rolls: [3], modifier: 2, total: 5 },
        ],
        order: ['character-0009', 'character-0001'],
      },
    ],
    {
      messages: ['character-0009 acts on 5.'],
      names: {
        members: { 'character-0009': 'Mirel' },
        companions: ['character-0009'],
        groups: {},
        monsters: {},
        items: {},
      },
    },
  );

  it('reads for a referee with the lens off as it does for a player, who sees no number from the sheet', () => {
    const companion = (id: string) => id === 'character-0009';
    const party = (id: string) => id.startsWith('character-');
    const copy = {
      ...rolled,
      ...redactForPlayers(rolled.events, rolled.messages, party, companion),
    };
    expect(readerEntry(rolled, false, ctx)).toEqual(copy);
    expect(copy.events).not.toEqual(rolled.events);
    expect(readerEntry(rolled, true, ctx)).toEqual(rolled);
  });
});

describe('notices about who is away', () => {
  const say = (code: SystemEntry['code'], params: SystemEntry['params']) =>
    systemSentence(system(code, params), () => 'Ruth', ctx);

  it('says whose orders anyone may give, and who is back', () => {
    const user_id = RUTH;
    expect(say('member_away', { user_id, characters: 'Garrick and Wren' })).toBe(
      'Ruth is away. Anyone can give orders for Garrick and Wren.',
    );
    expect(say('member_away', { user_id })).toBe('Ruth is away.');
    expect(say('member_back', { user_id })).toBe('Ruth is back.');
  });
});

describe('a notice about something the game refused', () => {
  it('says who tried, what they tried, and why it failed', () => {
    const refused = (command_type: string, rejections: SystemEntry['rejections']): SystemEntry => ({
      ...system('action_refused', { command_type }),
      rejections,
      names: { members: { 'character-0009': 'Garrick' }, groups: {}, monsters: {}, items: {} },
    });
    const door = refused('open_door', [{ code: 'exploration.door.stuck', params: {} }]);
    expect(systemSentence(door, () => 'Ruth', ctx)).toBe('Ruth tried to open a door. The door is stuck.');
    // The entry's own names and params word it, whoever is in the party when someone reads it.
    const params = { reason: 'overloaded', overloaded: ['character-0009'] };
    const load = refused('move_party', [{ code: 'exploration.move.cannot_move', params }]);
    expect(systemSentence(load, () => 'Ruth', ctx)).toBe(
      'Ruth tried to move the party. Garrick is carrying too much to move.',
    );
  });
});

describe('lines that differ only in the member', () => {
  const party: TextContext = {
    ...emptyContext(),
    members: {
      'character-0001': { name: 'Jory' },
      'character-0002': { name: 'Nell' },
      'character-0003': { name: 'Brisa' },
    },
  };
  const hurt = (target: string, amount: number) => ({
    event_type: 'damage_dealt',
    code: 'combat.damage.dealt',
    visibility: 'player',
    target_id: target,
    attacker_id: null,
    amount,
    rolls: [],
    keys: [],
  });
  const texts = (events: Array<Record<string, unknown>>) =>
    narrateEntry(game(SAM, 'search', events), party, { lens: false }).items.flatMap((item) =>
      item.kind === 'line' ? [item.line.text] : [],
    );

  it('joins them into one sentence, in marching order', () => {
    expect(texts([hurt('character-0003', 2), hurt('character-0001', 2), hurt('character-0002', 2)])).toEqual([
      'Jory, Nell, and Brisa each take 2 damage.',
    ]);
  });

  it('keeps lines apart that say different things, or the same thing of one member twice', () => {
    expect(texts([hurt('character-0001', 2), hurt('character-0002', 3)])).toHaveLength(2);
    expect(texts([hurt('character-0001', 2), hurt('character-0001', 2)])).toHaveLength(2);
  });
});

describe('notices in a game with no referee', () => {
  const game = { ...ctx, noReferee: true };
  const nameOf = (id: string | null | undefined) => (id === 'usr_bea' ? 'Bea' : 'Ruth');
  const say = (code: SystemEntry['code'], params: SystemEntry['params'], alone = false) =>
    systemSentence(system(code, params), nameOf, game, alone);

  it('never uses a word of a table with a referee', () => {
    expect(say('member_joined', { user_id: 'usr_bea' })).toBe('Bea joined the game.');
    expect(say('member_left', { user_id: 'usr_bea' })).toBe('Bea left the game.');
    expect(say('member_removed', { user_id: 'usr_bea' })).toBe('Ruth removed Bea from the game.');
    expect(say('member_rejoined', { user_id: 'usr_bea' })).toBe('Ruth let Bea back in.');
    expect(say('game_started', {})).toBe('Ruth began the adventure.');
  });

  it('heads a character who joins or leaves the party with what the person did', () => {
    const change = (type: string): GameEntry => ({
      ...base('usr_bea'),
      kind: 'game',
      command_type: null,
      revision: 3,
      session_id: 'session',
      messages: [],
      events: [
        { event_type: type, code: 'x', visibility: 'player', character_id: 'character-0005' },
      ] as unknown as GameEntry['events'],
    });
    expect(commandLabel(change('member_added'), game, false)).toBe('Add a character');
    expect(commandLabel(change('member_removed'), game, false)).toBe('Remove from party');
    expect(commandLabel(change('member_added'), ctx, false)).toBeNull();
  });

  it('credits a visit, an undo and a restore without changing the original start', () => {
    expect(say('game_started', { visit: true })).toBe('Ruth begins the adventure.');
    expect(say('game_started', { visit: true }, true)).toBe('');
    expect(say('game_ended', { visit_undone: true, adventure_name: 'The Bell' })).toBe(
      'The party undoes its visit to The Bell.',
    );
    expect(say('save_restored', { visit: true, label: 'The ferry' })).toBe(
      'Play continues from “The ferry”.',
    );
  });

  it('names the friend who restored a save', () => {
    expect(say('save_restored', {})).toBe('Ruth restored a save.');
    expect(say('save_restored', { label: 'Autosave: Entered the priory' })).toBe(
      'Ruth restored “Entered the priory”.',
    );
  });

  it('leaves out who plays a new player character when the person has no name', () => {
    const seat = {
      ...system('seat_changed', { user_id: 'usr_ruth', member_id: 'character-0001' }),
      user_id: null,
    };
    const game = { ...ctx, noReferee: true };
    expect(systemSentence(seat, () => 'Ruth', game)).toMatch(/^Ruth plays /);
    expect(systemSentence(seat, () => '', game, true)).toBe('');
  });

  it('names nobody to a person who plays alone', () => {
    expect(say('game_started', {}, true)).toBe('');
    expect(say('save_restored', {}, true)).toBe('Play continues from a save.');
    expect(say('save_restored', { label: 'Before the crypt' }, true)).toBe(
      'Play continues from “Before the crypt”.',
    );
    expect(say('save_restored', { label: 'Autosave: Entered the priory' }, true)).toBe(
      'Play continues from “Entered the priory”.',
    );
  });
});

describe('save notices', () => {
  it('has no line for a save that someone made or the game made', () => {
    const entry = system('save_created', { label: 'Before the crypt', autosave: false });
    expect(systemSentence(entry, () => 'Ruth', ctx)).toBe('');
    expect(isEntryVisible(entry, 'usr_ruth', true)).toBe(false);
  });

  it('quotes a save label as a name', () => {
    const nameOf = () => 'Ruth';
    expect(
      systemSentence(
        system('save_restored', { label: "Autosave: Entered the priory on Corvane's Holm", autosave: true }),
        nameOf,
        ctx,
      ),
    ).toBe("Ruth restored “Entered the priory on Corvane's Holm”.");
    expect(
      systemSentence(system('save_restored', { label: 'Before the crypt', autosave: false }), nameOf, ctx),
    ).toContain('“Before the crypt”');
  });

  it("says who started the game and leaves the adventure's name to the divider's title (F-02)", () => {
    const nameOf = () => 'Ruth';
    const started = (params: SystemEntry['params']) =>
      systemSentence(system('game_started', { session_id: 'ses_one', ...params }), nameOf, ctx);
    expect(started({ adventure_name: 'The Drowned Bell' })).toBe('Ruth started the game.');
    expect(started({})).toBe('Ruth started the game.');
  });
});

describe('adventure notices', () => {
  it('credits the referee only for a confirmed start and records who plays a waiting character', () => {
    const start = system('game_started', { visit: true });
    expect(systemSentence(start, () => 'Ruth', ctx)).toBe('Ruth begins the adventure.');
    expect(systemSentence({ ...start, user_id: null }, () => 'Ruth', ctx)).toBe(
      'The party begins the adventure.',
    );
    const seat = system('seat_changed', { visit: true, name: 'Pim', user_id: SAM });
    expect(systemSentence(seat, () => 'Sam', ctx)).toBe('Sam plays Pim.');
  });
  it('tells the change of party once and preserves the next event', () => {
    const entry = game(RUTH, 'carry_on', [
      {
        event_type: 'member_removed',
        visibility: 'player',
        name: 'Brenna',
        character_id: 'character-0001',
        reason: 'left_behind',
      },
      {
        event_type: 'member_added',
        visibility: 'player',
        name: 'Pim',
        character_id: 'character-0002',
        returned: true,
      },
      {
        event_type: 'member_removed',
        visibility: 'player',
        name: 'Tom',
        character_id: 'character-0003',
        reason: 'quit',
      },
      { event_type: 'adventure_left', visibility: 'player' },
    ]);
    expect(narrateEntry(entry, ctx, { lens: false }).text.trim()).toMatch(
      /^Brenna leaves the party for good\. Pim carries on\.\s+Tom quits and leaves the party\.\s+The party leaves the adventure\.$/,
    );
  });

  it('starts another stretch of play when the party resumes a visit', () => {
    const start = system('game_started');
    const back = game(RUTH, 'resume_adventure', [{ event_type: 'adventure_resumed' }]);
    expect(currentGameStart([start, back])).toBe(back.seq);
  });
  it('says a referee rolls a rolled dungeon, and an upload or an older notice was uploaded', () => {
    const nameOf = () => 'Ruth';
    const added = (params: SystemEntry['params']) =>
      systemSentence(system('adventure_uploaded', { adventure_id: 'adv_1', ...params }), nameOf, ctx);
    expect(added({ name: 'The Sealed Halls', source: 'rolled' })).toBe(
      'Ruth rolls a dungeon, The Sealed Halls.',
    );
    expect(added({ source: 'rolled' })).toBe('Ruth rolls a dungeon.');
    expect(added({ name: 'The Drowned Bell' })).toBe('Ruth uploaded the adventure The Drowned Bell.');
  });
});

describe('offers to join the party', () => {
  const nameOf = (id: string | null | undefined) => (id === 'usr_bea' ? 'Bea' : 'Ruth');
  const wren = { name: 'Wren', class_id: 'elf', level: 1 };

  it('says who offered, withdrew, or declined a character', () => {
    const by = (
      code: 'character_offered' | 'character_withdrawn' | 'character_declined',
      userId: string,
    ) => ({
      ...system(code, wren),
      user_id: userId,
    });
    expect(systemSentence(by('character_offered', 'usr_bea'), nameOf, ctx)).toBe(
      'Bea offers Wren, a level 1 elf, to join the party.',
    );
    expect(systemSentence(by('character_withdrawn', 'usr_bea'), nameOf, ctx)).toBe('Bea withdraws Wren.');
    expect(systemSentence(by('character_declined', 'usr_ruth'), nameOf, ctx)).toBe('Ruth declines Wren.');
  });
});

describe('talking', () => {
  it('shows players who spoke when the reaction roll is hidden', () => {
    const talk = game(RUTH, 'parley', [
      {
        event_type: 'reaction_rolled',
        code: 'encounter.reaction.rolled',
        visibility: 'referee',
        roll: 7,
        modifier: 0,
        total: 7,
        result: 'indifferent',
      },
    ]);
    talk.actor_id = 'character-0001';
    expect(isEntryVisible(talk, SAM, false)).toBe(true);
    expect(narrateEntry(talk, ctx, { lens: false }).text).toContain('Brenna talks to');
  });
});

describe('milestones', () => {
  it('gives a level gained the weight of a milestone', () => {
    const entry = game(RUTH, 'award_xp', [
      {
        event_type: 'leveled_up',
        code: 'session.level.gained',
        visibility: 'player',
        character_id: 'character-0001',
        new_level: 2,
        hit_points_gained: 3,
        title: 'Warrior',
      },
    ]);
    expect(narrateEntry(entry, ctx, { lens: false }).weight).toBe('milestone');
  });
});

describe('retainers and companions', () => {
  it('weighs a hire as major, and a day of wages as minor', () => {
    const terms = { character_id: 'character-0001', employer_id: 'character-0002' };
    const hired = game(RUTH, 'offer_retainer', [
      {
        event_type: 'retainer_hired',
        code: 'town.hiring.hired',
        visibility: 'player',
        ...terms,
        wage_cp_per_day: 100,
        treasure_share_pct: 50,
        xp_share_pct: 50,
      },
    ]);
    expect(narrateEntry(hired, ctx, { lens: false }).weight).toBe('major');
    const paid = game(RUTH, 'rest', [
      {
        event_type: 'wage_paid',
        code: 'session.retainer.wage_paid',
        visibility: 'player',
        ...terms,
        wage_cp: 100,
        paid_cp: 100,
        owed_cp: 0,
        payers: [],
        payments_cp: [],
      },
    ]);
    expect(narrateEntry(paid, ctx, { lens: false }).weight).toBe('minor');
  });
});

describe('entries without player events', () => {
  it('shows a wait that changed nothing, once', () => {
    const wait = game(SAM, 'wait', []);
    wait.names = {
      members: {},
      groups: { 'group-0001': { label: 'goblin', label_plural: 'goblins' } },
      monsters: {},
      items: {},
    };
    expect(isEntryVisible(wait, SAM, false)).toBe(true);
    const narration = narrateEntry(wait, ctx, { lens: false });
    expect(narration.items).toHaveLength(1);
    expect(narration.text).toContain('The party waits a round.');
  });

  it('says when an award was capped at one level, from the event of osrlib 2.7', () => {
    const award = game(RUTH, 'award_xp', [
      {
        event_type: 'xp_awarded',
        code: 'session.xp.awarded',
        visibility: 'player',
        character_id: 'character-0001',
        award: 5000,
        modified_award: 5000,
        gained: 2399,
        clamped: true,
      },
    ]);
    expect(narrateEntry(award, ctx, { lens: false }).text).toContain(
      'Brenna gains 2,399 of the 5,000 XP awarded.',
    );
  });

  it('says when an award was capped at one level, from an event before osrlib 2.7', () => {
    const award = game(RUTH, 'award_xp', [
      {
        event_type: 'xp_awarded',
        code: 'session.xp.awarded',
        visibility: 'player',
        character_id: 'character-0001',
        award: 5000,
        modified_award: 5000,
      },
    ]);
    award.xp_gained = { 'character-0001': 2399 };
    expect(narrateEntry(award, ctx, { lens: false }).text).toContain(
      'Brenna gains 2,399 of the 5,000 XP awarded.',
    );
  });
});

// Arrivals -----------------------------------------------------------------------------------------------------

const PRIORY = "Corvane's Holm is a low island of reeds and fallen walls.";
const UNDERCROFT = 'Low vaults of grey stone run under the ruined cloister.';

function arrival(
  dungeon: { name?: string; description: string } | null,
  level: { name?: string; number?: number; description: string } | null,
  areaId: string | null = null,
): Arrival {
  return {
    dungeon:
      dungeon === null
        ? null
        : {
            id: 'priory',
            name: dungeon.name ?? "The priory on Corvane's Holm",
            description: dungeon.description,
          },
    level:
      level === null
        ? null
        : {
            dungeon_id: 'priory',
            level_number: level.number ?? 1,
            name: level.name ?? 'The Undercroft',
            description: level.description,
          },
    area_id: areaId,
  };
}

function entered(kind: string, extra: Record<string, unknown> = {}) {
  return {
    event_type: 'location_entered',
    code: 'exploration.location.entered',
    visibility: 'player',
    location_kind: kind,
    location_id: kind === 'area' ? 'gatehouse_stair' : 'priory',
    display_name: kind === 'area' ? '' : "The priory on Corvane's Holm",
    area_name: kind === 'area' ? 'Gatehouse stair' : '',
    level_number: 1,
    dungeon_id: kind === 'area' ? 'priory' : null,
    ...extra,
  };
}

describe('arrival sheets', () => {
  it("lists the dungeon's and the level's texts, outermost first (F-04)", () => {
    const entry = game(SAM, 'enter_dungeon', [entered('dungeon')], {
      arrival: arrival({ description: PRIORY }, { description: UNDERCROFT }),
    });
    expect(arrivalPlaces(entry)).toEqual([
      { name: "The priory on Corvane's Holm", text: PRIORY },
      { name: 'The Undercroft', text: UNDERCROFT },
    ]);
  });

  it('lists only the places that have text, and names an unnamed place', () => {
    const levelOnly = game(SAM, 'use_stairs', [entered('level')], {
      arrival: arrival(null, { name: '', number: 2, description: 'The air smells of tallow.' }),
    });
    expect(arrivalPlaces(levelOnly)).toEqual([{ name: 'Level 2', text: 'The air smells of tallow.' }]);
    const unnamedDungeon = game(SAM, 'enter_dungeon', [entered('dungeon')], {
      arrival: arrival({ name: '', description: PRIORY }, { description: '' }),
    });
    expect(arrivalPlaces(unnamedDungeon)).toEqual([{ name: 'The dungeon', text: PRIORY }]);
  });

  it('has no sheet for empty or whitespace texts, or for a return (F-05)', () => {
    const blank = game(SAM, 'enter_dungeon', [entered('dungeon')], {
      arrival: arrival({ description: '' }, { description: '  \n\t ' }, 'gatehouse_stair'),
    });
    expect(arrivalPlaces(blank)).toEqual([]);
    expect(arrivalPlaces(game(SAM, 'use_stairs', [entered('level')]))).toEqual([]);
  });

  it('counts a sheet in the height it guesses for a row', () => {
    const plain = game(SAM, 'enter_dungeon', [entered('dungeon')]);
    const first = game(SAM, 'enter_dungeon', [entered('dungeon')], {
      arrival: arrival({ description: PRIORY.repeat(8) }, { description: UNDERCROFT.repeat(4) }),
    });
    const height = (entry: GameEntry) => {
      const row = rows([entry]).find((candidate) => candidate.type === 'command');
      return row === undefined ? 0 : estimateRowHeight(row);
    };
    // About 13 lines of text, two headings, and the paper around them.
    expect(height(first) - height(plain)).toBeGreaterThan(300);
  });

  it('names the room each line of a room entry is about', () => {
    const entry = game(SAM, 'enter_dungeon', [entered('dungeon'), entered('area')]);
    const lines = narrateEntry(entry, ctx, { lens: false }).items.flatMap((item) =>
      item.kind === 'line' ? [item.line.place] : [],
    );
    expect(lines).toEqual([
      { kind: 'dungeon', room: null },
      { kind: 'area', room: { dungeonId: 'priory', level: 1, areaId: 'gatehouse_stair' } },
    ]);
  });

  it("names the right room when a referee's place sits between a player's two places", () => {
    const hidden = entered('area', {
      visibility: 'referee',
      location_id: 'secret_vault',
      area_name: 'Secret vault',
    });
    const entry = game(SAM, 'enter_dungeon', [entered('dungeon'), hidden, entered('area')]);
    const places = (lens: boolean) =>
      narrateEntry(entry, ctx, { lens }).items.flatMap((item) =>
        item.kind === 'line' ? [item.line.place] : [],
      );
    expect(places(false)).toEqual([
      { kind: 'dungeon', room: null },
      { kind: 'area', room: { dungeonId: 'priory', level: 1, areaId: 'gatehouse_stair' } },
    ]);
    expect(places(true)).toEqual([
      { kind: 'dungeon', room: null },
      { kind: 'area', room: { dungeonId: 'priory', level: 1, areaId: 'secret_vault' } },
      { kind: 'area', room: { dungeonId: 'priory', level: 1, areaId: 'gatehouse_stair' } },
    ]);
  });
});

describe('room texts', () => {
  const view = {
    explored: [
      {
        dungeon_id: 'priory',
        level_number: 1,
        name: 'The Undercroft',
        description: '',
        areas: [
          { id: 'gatehouse_stair', name: 'Gatehouse stair', description: 'Steps lead down.' },
          { id: 'guardroom', name: 'Guardroom', description: ' ' },
        ],
      },
    ],
  } as unknown as PlayerView;
  const room = (areaId: string) => ({ dungeonId: 'priory', level: 1, areaId });

  it("reads a room's text from the player view for an entry of the current game (F-07)", () => {
    const lookup = roomTextLookup(view, 10);
    expect(lookup(room('gatehouse_stair'), 11)).toBe('Steps lead down.');
    expect(lookup(room('guardroom'), 11)).toBeNull();
    expect(lookup({ ...room('gatehouse_stair'), level: 2 }, 11)).toBeNull();
  });

  it('reads no text for an entry of an earlier game', () => {
    expect(roomTextLookup(view, 10)(room('gatehouse_stair'), 9)).toBeNull();
    expect(roomTextLookup(null, 0)(room('gatehouse_stair'), 9)).toBeNull();
  });

  it('starts the current game at the newest start or end notice', () => {
    expect(currentGameStart([chat(SAM, 'hello')])).toBe(0);
    const started = system('game_started');
    expect(currentGameStart([system('game_ended'), started, chat(SAM, 'hello')])).toBe(started.seq);
  });

  it('starts the current game again at a restore, because the restored game explored other rooms', () => {
    const restored = system('save_restored');
    expect(currentGameStart([system('game_started'), chat(SAM, 'hello'), restored, chat(SAM, 'back')])).toBe(
      restored.seq,
    );
  });
});

describe('the start divider', () => {
  it("shows the adventure's description, and nothing for an empty one (F-03)", () => {
    expect(startDescription(system('game_started', { adventure_description: 'On still nights...' }))).toBe(
      'On still nights...',
    );
    expect(startDescription(system('game_started', { adventure_description: ' \n ' }))).toBeNull();
    expect(startDescription(system('game_started'))).toBeNull();
    expect(startDescription(system('game_ended', { adventure_description: 'x' }))).toBeNull();
  });

  it('counts the description in the height it guesses for the divider', () => {
    const plain: FeedRow = { type: 'session', key: 's', entry: system('game_started'), sessionId: null };
    const described: FeedRow = {
      ...plain,
      entry: system('game_started', { adventure_description: PRIORY.repeat(6) }),
    };
    expect(estimateRowHeight(described) - estimateRowHeight(plain)).toBeGreaterThan(200);
  });
});

describe('a battle on a grid', () => {
  const opened = (moves: Record<string, string> = {}) =>
    game(SAM, 'declare_tactical_round', [
      { event_type: 'tactical_round', code: 'tactical.round.opened', visibility: 'player', round: 3, moves },
    ]);

  it('heads a round that opens with the round number and gives each round its own heading', () => {
    const list = rows([opened(), opened()]);
    const commands = list.filter((row) => row.type === 'command');
    expect(commands.map((row) => row.group)).toEqual(['round', 'round']);
    expect(narrateEntry(opened(), ctx, { lens: false }).headline).toBe('Round 3');
    expect(commandLabel(opened(), ctx, true)).toBe('Battle round');
  });

  it('keeps a declared move under the heading', () => {
    const narration = narrateEntry(opened({ 'character-0001': 'fighting_withdrawal' }), ctx, { lens: false });
    expect(narration.headline).toBe('Round 3');
    expect(narration.items).toHaveLength(1);
    expect(narration.text).toContain('Brenna declares a fighting withdrawal.');
    expect(narration.text).not.toContain('begins');
  });

  it('names the member whose turn ended, or the party', () => {
    const one = game(SAM, 'end_tactical_turn', [], { actor_id: 'character-0001' });
    expect(commandLabel(one, ctx, true)).toBe("End Brenna's turn");
    expect(commandLabel(game(SAM, 'end_tactical_turn', []), ctx, true)).toBe("End the party's turn");
    const named = game(SAM, 'end_tactical_turn', [], {
      actor_id: 'character-0009',
      names: { members: { 'character-0009': 'Mazpar' }, groups: {}, monsters: {}, items: {} },
    });
    expect(commandLabel(named, ctx, true)).toBe("End Mazpar's turn");
    const plural = game(SAM, 'end_tactical_turn', [], {
      actor_id: 'character-0009',
      names: { members: { 'character-0009': 'Silas' }, groups: {}, monsters: {}, items: {} },
    });
    expect(commandLabel(plural, ctx, true)).toBe("End Silas's turn");
  });

  it('names neither the command nor the companion to a referee with the lens off, as to a player', () => {
    const names = {
      members: { 'character-0009': 'Mirel' },
      groups: {},
      monsters: {},
      items: {},
      companions: ['character-0009'],
    };
    const prepared = game(SAM, 'prepare_spells', [], { actor_id: 'character-0009', names });
    expect(commandLabel(prepared, ctx, true)).not.toBeNull();
    expect(commandLabel(prepared, ctx, false)).toBeNull();
    expect(isRefereeCommand(prepared)).toBe(true);
    // The party buys a healing for the companion, so everyone reads what it was.
    const healed = game(SAM, 'purchase_healing', [], { actor_id: 'character-0009', names });
    expect(commandLabel(healed, ctx, false)).not.toBeNull();
  });

  const turn = (code: string, id: string) => ({
    event_type: 'tactical_turn',
    code,
    visibility: 'player',
    combatant_id: id,
    label: '',
  });

  it('names a delay as a delay', () => {
    const delayed = game(SAM, 'end_tactical_turn', [turn('tactical.turn.delayed', 'character-0001')], {
      actor_id: 'character-0001',
    });
    expect(commandLabel(delayed, ctx, true)).toBe('Have Brenna act last');
  });

  it('gives the ends of different turns headings of their own, so each heading names its own turn', () => {
    const ended = (actor: string | null) =>
      game(SAM, 'end_tactical_turn', [turn('tactical.turn.ended', actor ?? 'character-0002')], {
        actor_id: actor,
      });
    const list = rows([ended('character-0001'), ended('character-0002'), ended(null), ended(null)]);
    const commands = list.filter((row) => row.type === 'command');
    expect(commands.map((row) => row.entries.length)).toEqual([1, 1, 2]);
  });
});

describe('the blocks of the story in a game with no referee', () => {
  const party: TextContext = {
    ...emptyContext(),
    noReferee: true,
    members: { 'character-0001': { name: 'Brenna' }, 'character-0002': { name: 'Wren' } },
  };
  const none = { pp: 0, gp: 0, ep: 0, sp: 0, cp: 0 };
  const took = (id: string, gp: number) => ({
    event_type: 'item_acquired',
    code: 'item.acquired',
    visibility: 'player',
    origin: 'treasure',
    character_id: id,
    item_ids: [],
    item_quantities: {},
    coins_gp_value: gp,
    coins: { ...none, gp },
  });
  const items = (command: string, events: Record<string, unknown>[], context = party) =>
    narrateEntry(game(SAM, command, events), context, { lens: false }).items;

  it('sums the treasure of the whole party, with each share folded under it', () => {
    const [item, ...rest] = items('take_treasure', [took('character-0001', 41), took('character-0002', 40)]);
    expect(rest).toEqual([]);
    if (item?.kind !== 'shares') throw new Error('No shares.');
    expect(item.line.text).toMatch(/^The party takes .*81 gold pieces/);
    expect(item.shares.map((line) => line.text)).toEqual([
      expect.stringMatching(/^Brenna .*41 gold pieces/),
      expect.stringMatching(/^Wren .*40 gold pieces/),
    ]);
  });

  it("leaves the adventure's closing words to the end screen, with a referee and without one", () => {
    const closing = 'The carts roll again.';
    const won = [
      {
        event_type: 'quest_completed',
        code: 'q',
        visibility: 'player',
        quest_id: 'road',
        name: 'The road',
        narrative: closing,
      },
      {
        event_type: 'adventure_completed',
        code: 'a',
        visibility: 'player',
        quest_id: 'road',
        name: 'The road',
        narrative: closing,
      },
    ];
    const words = (context: TextContext) =>
      items('move_party', won, context).flatMap((item) => (item.kind === 'line' ? [item.line.text] : []));
    for (const noReferee of [true, false])
      expect(words({ ...party, noReferee })).toEqual([
        'The road is complete.',
        'The party wins the adventure.',
      ]);
  });

  it("keeps a quest's completion words in the story when the win comes with a later command", () => {
    const [item] = items('move_party', [
      {
        event_type: 'quest_completed',
        code: 'q',
        visibility: 'player',
        quest_id: 'road',
        name: 'The road',
        narrative: 'The carts roll again.',
      },
    ]);
    expect(item?.kind === 'line' ? item.line.text : '').toContain('The carts roll again.');
  });

  it("folds the survivors' gains under the expedition's award, and leaves out what a trigger grants after it", () => {
    const gained = (id: string, xp: number) => ({
      event_type: 'xp_awarded',
      code: 'xp',
      visibility: 'player',
      character_id: id,
      award: xp,
      modified_award: xp,
      gained: xp,
      clamped: false,
    });
    const story = items('travel_to_town', [
      {
        event_type: 'adventure_xp_award',
        code: 'session.xp.awarded',
        visibility: 'player',
        treasure_xp: 400,
        monster_xp: 0,
        share: 200,
        survivors: ['character-0001', 'character-0002'],
      },
      gained('character-0001', 160),
      gained('character-0002', 200),
      gained('character-0001', 2239),
      gained('character-0002', 3500),
    ]);
    const [award, ...rest] = story;
    if (award?.kind !== 'shares') throw new Error('No award.');
    expect(award.shares.map((line) => line.text)).toEqual([
      expect.stringMatching(/^Brenna .*160/),
      expect.stringMatching(/^Wren .*200/),
    ]);
    const after = rest.flatMap((item) => (item.kind === 'line' ? [item.line.text] : []));
    expect(after.join(' ')).toMatch(/2,239.*3,500/);
  });

  it('counts what each member gains in XP', () => {
    const gained = (id: string) => ({
      event_type: 'xp_awarded',
      code: 'xp',
      visibility: 'player',
      character_id: id,
      award: 18,
      modified_award: 18,
      gained: 18,
      clamped: false,
    });
    const lines = items('grant', [gained('character-0001'), gained('character-0002')]);
    expect(lines.map((item) => (item.kind === 'line' ? item.line.text : ''))).toEqual([
      'Brenna and Wren each gain 18 XP.',
    ]);
  });

  it('leaves one share as its own line, and leaves every share a line at a table with a referee', () => {
    expect(items('take_treasure', [took('character-0001', 41)]).map((item) => item.kind)).toEqual(['line']);
    const refereed = items('take_treasure', [took('character-0001', 41), took('character-0002', 40)], {
      ...party,
      noReferee: false,
    });
    expect(refereed.some((item) => item.kind === 'shares')).toBe(false);
  });

  it("leads the block with a trap's own words, and says the same words once", () => {
    const journal = (text: string) => ({
      event_type: 'journal_entry_added',
      code: 'adventure.journal',
      visibility: 'player',
      text,
      speaker: null,
    });
    const told = items('move_party', [
      {
        event_type: 'trap',
        code: 'exploration.trap.sprung',
        visibility: 'player',
        character_id: 'character-0001',
        narrative: 'The floor gives way.',
      },
      { event_type: 'death', code: 'combat.death', visibility: 'player', target_id: 'character-0001' },
      journal('The floor gives way.'),
      journal('The shaft leads to the crypt.'),
    ]);
    const [block, after] = told;
    if (block?.kind !== 'trap' || after?.kind !== 'line') throw new Error('No trap block.');
    expect(block.lines.map((line) => line.eventType)).toEqual(['trap', 'death']);
    expect(block.lines[0]?.text).toBe('The floor gives way.');
    expect(after.line.journal?.text).toBe('The shaft leads to the crypt.');
    expect(told).toHaveLength(2);
  });

  it("puts the adventure's words before what the trap did, in one block", () => {
    const [moved, block] = items('move_party', [
      step('north'),
      {
        event_type: 'trap',
        code: 'exploration.trap.sprung',
        visibility: 'player',
        character_id: 'character-0001',
      },
      { event_type: 'death', code: 'combat.death', visibility: 'player', target_id: 'character-0001' },
      {
        event_type: 'journal_entry_added',
        code: 'adventure.journal',
        visibility: 'player',
        text: 'The floor gives way.',
        speaker: null,
      },
    ]);
    expect(moved?.kind).toBe('line');
    if (block?.kind !== 'trap') throw new Error('No trap block.');
    expect(block.lines[0]?.journal?.text).toBe('The floor gives way.');
    expect(block.lines[1]?.text).toBe('A trap springs on Brenna.');
    expect(block.lines).toHaveLength(3);
  });
});
