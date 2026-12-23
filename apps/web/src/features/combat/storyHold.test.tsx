import type { FeedEntry, GameEntry } from '@bxvtt/shared/protocol';
import { act, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { storyFeed, useStoryHold, type StoryHold } from '@/app';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import type { TableStore } from '@/app/table/store';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { FeedPanel, StoryProvider, useStory } from '../feed';
import { BattleBoard } from './BattleBoard';
import { resetCombatMemory } from './memory';
import { buildBeats, wholeBeats, type AnyEvent } from './playback';
import { resetCombatUi } from './state';
import { eventPlaces, storyCuts } from './usePlayback';

const isRound = (entry: GameEntry) => entry.command_type === 'resolve_battle_round';

function hit(target: string, amount: number) {
  return [
    {
      event_type: 'attack_rolled',
      code: 'combat.attack.hit',
      visibility: 'player',
      attacker_id: 'monster-0001',
      defender_id: target,
      roll: 15,
      total: 15,
      required: 12,
      attack_name: 'weapon',
      modifier: 0,
      defender_ac: 4,
    },
    {
      event_type: 'damage_dealt',
      code: 'combat.damage.dealt',
      visibility: 'player',
      target_id: target,
      attacker_id: 'monster-0001',
      amount,
      rolls: [amount],
      keys: [],
      non_regenerable: false,
    },
  ];
}

const ROUND = [
  { event_type: 'battle_round', code: 'battle.round.started', visibility: 'player', round: 2 },
  ...hit('character-0001', 1),
  ...hit('character-0002', 2),
];

function round(snapshot: Snapshot, offset: number, events: readonly object[] = ROUND): GameEntry {
  return {
    seq: (snapshot.feed.entries.at(-1)?.seq ?? 0) + offset,
    created_at: '2026-11-22T05:20:00Z',
    user_id: null,
    visibility: 'everyone',
    to: [],
    kind: 'game',
    command_type: 'resolve_battle_round',
    revision: (snapshot.game?.revision ?? 0) + offset,
    session_id: snapshot.game?.session_id ?? '',
    messages: [],
    events: events as never,
  } as unknown as GameEntry;
}

function settle(store: TableStore, revision: number): void {
  act(() => {
    const { game, declarations } = store.getState();
    if (game) store.getState().receive({ type: 'game', game: { ...game, revision } });
    if (declarations)
      store.getState().receive({ type: 'declarations', declarations: { ...declarations, revision } });
  });
}

/** What a reader has of the story, as attributes that a test reads. */
function Reader() {
  const { unread, readSeq } = useStory();
  return <output data-testid="reader" data-unread={unread.entries} data-read={readSeq} />;
}
const read = (what: 'unread' | 'read') => Number(screen.getByTestId('reader').dataset[what]);

function mount(
  preferences: { motion: 'full' | 'reduce'; startPaused?: boolean },
  visible = true,
  snapshot = fixtureSnapshot('battle', 'player'),
) {
  const screenOf = renderWithTable(
    <StoryProvider visible={visible}>
      <Reader />
      <FeedPanel />
      <BattleBoard />
    </StoryProvider>,
    { snapshot, api: createFakeApi(), preferences },
  );
  const story = screen.getByRole('region', { name: 'Story' });
  /** The harm that the story tells of the round, by its amounts. */
  const told = () => [...(story.textContent ?? '').matchAll(/for (1|2) damage/g)].map((m) => m[1]);
  const arrive = (entry: FeedEntry) => act(() => screenOf.store.getState().receive({ type: 'feed', entry }));
  return { ...screenOf, snapshot, story, told, arrive };
}

beforeEach(() => {
  resetCombatUi();
  resetCombatMemory();
  useStoryHold.setState({ hold: null, spoken: new Set() });
  sessionStorage.clear();
  localStorage.clear();
});

describe('the story while a round plays', () => {
  it('tells nothing before the board, then a line with its beat, and takes none back', async () => {
    const { store, snapshot, story, told, arrive, user } = mount({ motion: 'full', startPaused: true });
    const entry = round(snapshot, 1);
    const before = story.textContent;
    arrive(entry);
    // The entry is here, and the board waits for the game and the declarations.
    expect(story.textContent).toBe(before);
    settle(store, entry.revision);
    const step = await screen.findByRole('button', { name: 'Step forward' });
    expect(told()).toEqual([]);
    await user.click(step);
    expect(told()).toEqual(['1']);
    await user.click(screen.getByRole('button', { name: 'Step back' }));
    expect(told()).toEqual(['1']);
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    expect(told()).toEqual(['1', '2']);
  });

  it('keeps the whole round marked as new after an input in the middle of it', async () => {
    const { store, snapshot, arrive, user } = mount({ motion: 'full', startPaused: true });
    const entry = round(snapshot, 1);
    arrive(entry);
    settle(store, entry.revision);
    await user.click(await screen.findByRole('button', { name: 'Step forward' }));
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    expect(read('read')).toBeLessThan(entry.seq);
    await user.keyboard('x');
    expect(read('read')).toBe(entry.seq);
  });

  it('counts the round on a hidden story only once the board has played it', async () => {
    const { store, snapshot, arrive, user } = mount({ motion: 'full', startPaused: true }, false);
    const entry = round(snapshot, 1);
    arrive(entry);
    settle(store, entry.revision);
    const skip = await screen.findByRole('button', { name: 'Skip' });
    expect(read('unread')).toBe(0);
    await user.click(skip);
    expect(read('unread')).toBe(1);
  });

  it('tells the round at once when nothing plays by itself', async () => {
    const { store, snapshot, told, arrive } = mount({ motion: 'reduce' });
    const entry = round(snapshot, 1);
    arrive(entry);
    settle(store, entry.revision);
    await waitFor(() => expect(told()).toEqual(['1', '2']));
  });

  it('tells everything when the board goes', async () => {
    const { store, snapshot, arrive, unmount } = mount({ motion: 'full', startPaused: true });
    const entry = round(snapshot, 1);
    arrive(entry);
    settle(store, entry.revision);
    await screen.findByRole('button', { name: 'Skip' });
    expect(useStoryHold.getState().hold).not.toBeNull();
    unmount();
    expect(useStoryHold.getState().hold).toBeNull();
  });
});

describe("the monsters' free round that opens a battle", () => {
  /** The battle of the fixture, opened by the newest entry, in which a goblin has already hit twice. */
  function opened(): Snapshot {
    const snapshot = fixtureSnapshot('battle', 'player');
    const { game } = snapshot;
    if (!game) throw new Error('The fixture has no game.');
    const opening = {
      ...round(snapshot, 1, [
        {
          event_type: 'battle_started',
          code: 'battle.started',
          visibility: 'player',
          advance_feet: {},
          group_distance_feet: {},
          group_member_ids: {},
        },
        ...ROUND.slice(1),
      ]),
      command_type: 'move_party',
      revision: game.revision,
      hit_points_before: { 'character-0001': { current_hp: 7, max_hp: 7 } },
    } as GameEntry;
    snapshot.feed.entries = [...snapshot.feed.entries.filter((entry) => entry.kind !== 'game'), opening];
    return snapshot;
  }
  const hp = () => screen.getAllByRole('meter', { name: "Brenna's hit points" })[0];

  it('plays on the board that opens after it, from the hit points before it', async () => {
    const { told, user } = mount({ motion: 'full', startPaused: true }, true, opened());
    const step = await screen.findByRole('button', { name: 'Step forward' });
    expect(told()).toEqual(['1']);
    expect(hp()).toHaveAttribute('aria-valuenow', '6');
    // The next round has nothing to show while this one plays.
    expect(screen.queryByText(/declared$/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Actions for / })).not.toBeInTheDocument();
    await user.click(step);
    expect(told()).toEqual(['1', '2']);
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    expect(screen.getByRole('contentinfo')).toHaveTextContent(/declared/);
  });

  it('plays once in a browser tab, so a reload shows the battle as it stands', async () => {
    const snapshot = opened();
    mount({ motion: 'full', startPaused: true }, true, snapshot).unmount();
    resetCombatMemory();
    const { told } = mount({ motion: 'full', startPaused: true }, true, snapshot);
    expect(told()).toEqual(['1', '2']);
    expect(screen.queryByRole('button', { name: 'Step forward' })).not.toBeInTheDocument();
  });

  it('tells everything at once with reduced motion', async () => {
    const { told } = mount({ motion: 'reduce' }, true, opened());
    await waitFor(() => expect(told()).toEqual(['1', '2']));
  });
});

describe('storyFeed', () => {
  const snapshot = fixtureSnapshot('battle', 'player');
  const first = round(snapshot, 1);
  const other = { ...round(snapshot, 2, []), command_type: 'equip_item' } as GameEntry;
  const second = round(snapshot, 3);
  const chat = { ...first, kind: 'chat', seq: second.seq + 1, text: 'Hold on.' } as unknown as FeedEntry;
  const feed = [first, other, second, chat];
  const hold = (over: Partial<StoryHold>): StoryHold => ({
    plays: isRound,
    done: first.seq - 1,
    partial: null,
    ...over,
  });

  it('keeps the order of the game, and shows what people write', () => {
    const shown = storyFeed(feed, hold({}));
    expect(shown.entries).toEqual([chat]);
    expect(shown.settled).toBe(first.seq - 1);
  });

  it('has the first events of the entry that plays', () => {
    const shown = storyFeed(feed, hold({ partial: { seq: first.seq, events: 3 } }));
    expect(shown.entries.map((entry) => entry.seq)).toEqual([first.seq, chat.seq]);
    expect((shown.entries[0] as GameEntry).events).toHaveLength(3);
    expect(shown.partial).toBe(first.seq);
  });

  it('has everything up to the next round once the first has played', () => {
    const shown = storyFeed(feed, hold({ done: first.seq }));
    expect(shown.entries).toEqual([first, other, chat]);
    expect(storyFeed(feed, hold({ done: second.seq })).entries).toBe(feed);
  });
});

describe('where the story stops at each beat', () => {
  const events = ROUND as unknown as AnyEvent[];
  const ctx = {
    members: { 'character-0001': { name: 'Wren' }, 'character-0002': { name: 'Osric' } },
    monsters: {},
    groups: {},
  } as never;

  it('stops before the first event of the next beat, and has everything at the last', () => {
    const beats = buildBeats(events, ctx, { includeReferee: false, lookup: () => null });
    expect(storyCuts(beats, events, [0, 1, 2, 3, 4], 5)).toEqual([1, 3, 5]);
  });

  it("counts the events that the reader's copy leaves out", () => {
    const report = { ...events[2], event_type: 'hit_points_reported', target_id: 'monster-0001' } as AnyEvent;
    const all = [events[0], report, events[1], events[2]] as never;
    expect(
      eventPlaces(
        all,
        3,
        (id) => id.startsWith('character-'),
        () => false,
      ),
    ).toEqual([0, 2, 3]);
  });

  it('never splits a blow from the harm it did', () => {
    expect(wholeBeats(events, 2)).toBe(1);
    expect(wholeBeats(events, 3)).toBe(3);
    expect(wholeBeats(events, 5)).toBe(5);
  });
});
