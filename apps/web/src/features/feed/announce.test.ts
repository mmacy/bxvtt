import type { GameEntry, SystemEntry } from '@bxvtt/shared/protocol';
import { emptyContext } from '@bxvtt/shared/text';
import { describe, expect, it } from 'vitest';
import { announcementFor } from './announce';

function started(params: SystemEntry['params']): SystemEntry {
  return {
    seq: 1,
    created_at: '2026-11-21T20:00:00Z',
    user_id: 'usr_ruthruthruthruthruthr',
    visibility: 'everyone',
    to: [],
    kind: 'system',
    code: 'game_started',
    params: { session_id: 'ses_one', ...params },
  };
}

const options = {
  ctx: emptyContext(),
  lens: false,
  selfId: 'usr_samsamsamsamsamsamsam',
  nameOf: () => 'Ruth',
  mapShown: true,
  inFight: false,
};

function entered(kind: string, extra: Record<string, unknown> = {}) {
  return {
    event_type: 'location_entered',
    code: 'exploration.location.entered',
    visibility: 'player',
    location_kind: kind,
    location_id: kind === 'area' ? 'gatehouse_stair' : 'priory',
    display_name: kind === 'town' ? 'Hollin Ferry' : "The priory on Corvane's Holm",
    area_name: kind === 'area' ? 'Gatehouse stair' : '',
    level_number: kind === 'town' ? null : 1,
    dungeon_id: kind === 'area' ? 'priory' : null,
    ...extra,
  };
}

function moved(events: Array<Record<string, unknown>>): GameEntry {
  return {
    seq: 2,
    created_at: '2026-11-21T20:05:00Z',
    user_id: 'usr_ruthruthruthruthruthr',
    visibility: 'everyone',
    to: [],
    kind: 'game',
    command_type: 'enter_dungeon',
    revision: 2,
    session_id: 'ses_one',
    events: events as GameEntry['events'],
    messages: events.map(() => ''),
    names: { members: {}, groups: {}, monsters: {}, items: {}, levels: { 'priory:1': 'The Undercroft' } },
  };
}

describe('announcing a march', () => {
  const march = (more: Array<Record<string, unknown>> = []): GameEntry => ({
    ...moved([
      {
        event_type: 'march_ended',
        code: 'travel.march.arrived',
        visibility: 'player',
        direction: 'south',
        rounds: 1440,
        at: '0405',
      },
      {
        event_type: 'hex_entered',
        code: 'travel.hex.entered',
        visibility: 'player',
        at: '0405',
        terrain: 'swamp',
        name: '',
        first: true,
      },
      ...more,
    ]),
    command_type: 'travel',
  });

  it.each([true, false])('leaves the hex to the stage, with the map beside the feed: %s', (mapShown) => {
    expect(announcementFor(march(), { ...options, mapShown }) ?? '').not.toMatch(/hex|swamp/i);
  });

  it.each([true, false])(
    'leaves a corrected map to the stage, with the map beside the feed: %s',
    (mapShown) => {
      const found = {
        event_type: 'bearings_found',
        code: 'travel.bearings.found',
        visibility: 'player',
        reason: 'chart',
        at: '0503',
        reckoned: '0702',
      };
      expect(announcementFor(march([found]), { ...options, mapShown }) ?? '').not.toMatch(
        /corrects|bearings/,
      );
    },
  );
});

describe('announcing arrivals', () => {
  const entry = moved([entered('dungeon'), entered('area')]);

  it('leaves an arrival in the dungeon to the scene panel while the map is on screen (10.3)', () => {
    expect(announcementFor(entry, options)).toBeNull();
  });

  it('reads the arrival when the map is not on screen', () => {
    expect(announcementFor(entry, { ...options, mapShown: false })).toBe(
      "The party enters the Undercroft in the priory on Corvane's Holm. The party enters the gatehouse stair.",
    );
  });

  it('reads the rest of the entry when it leaves the arrival to the scene panel', () => {
    const award = {
      event_type: 'xp_awarded',
      code: 'session.xp.awarded',
      visibility: 'player',
      character_id: 'character-0001',
      award: 100,
      modified_award: 100,
      level_after: 1,
      gained: 100,
    };
    expect(announcementFor(moved([entered('dungeon'), award]), options)).toBe('A party member gains 100 XP.');
  });

  it('leaves a level gained and a journal entry to the stage, which reads them as they show', () => {
    const journal = {
      event_type: 'journal_entry_added',
      code: 'session.journal.entry_added',
      visibility: 'player',
      rounds: 0,
      text: 'A bell tolls once.',
    };
    const level = {
      event_type: 'leveled_up',
      code: 'session.level.gained',
      visibility: 'player',
      character_id: 'character-0001',
      level_before: 1,
      level_after: 2,
      hp_gained: 4,
      hp_roll: 3,
      con_applied: true,
      title: 'Warrior',
    };
    expect(announcementFor(moved([entered('dungeon'), journal, level]), options)).toBeNull();
  });

  it('reads what a use did to the end, however long its author wrote it', () => {
    const narrative = `${'He talks on. '.repeat(30)}The stair is under the altar.`;
    const used = {
      event_type: 'feature_used',
      code: 'exploration.feature.used',
      visibility: 'player',
      character_id: 'character-0001',
      label: 'Hear him out',
      narrative,
    };
    expect(announcementFor({ ...moved([used]), command_type: 'use_feature' }, options)).toBe(narrative);
  });

  it("reads a trap's own words to the end too", () => {
    const narrative = `${'The blocks groan. '.repeat(30)}One falls.`;
    const found = { event_type: 'trap', code: 'exploration.trap.found', visibility: 'player', narrative };
    expect(announcementFor({ ...moved([found]), command_type: 'search' }, options)).toBe(narrative);
  });

  it('leaves a companion who joins to the card on the stage, except in a fight', () => {
    const joins = {
      event_type: 'member_added',
      code: 'session.member.added',
      visibility: 'player',
      character_id: 'character-0006',
      name: 'Mirel',
      class_id: 'fighter',
      shown_class_id: 'fighter',
      level: 1,
      kind: 'companion',
      controller_id: null,
    };
    expect(announcementFor(moved([joins]), options)).toBeNull();
    expect(announcementFor(moved([joins]), { ...options, inFight: true })).toBe(
      'Mirel, a fighter, joins the party as a companion.',
    );
  });

  it('leaves a promotion, a desertion, and a quitting to the card on the stage, except in a fight', () => {
    const promoted = {
      event_type: 'member_kind_changed',
      code: 'session.member.kind_changed',
      visibility: 'player',
      character_id: 'character-0006',
      previous_kind: 'retainer',
      kind: 'player_character',
    };
    const leaves = (reason: string) => ({
      event_type: 'member_removed',
      code: 'session.member.removed',
      visibility: 'player',
      character_id: 'character-0007',
      name: 'Kes',
      reason,
      removed_with: null,
    });
    for (const event of [promoted, leaves('deserted'), leaves('quit')]) {
      expect(announcementFor(moved([event]), options)).toBeNull();
      expect(announcementFor(moved([event]), { ...options, inFight: true })).not.toBeNull();
    }
    // The card doesn't show a dismissal, so the feed reads it.
    expect(announcementFor(moved([leaves('dismissed')]), options)).toBe('The party dismisses Kes.');
  });

  it('reads the party’s arrival in town, which has no scene panel', () => {
    expect(announcementFor(moved([entered('town')]), options)).toBe('The party arrives in Hollin Ferry.');
  });
});

describe("announcing a confused member's turn", () => {
  it('leaves the line that opens the turn to the board, which reads it as the turn plays', () => {
    const entry = moved([
      { event_type: 'tactical_turn', code: 'tactical.turn.started', visibility: 'player', combatant_id: 'x' },
      { event_type: 'tactical_turn', code: 'tactical.turn.ended', visibility: 'player', combatant_id: 'x' },
    ]);
    expect(announcementFor({ ...entry, confused_turns: ['x'] }, { ...options, inFight: true })).toBeNull();
  });
});

describe('announcing the start divider', () => {
  it('reads the title, then the line, as a reader sees them (F-01, F-02)', () => {
    expect(announcementFor(started({ adventure_name: 'The Drowned Bell' }), options)).toBe(
      'The Drowned Bell. Ruth started the game.',
    );
  });

  it('reads the line alone when the game names no adventure', () => {
    expect(announcementFor(started({}), options)).toBe('Ruth started the game.');
  });
});

describe('announcing a chase', () => {
  it('says the rounds that are the same once', () => {
    const round = (number: number, gap: number) => ({
      event_type: 'pursuit',
      code: 'encounter.pursuit.round',
      visibility: 'player',
      round: number,
      gap_feet: gap,
    });
    const text = announcementFor(
      { ...moved([round(2, 20), round(3, 20), round(4, 20), round(5, 40)]), command_type: 'wait' },
      options,
    );
    expect(text?.match(/20 feet/g)).toHaveLength(1);
    expect(text?.match(/40 feet/g)).toHaveLength(1);
  });
});
