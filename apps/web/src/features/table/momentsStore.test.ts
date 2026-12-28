import type { FeedEntry, GameEntry } from '@bxvtt/shared/protocol';
import { emptyContext } from '@bxvtt/shared/text';
import { describe, expect, it } from 'vitest';
import { trackEntries, useMoments, type Tracker } from './momentsStore';

const RUTH = 'usr_ruthruthruthruthruthr';
const SAM = 'usr_samsamsamsamsamsamsam';

let seq = 10;

function game(events: Array<Record<string, unknown>>, extra: Partial<GameEntry> = {}): GameEntry {
  seq += 1;
  return {
    seq,
    created_at: '2026-12-18T20:00:00Z',
    user_id: SAM,
    visibility: 'everyone',
    to: [],
    kind: 'game',
    command_type: 'move_party',
    revision: seq,
    session_id: 'ses_one',
    events: events as GameEntry['events'],
    messages: events.map(() => ''),
    names: {
      members: { 'character-0001': 'Wren' },
      groups: {},
      monsters: {},
      items: {},
      levels: {},
    },
    ...extra,
  };
}

const journal = (text: string) => ({
  event_type: 'journal_entry_added',
  code: 'session.journal.entry_added',
  visibility: 'player',
  rounds: 120,
  text,
  speaker: null,
});
const level = {
  event_type: 'leveled_up',
  code: 'session.level.gained',
  visibility: 'player',
  character_id: 'character-0001',
  level_before: 1,
  level_after: 2,
  hp_gained: 5,
  hp_roll: 5,
  con_applied: false,
  title: 'Warrior',
};
const started = { event_type: 'encounter_started', code: 'encounter.started', visibility: 'player' };
const round = { event_type: 'battle_round', code: 'battle.round', visibility: 'player', round: 1 };
const ended = (outcome: string) => ({
  event_type: 'encounter_ended',
  code: 'encounter.ended',
  visibility: 'player',
  outcome,
});

function start(feed: FeedEntry[]): Tracker {
  return {
    processed: feed.at(-1)?.seq ?? 0,
    held: { levels: [], people: [], journals: [], gone: [], handedOver: [] },
    queue: { levels: [], people: [], journals: [], gone: [], handedOver: [] },
  };
}

describe('trackEntries', () => {
  it('queues a journal entry and a level gained outside a fight, and nothing from before it started', () => {
    const before = [game([journal('The old entry, read before the page loaded.')])];
    const tracker = start(before);
    const feed = [
      ...before,
      game([journal('The gate creaks open.')]),
      game([level], { command_type: 'award_xp' }),
    ];
    const next = trackEntries(tracker, feed, emptyContext(), SAM);
    expect(next.queue.journals.map((j) => j.text)).toEqual(['The gate creaks open.']);
    expect(next.queue.levels).toMatchObject([{ memberId: 'character-0001', levelAfter: 2, hpGained: 5 }]);
    expect(next.queue.levels[0]?.sentence).toBe(
      'Wren reaches level 2 and gains 5 hit points. Wren earns the title Warrior.',
    );
  });

  it('leaves a fight with a summary to the summary', () => {
    const feed: FeedEntry[] = [game([])];
    const tracker = start(feed);
    feed.push(
      game([started]),
      game([round, journal('The beast gets up again.')]),
      game([round, ended('victory'), level]),
    );
    const next = trackEntries(tracker, feed, emptyContext(), SAM);
    expect(next.queue.journals).toEqual([]);
    expect(next.queue.levels).toEqual([]);
    expect(next.held.journals).toEqual([]);
  });

  it('holds what a fight brings until it ends, and shows it when the fight closes with no summary', () => {
    const feed: FeedEntry[] = [game([])];
    let tracker = start(feed);
    feed.push(game([started, journal('The ferryman calls a warning.')]));
    tracker = trackEntries(tracker, feed, emptyContext(), SAM);
    expect(tracker.queue.journals).toEqual([]);
    expect(tracker.held.journals).toHaveLength(1);
    feed.push(game([ended('evaded')], { command_type: 'evade' }));
    tracker = trackEntries(tracker, feed, emptyContext(), SAM);
    expect(tracker.queue.journals.map((j) => j.text)).toEqual(['The ferryman calls a warning.']);
    expect(tracker.held.journals).toEqual([]);
  });

  it('shows what comes after a save restored during a fight, and drops what the undone fight brought', () => {
    const feed: FeedEntry[] = [game([])];
    let tracker = start(feed);
    feed.push(game([started]), game([round, journal('The undone fight adds this.')]));
    tracker = trackEntries(tracker, feed, emptyContext(), SAM);
    expect(tracker.held.journals).toHaveLength(1);
    feed.push(
      game([journal('The restored game adds this.')], { session_id: 'ses_two' }),
      game([level], { command_type: 'award_xp', session_id: 'ses_two' }),
    );
    tracker = trackEntries(tracker, feed, emptyContext(), SAM);
    expect(tracker.queue.journals.map((j) => j.text)).toEqual(['The restored game adds this.']);
    expect(tracker.queue.levels).toHaveLength(1);
    expect(tracker.held.journals).toEqual([]);
  });

  it("leaves out the reader's own entry, but not one a trigger adds for the same reader", () => {
    const feed: FeedEntry[] = [game([])];
    const tracker = start(feed);
    feed.push(
      game([journal('A note the referee wrote.')], { command_type: 'add_journal_entry', user_id: RUTH }),
      game([journal('A trigger fires as the referee places the party.')], {
        command_type: 'place_party',
        user_id: RUTH,
      }),
    );
    expect(trackEntries(tracker, feed, emptyContext(), RUTH).queue.journals.map((j) => j.text)).toEqual([
      'A trigger fires as the referee places the party.',
    ]);
    expect(trackEntries(tracker, feed, emptyContext(), SAM).queue.journals).toHaveLength(2);
  });
});

describe('changes in the party', () => {
  const HILD = 'character-0005';
  const names = {
    members: { 'character-0001': 'Wren', [HILD]: 'Hild' },
    groups: {},
    monsters: {},
    items: {},
    levels: {},
  };
  const joined = (kind: string) => ({
    event_type: 'member_added',
    code: 'session.member.added',
    visibility: 'player',
    character_id: HILD,
    name: 'Hild',
    class_id: 'fighter',
    shown_class_id: 'fighter',
    level: 0,
    kind,
    controller_id: null,
  });
  const left = (reason: string) => ({
    event_type: 'member_removed',
    code: 'session.member.removed',
    visibility: 'player',
    character_id: HILD,
    name: 'Hild',
    reason,
    given_to: null,
    removed_with: null,
  });
  const promoted = {
    event_type: 'member_kind_changed',
    code: 'session.member.kind_changed',
    visibility: 'player',
    character_id: HILD,
    kind: 'player_character',
    employer_id: null,
  };
  const people = (events: Array<Record<string, unknown>>, extra: Partial<GameEntry> = {}, reader = RUTH) => {
    const before: FeedEntry[] = [game([])];
    const tracker = start(before);
    const entry = game(events, { names, ...extra });
    return trackEntries(tracker, [...before, entry], emptyContext(), reader).queue.people;
  };

  it("shows a companion who joins and a retainer who deserts or quits, in the feed's words", () => {
    expect(people([joined('companion')])).toMatchObject([
      {
        memberId: HILD,
        name: 'Hild',
        text: 'Hild, a fighter, joins the party as a companion.',
        detail: 'The referee controls Hild.',
      },
    ]);
    expect(people([left('deserted')])[0]?.text).toBe('Hild deserts the party. Their gear goes with them.');
    expect(people([left('quit')])[0]?.text).toBe('Hild quits and leaves the party.');
  });

  it('leaves out what somebody chose: a hire, a dismissal, and a departure with the story', () => {
    expect(people([joined('retainer')])).toEqual([]);
    for (const reason of ['dismissed', 'removed', 'left']) expect(people([left(reason)])).toEqual([]);
  });

  it("leaves out what the reader's own screen already says", () => {
    const own = { command_type: 'promote_retainer', user_id: SAM };
    expect(people([promoted], own, SAM)).toEqual([]);
    expect(people([promoted], own, RUTH)[0]?.text).toBe('Hild is now a player character.');
  });

  it("never shows a referee's event", () => {
    expect(people([{ ...joined('companion'), visibility: 'referee' }])).toEqual([]);
  });

  describe('on the open cards', () => {
    /** Reads entries one at a time into the store, as they arrive. */
    function cards(entries: GameEntry[], reader = SAM) {
      const feed: FeedEntry[] = [game([], { seq: 1 })];
      useMoments.getState().reset();
      const read = () =>
        useMoments.getState().update({
          tableId: 'tbl_one',
          feed: [...feed],
          ctx: emptyContext(),
          selfId: reader,
          playing: false,
          storyShown: false,
        });
      read();
      for (const entry of entries) {
        feed.push(entry);
        read();
      }
      const { levels, people: changes } = useMoments.getState();
      return { levels, people: changes };
    }
    const handedOver = {
      event_type: 'control_changed',
      code: 'session.member.control_changed',
      visibility: 'player',
      character_id: HILD,
      controller_id: 'character-0001',
      previous_controller_id: null,
      cause: null,
    };

    it('drops who controls a companion once someone else does, and keeps that they joined', () => {
      const { people: changes } = cards([
        game([joined('companion')], { names }),
        game([handedOver], { names }),
      ]);
      expect(changes).toMatchObject([
        { text: 'Hild, a fighter, joins the party as a companion.', detail: null },
      ]);
    });

    it('has one line for each person, the latest', () => {
      const { people: changes } = cards([
        game([joined('companion')], { names }),
        game([left('deserted')], { names }),
      ]);
      expect(changes.map((change) => change.text)).toEqual([
        'Hild deserts the party. Their gear goes with them.',
      ]);
    });

    it('drops the line and the level of someone who leaves in any other way', () => {
      const gained = { ...level, character_id: HILD };
      const kept = cards([game([joined('companion')], { names }), game([gained, level], { names })]);
      expect(kept.people).toHaveLength(1);
      expect(kept.levels).toHaveLength(2);
      const after = cards([
        game([joined('companion')], { names }),
        game([gained, level], { names }),
        game([left('removed')], { names }),
      ]);
      expect(after.people).toEqual([]);
      expect(after.levels.map((gain) => gain.memberId)).toEqual(['character-0001']);
    });

    it('drops the level of someone who deserts in a fight that has a summary', () => {
      const { levels } = cards([
        game([{ ...level, character_id: HILD }], { names }),
        game([started], { names }),
        game([round, left('deserted')], { names }),
        game([ended('victory')], { names }),
      ]);
      expect(levels).toEqual([]);
    });

    it('marks what the reader hears from the result of their own referee command', () => {
      const add = { names, command_type: 'join_party', user_id: RUTH };
      expect(cards([game([joined('companion')], add)], RUTH).people[0]?.heard).toBe(true);
      expect(cards([game([joined('companion')], add)], SAM).people[0]?.heard).toBe(false);
      // A step that sets off a trigger has no result of its own.
      const step = { names, user_id: SAM };
      expect(cards([game([joined('companion')], step)], SAM).people[0]?.heard).toBe(false);
    });
  });

  it('counts a class as a level gained, for the person who chose it too', () => {
    const chosen = {
      event_type: 'class_chosen',
      code: 'session.member.class_chosen',
      visibility: 'player',
      character_id: HILD,
      class_id: 'fighter',
      previous_class_id: 'normal_human',
      level: 1,
      xp_before: 30,
      xp_after: 30,
      hp_rolled: 5,
      hp_gained: 2,
      unequipped_item_ids: [],
    };
    const feed: FeedEntry[] = [game([])];
    const tracker = start(feed);
    feed.push(game([chosen], { names, command_type: 'choose_class', user_id: SAM }));
    expect(trackEntries(tracker, feed, emptyContext(), SAM).queue.levels).toMatchObject([
      { name: 'Hild', becomes: 'a fighter', levelAfter: 1, hpGained: 2, title: null },
    ]);
  });
});
