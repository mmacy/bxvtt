import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FeedEntry, GameEntry, GameState } from '@bxvtt/shared/protocol';
import { findRepoRoot } from '../src/config';
import type { TestServer, TestUser } from './helpers';
import { connect, createFromRoll, createTable, createUser, startServer } from './helpers';

/** Flarg, the fighter, and Tinks, the thief. */
const FLARG = 'character-0001';
const TINKS = 'character-0002';

/**
 * The game seeds the test plays. On each, four wolves come upon the party unaware. On seed 1 they don't surprise
 * the party, so no battle opens. On seed 53 a battle opens and neither side has a free round. On the others the
 * wolves surprise the party and attack in the same command.
 */
const SEEDS = [1, 2, 19, 42, 52, 53, 109, 110];

/** The seeds on which a wolf bites a wounded Flarg for more than he has left: from 4 for 6, and from 2 for 5. */
const PAST_ZERO = [2, 109];

/** The seeds on which one bite takes Tinks from his hit points before the command to 0. */
const ONE_BLOW = [19, 110];

function isGame(entry: FeedEntry): entry is GameEntry {
  return entry.kind === 'game';
}

/** Each member's hit points in a game state, by member ID. */
function partyHitPoints(state: GameState): Record<string, number> {
  return Object.fromEntries(state.view.party.map((member) => [member.id, member.current_hp]));
}

/** A member's hit points before and after one report, and the damage dealt to the member since the last one. */
interface Step {
  before: number;
  after: number;
  blows: number[];
}

/**
 * Plays an entry's events forward from the hit points it recorded: each `hit_points_reported` event sets its
 * member's hit points. Returns the hit points at the end and each member's steps.
 */
function playForward(entry: GameEntry): { hp: Record<string, number>; steps: Map<string, Step[]> } {
  const hp: Record<string, number> = { ...entry.hit_points_before };
  const steps = new Map<string, Step[]>();
  const blows = new Map<string, number[]>();
  for (const event of entry.events) {
    if (event.event_type === 'damage_dealt' && event.target_id in hp)
      blows.set(event.target_id, [...(blows.get(event.target_id) ?? []), event.amount]);
    if (event.event_type !== 'hit_points_reported') continue;
    const before = hp[event.target_id];
    // A player receives a report only about a party member.
    if (before === undefined) throw new Error(`A player received a report about ${event.target_id}.`);
    const step = { before, after: event.current_hp, blows: blows.get(event.target_id) ?? [] };
    steps.set(event.target_id, [...(steps.get(event.target_id) ?? []), step]);
    blows.delete(event.target_id);
    hp[event.target_id] = event.current_hp;
  }
  return { hp, steps };
}

/**
 * A battle on a grid that opens with the monsters' free round (mmacy/bxvtt#224). The feed entry records each
 * member's hit points from the player view before the command. A player who starts there and sets a member's hit
 * points from each of the player's `hit_points_reported` events in order ends at the player view after the command.
 */
describe("the party's hit points through a battle's opening", () => {
  let server: TestServer;
  let referee: TestUser;
  let alice: TestUser;
  let tableId: string;
  let invite: string;

  beforeAll(async () => {
    const bell = await readFile(`${findRepoRoot()}/adventures/the-drowned-bell.json`, 'utf8');
    server = await startServer({}, { 'the-drowned-bell.json': bell });
    referee = await createUser(server, 'Rhea');
    alice = await createUser(server, 'Alice');
    const table = await createTable(referee, [alice], 'Wolf night');
    tableId = table.id;
    invite = table.invite_code;
    await referee.client.updateTable(tableId, {
      settings: { auto_resolve: false, ruleset: { combat_mode: 'tactical' } },
    });
    const roster = [
      ['Flarg', 'fighter', ['leather', 'sword', 'torch', 'tinder_box'], ['leather', 'sword'], 21],
      ['Tinks', 'thief', ['leather', 'dagger'], ['leather', 'dagger'], 22],
      ['Wren', 'magic_user', ['dagger'], ['dagger'], 23],
    ] as const;
    for (const [name, classId, buy, equip, seed] of roster) {
      const character = await createFromRoll(
        alice,
        {
          name,
          class_id: classId,
          alignment: 'lawful',
          ...(classId === 'magic_user' ? { starting_spell_ids: ['sleep'] } : {}),
          purchases: buy.map((item_id) => ({ item_id })),
          equip_item_ids: [...equip],
        },
        seed,
        tableId,
      );
      await alice.client.addToRoster(tableId, character.id);
    }
  });

  afterAll(async () => {
    await server.close();
  });

  const send = async (command: Record<string, unknown>) => {
    const result = await referee.client.sendCommand(tableId, command as never);
    expect(result.rejections, JSON.stringify(command)).toEqual([]);
    return result;
  };

  const latest = async (user: TestUser): Promise<GameEntry> => {
    const entry = (await user.client.getFeed(tableId)).entries.filter(isGame).at(-1);
    if (!entry) throw new Error('The feed has no game entry.');
    return entry;
  };

  /** Starts a game on a seed and brings in four wolves, unaware of the party, at 60 feet. */
  const wolves = async (seed: number) => {
    await referee.client.startGame(tableId, { adventure_id: 'sample:the-drowned-bell', seed });
    await send({ command_type: 'enter_dungeon', dungeon_id: 'priory' });
    await send({ command_type: 'light_source', character_id: FLARG, item_id: 'torch', until_lit: true });
    await send({
      command_type: 'place_party',
      location: {
        kind: 'dungeon',
        dungeon_id: 'priory',
        level_number: 1,
        position: [8, 12],
        facing: 'north',
      },
    });
    const before = await alice.client.getGame(tableId);
    await send({
      command_type: 'spawn_monsters',
      template_id: 'normal_wolf',
      count_fixed: 4,
      distance_feet: 60,
      party_aware: false,
    });
    const after = await alice.client.getGame(tableId);
    return { before, after, entry: await latest(alice) };
  };

  it('plays forward from the recorded hit points to the player view after the command', async () => {
    const steps = new Map<number, Map<string, Step[]>>();
    let lateChecked = false;
    for (const seed of SEEDS) {
      const { before, after, entry } = await wolves(seed);
      const opened = entry.events.some((event) => event.event_type === 'battle_started');
      expect(opened, `seed ${seed}`).toBe(seed !== 1);
      if (!opened) {
        expect(entry.hit_points_before, `seed ${seed}`).toBeUndefined();
        await referee.client.endGame(tableId);
        continue;
      }
      expect(entry.hit_points_before, `seed ${seed}`).toEqual(partyHitPoints(before));
      // The referee's copy carries the same hit points.
      const refereeEntry = await latest(referee);
      expect(refereeEntry.seq).toBe(entry.seq);
      expect(refereeEntry.hit_points_before, `seed ${seed}`).toEqual(entry.hit_points_before);

      const played = playForward(entry);
      expect(played.hp, `seed ${seed}`).toEqual(partyHitPoints(after));
      steps.set(seed, played.steps);

      if (!lateChecked && played.steps.size > 0) {
        // A player who joins after the command, as a new browser tab does, gets the same entry.
        lateChecked = true;
        const late = await createUser(server, 'Lena');
        await late.client.joinTable(invite);
        const tab = await connect(server, late, tableId);
        try {
          const snapshot = tab.messages.find((message) => message.type === 'snapshot');
          const feed = snapshot?.type === 'snapshot' ? snapshot.feed.entries : [];
          expect(feed.filter(isGame).at(-1)).toEqual(entry);
        } finally {
          tab.close();
        }
      }
      await referee.client.endGame(tableId);
    }
    expect(lateChecked).toBe(true);
    expect(steps.get(53)?.size).toBe(0);
    for (const seed of PAST_ZERO) {
      // Flarg is hit, then hit again for more than he has left, and stops at 0. His death reports 0 once more.
      const hits = (steps.get(seed)?.get(FLARG) ?? []).filter((step) => step.blows.length > 0);
      expect(hits.length, `seed ${seed}`).toBe(2);
      const last = hits.at(-1);
      expect(last?.after, `seed ${seed}`).toBe(0);
      expect(last?.blows.length, `seed ${seed}`).toBe(1);
      expect(last?.blows[0] ?? 0, `seed ${seed}`).toBeGreaterThan(last?.before ?? 0);
      expect(last?.before ?? 0, `seed ${seed}`).toBeGreaterThan(0);
    }
    for (const seed of ONE_BLOW) {
      // One bite takes Tinks from his hit points before the command to 0.
      const tinks = (steps.get(seed)?.get(TINKS) ?? []).filter((step) => step.blows.length > 0);
      expect(tinks.length, `seed ${seed}`).toBe(1);
      expect(tinks[0]?.before ?? 0, `seed ${seed}`).toBeGreaterThan(0);
      expect(tinks[0], `seed ${seed}`).toMatchObject({ after: 0, blows: [expect.any(Number)] });
    }
  }, 300_000);
});
