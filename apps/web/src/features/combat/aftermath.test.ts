import type { GameEntry } from '@bxvtt/shared/protocol';
import { emptyContext } from '@bxvtt/shared/text';
import { describe, expect, it } from 'vitest';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { levelGainDetail } from '@/features/sheet';
import { fightStory, takeOutcome } from './Aftermath';
import { fightEvents, summarizeFight, xpSentence } from './fight';
import { quietRound } from './EncounterPanel';
import type { AnyEvent } from './playback';

describe('taking from the aftermath', () => {
  it('says there was nothing to pick up when nobody took anything', () => {
    const events: AnyEvent[] = [
      {
        event_type: 'item_acquired',
        code: 'exploration.item.acquired',
        character_id: 'character-0001',
        item_ids: [],
        coins_gp_value: 0,
      },
    ];
    expect(takeOutcome(events, emptyContext())).toEqual({
      tone: 'info',
      text: 'There was nothing to pick up.',
    });
    expect(takeOutcome([], emptyContext()).text).toBe('There was nothing to pick up.');
  });

  it('counts coins worth less than 1 gp as something taken', () => {
    const events: AnyEvent[] = [
      {
        event_type: 'item_acquired',
        code: 'exploration.item.acquired',
        character_id: 'character-0001',
        item_ids: [],
        coins_gp_value: 0,
        coins: { pp: 0, gp: 0, ep: 0, sp: 0, cp: 7 },
      },
    ];
    const outcome = takeOutcome(events, emptyContext());
    expect(outcome.tone).toBe('success');
    expect(outcome.text).toMatch(/7 copper pieces|7 cp/);
  });

  it('says who took what', () => {
    const events: AnyEvent[] = [
      {
        event_type: 'item_acquired',
        code: 'exploration.item.acquired',
        character_id: 'character-0001',
        item_ids: [],
        // An event from before osrlib 2.7 states only the gp value.
        coins_gp_value: 2,
      },
    ];
    const outcome = takeOutcome(events, emptyContext());
    expect(outcome.tone).toBe('success');
    expect(outcome.text).toMatch(/2 gp/);
  });
});

describe('who joined and left in a fight', () => {
  const removed = (id: string, name: string, reason: string): AnyEvent => ({
    event_type: 'member_removed',
    code: 'session.party.member_removed',
    character_id: id,
    name,
    given_to: null,
    removed_with: null,
    reason,
  });

  it('tells a deserter from someone else who left, and names who joined', () => {
    const summary = summarizeFight(
      [
        removed('character-0005', 'Hild', 'deserted'),
        removed('character-0006', 'Mirel', 'left'),
        {
          event_type: 'member_added',
          code: 'session.party.member_added',
          character_id: 'character-0007',
          name: 'Garrick',
          class_id: 'fighter',
          level: 1,
          kind: 'retainer',
        },
        { event_type: 'battle_ended', code: 'battle.ended.victory' },
      ],
      emptyContext(),
    );
    expect(summary).toMatchObject({ deserted: ['Hild'], left: ['Mirel'], joined: ['Garrick'] });
  });
});

describe('how a fight ended', () => {
  const ended = (code: string, extra: AnyEvent[] = []): AnyEvent[] => [
    ...extra,
    { event_type: 'battle_ended', code },
  ];

  it('leaves the sentence out when the title already says it', () => {
    const won = summarizeFight(ended('battle.ended.victory'), emptyContext());
    expect(won.title).toBe('The party wins the fight');
    expect(won.sentence).toBe('');
    const fled = summarizeFight(ended('battle.ended.fled'), emptyContext());
    expect(fled.title).toBe('The party escapes');
    expect(fled.sentence).toBe('');
    const quiet = summarizeFight([], emptyContext());
    expect(quiet.title).toBe('The encounter ends');
    expect(quiet.sentence).toBe('');
  });

  it('names who parted ways in the title, and says it once', () => {
    const parted = summarizeFight(
      [
        ...ended('battle.ended.fled'),
        { event_type: 'encounter_ended', code: 'encounter.ended', outcome: 'departed' },
      ],
      emptyContext(),
    );
    expect(parted.title).toMatch(/^The party and .+ part ways$/);
    expect(parted.sentence).toBe('');
  });

  it('says the monsters are driven off when every one ran away or was turned', () => {
    const defeated = (id: string, outcome: string): AnyEvent => ({
      event_type: 'monster_defeated',
      code: 'battle.monster.defeated',
      monster_id: id,
      template_id: 'goblin',
      outcome,
      xp: 5,
    });
    const routed = summarizeFight(
      ended('battle.ended.victory', [defeated('monster-0001', 'routed'), defeated('monster-0002', 'routed')]),
      emptyContext(),
    );
    expect(routed.title).toBe('The goblins are driven off');
    expect(routed.defeated.map((d) => d.text)).toEqual(['2 goblins driven off']);
    const one = summarizeFight(
      ended('battle.ended.victory', [defeated('monster-0001', 'routed')]),
      emptyContext(),
    );
    expect(one.title).toBe('The goblin is driven off');
    // One slain is enough for the party to have beaten them.
    const mixed = summarizeFight(
      ended('battle.ended.victory', [defeated('monster-0001', 'slain'), defeated('monster-0002', 'routed')]),
      emptyContext(),
    );
    expect(mixed.title).toBe('The goblins are beaten');
    expect(mixed.defeated.map((d) => d.text)).toEqual(['a goblin slain', 'a goblin driven off']);
  });

  it("reads well in a player's copy of the events, which carries no experience value", () => {
    const defeated: AnyEvent = {
      event_type: 'monster_defeated',
      code: 'battle.monster.defeated',
      monster_id: 'monster-0001',
      template_id: 'goblin',
      outcome: 'slain',
    };
    const summary = summarizeFight(ended('battle.ended.victory', [defeated]), emptyContext());
    expect(summary.defeated.map((d) => d.text)).toEqual(['a goblin slain']);
    expect(summary.xpTotal).toBe(0);
    expect(xpSentence(summary)).toBeNull();
    expect(xpSentence(summary, { referee: true })).toBeNull();
    // Once the party is awarded, everyone reads the award.
    const awarded = summarizeFight(
      ended('battle.ended.victory', [
        defeated,
        { event_type: 'xp_awarded', code: 'xp.awarded', character_id: 'character-0001', gained: 5 },
      ]),
      emptyContext(),
    );
    expect(xpSentence(awarded)).toMatch(/^Experience awarded: .+ 5 XP\.$/);
  });

  it('never lists an award of nothing, and has no sentence when every award is nothing', () => {
    const award = (id: string, gained: number): AnyEvent => ({
      event_type: 'xp_awarded',
      code: 'xp.awarded',
      character_id: id,
      gained,
    });
    const some = summarizeFight(
      ended('battle.ended.victory', [award('character-0001', 5), award('character-0002', 0)]),
      emptyContext(),
    );
    const sentence = xpSentence(some) ?? '';
    expect(sentence).toMatch(/ 5 XP\.$/);
    expect(sentence).not.toMatch(/\b0 XP/);
    const none = summarizeFight(ended('battle.ended.victory', [award('character-0001', 0)]), emptyContext());
    expect(xpSentence(none)).toBeNull();
  });

  it('says a defeat in the title alone', () => {
    expect(summarizeFight(ended('battle.ended.defeat'), emptyContext())).toMatchObject({
      title: 'Defeat',
      sentence: '',
    });
  });
});

describe('a quiet round in an encounter', () => {
  it('says the party waited and how the monsters bear themselves', () => {
    const game = fixtureSnapshot('encounter', 'player').game;
    const encounter = game?.view.encounter;
    if (!encounter) throw new Error('No encounter.');
    expect(quietRound('wait', { ...encounter, stance: 'indifferent' })).toBe(
      'The party waits a round. The goblins take no interest in the party.',
    );
  });
});

describe('the summary of a fight on the battle grid', () => {
  it('counts its rounds and says it was tactical, so the summary draws no range track and offers no replay', () => {
    const events = [
      { event_type: 'tactical_round', code: 'tactical.round.opened', round: 1 },
      { event_type: 'tactical_round', code: 'tactical.round.opened', round: 2 },
      { event_type: 'encounter_ended', code: 'encounter.ended', outcome: 'victory' },
    ] as AnyEvent[];
    const summary = summarizeFight(events, emptyContext());
    expect(summary.tactical).toBe(true);
    expect(summary.rounds).toBe(2);
    const abstract = summarizeFight(
      [{ event_type: 'battle_round', code: 'battle.round', round: 1 }] as AnyEvent[],
      emptyContext(),
    );
    expect(abstract.tactical).toBe(false);
  });
});

describe("a fight's story", () => {
  const RUTH = 'usr_ruthruthruthruthruthr';
  function entry(
    seq: number,
    events: Array<Record<string, unknown>>,
    extra: Partial<GameEntry> = {},
  ): GameEntry {
    return {
      seq,
      created_at: '2026-12-18T20:00:00Z',
      user_id: RUTH,
      visibility: 'everyone',
      to: [],
      kind: 'game',
      command_type: 'resolve_battle_round',
      revision: seq,
      session_id: 'ses_one',
      events: events as GameEntry['events'],
      messages: events.map(() => ''),
      ...extra,
    };
  }
  for (const chase of [false, true])
    it(`includes losses from both boards ${chase ? 'after a pursuit' : 'in victory'} and excludes the previous session`, () => {
      const ctx = emptyContext();
      const death = (id: string) => ({ event_type: 'death', code: 'combat.death.died', target_id: id });
      ctx.members['character-0001'] = { name: 'Maud' };
      ctx.members['character-0002'] = { name: 'Wren' };
      const feed = [
        entry(1, [death('character-0003')], { session_id: 'older' }),
        entry(2, [{ event_type: 'encounter_started', code: 'encounter.started' }]),
        entry(
          3,
          [
            { event_type: 'battle_round', round: 1 },
            death('character-0001'),
            { event_type: 'battlefield_set', code: 'tactical.field.open' },
          ],
          { mode_change: { from: 'battle', to: 'tactical' } },
        ),
        entry(4, [
          { event_type: 'tactical_round', round: 2 },
          death('character-0002'),
          { event_type: 'battle_ended', code: chase ? 'battle.ended.fled' : 'battle.ended.victory' },
        ]),
        ...(chase ? [entry(5, [{ event_type: 'flight', code: 'encounter.flight.pursued' }])] : []),
        entry(6, [
          { event_type: 'encounter_ended', code: 'encounter.ended', outcome: chase ? 'escaped' : 'victory' },
        ]),
      ];
      const fight = fightEvents(feed, 6, ctx);
      expect(summarizeFight(fight.events, fight.ctx)).toMatchObject({
        fallen: ['Maud', 'Wren'],
        rounds: 2,
        outcome: chase ? 'escaped' : 'victory',
      });
    });

  const journal = (text: string) => ({
    event_type: 'journal_entry_added',
    code: 'session.journal.entry_added',
    visibility: 'player',
    rounds: 60,
    text,
    speaker: null,
  });

  it('leaves out the journal entry from the first meeting, and keeps the one that the victory wrote', () => {
    const feed = [
      entry(
        1,
        [
          journal('The heap of rags breathes and takes no notice.'),
          { event_type: 'encounter_started', code: 'encounter.started', visibility: 'player' },
        ],
        { command_type: 'move_party' },
      ),
      entry(2, [
        { event_type: 'encounter_ended', code: 'encounter.ended', visibility: 'player', outcome: 'victory' },
        journal('The rags lie still.'),
      ]),
    ];
    const story = fightStory(feed, 2, emptyContext(), RUTH);
    expect(story.journals.map((j) => j.text)).toEqual(['The rags lie still.']);
  });

  it("lists the fight's journal entries and levels, and none from before it began", () => {
    const feed = [
      entry(1, [journal('Before the fight.')], { command_type: 'move_party' }),
      entry(2, [{ event_type: 'encounter_started', code: 'encounter.started', visibility: 'player' }]),
      entry(3, [
        journal('The lantern-eel slides back under the ice.'),
        {
          event_type: 'leveled_up',
          code: 'session.level.gained',
          visibility: 'player',
          character_id: 'character-0001',
          level_before: 1,
          level_after: 2,
          hp_gained: 1,
          hp_roll: 1,
          con_applied: false,
          title: null,
        },
      ]),
      entry(4, [journal('The referee notes the time.')], { command_type: 'add_journal_entry' }),
    ];
    const story = fightStory(feed, 4, emptyContext(), RUTH);
    expect(story.journals.map((j) => j.text)).toEqual(['The lantern-eel slides back under the ice.']);
    expect(story.levels).toHaveLength(1);
    expect(levelGainDetail(story.levels[0] ?? fail())).toBe('Gains 1 hit point.');
  });
});

function fail(): never {
  throw new Error('Expected a level gained.');
}
