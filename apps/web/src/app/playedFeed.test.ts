import type { FeedEntry, GameEntry, SystemEntry } from '@bxvtt/shared/protocol';
import { emptyContext } from '@bxvtt/shared/text';
import { describe, expect, it } from 'vitest';
import { castEverySpell } from '@/features/combat/casting';
import { encounterHadBattle, fightEvents, summarizeFight } from '@/features/combat/fight';
import { playedFeed } from './playedFeed';

const base = {
  created_at: '2026-12-23T12:00:00.000Z',
  user_id: 'usr_a',
  visibility: 'everyone' as const,
  to: [],
};

function played(seq: number, ...events: Record<string, unknown>[]): GameEntry {
  return {
    ...base,
    seq,
    kind: 'game',
    command_type: 'move_party',
    revision: seq,
    session_id: 'ses_a',
    events,
    messages: [],
    actor_id: null,
    xp_gained: {},
  } as unknown as GameEntry;
}

function notice(seq: number, code: SystemEntry['code'], params: SystemEntry['params']): SystemEntry {
  return { ...base, seq, kind: 'system', code, params } as SystemEntry;
}

const saved = (seq: number, id: string, after?: number) =>
  notice(seq, 'save_created', { save_id: id, ...(after === undefined ? {} : { after_seq: after }) });
const restored = (seq: number, id: string) => notice(seq, 'save_restored', { save_id: id });
const seqs = (feed: readonly FeedEntry[]) =>
  playedFeed(feed).flatMap((entry) => (entry.kind === 'game' ? [entry.seq] : []));

describe('the entries of the game on screen', () => {
  it('are the feed itself when nobody restored a save', () => {
    const feed = [played(1), saved(2, 'a'), played(3)];
    expect(playedFeed(feed)).toBe(feed);
  });

  it('leave out what came between a save and its restore', () => {
    expect(seqs([played(1), saved(2, 'a'), played(3), played(4), restored(5, 'a'), played(6)])).toEqual([
      1, 6,
    ]);
  });

  it('leave out the entry that opened a battle when the save is from before it', () => {
    expect(seqs([played(1), played(2), saved(3, 'a', 1), played(4), restored(5, 'a'), played(6)])).toEqual([
      1, 6,
    ]);
  });

  it('bring back the play that a restore left when its own save is restored', () => {
    const feed = [
      played(1),
      saved(2, 'early'),
      played(3),
      saved(4, 'before the restore'),
      restored(5, 'early'),
      played(6),
      restored(7, 'before the restore'),
      played(8),
    ];
    expect(seqs(feed)).toEqual([1, 3, 8]);
  });

  it('start after the restore when the save is older than the loaded entries', () => {
    expect(seqs([played(11), restored(12, 'old'), played(13)])).toEqual([13]);
  });

  it('start after the newest game began', () => {
    expect(seqs([played(1), notice(2, 'game_started', {}), played(3)])).toEqual([3]);
  });
});

describe('what counts the entries of a fight', () => {
  const dies = (id: string) => ({ event_type: 'death', code: 'combat.death', target_id: id });
  const feed = [
    played(1, { event_type: 'spells_memorized', caster_id: 'character-0002' }),
    played(2, { event_type: 'encounter_started' }, { event_type: 'battle_started' }, dies('character-0001')),
    saved(3, 'mid-fight'),
    played(4, { event_type: 'battle_round', round: 1 }, dies('character-0002')),
    played(5, { event_type: 'spell_cast', caster_id: 'character-0002' }),
    restored(6, 'mid-fight'),
  ];

  it('names under Fallen only who fell in the game that went on', () => {
    const won = played(
      7,
      { event_type: 'battle_round', round: 1 },
      { event_type: 'battle_ended', code: 'battle.ended.victory' },
    );
    const { events, ctx } = fightEvents([...feed, won], 7, emptyContext());
    const summary = summarizeFight(events, ctx);
    expect(summary.outcome).toBe('victory');
    expect(summary.fallen).toHaveLength(1);
  });

  it('forgets a battle and a spell that the restore undid', () => {
    expect(castEverySpell(feed.slice(0, 5), 'character-0002')).toBe(true);
    expect(castEverySpell(feed, 'character-0002')).toBe(false);
    const quiet = [
      played(1, { event_type: 'encounter_started' }),
      saved(2, 'met'),
      played(3, { event_type: 'battle_round', round: 1 }),
      restored(4, 'met'),
    ];
    expect(encounterHadBattle(quiet.slice(0, 3))).toBe(true);
    expect(encounterHadBattle(quiet)).toBe(false);
  });
});
