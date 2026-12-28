import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { BxvttClient, BxvttProblemError } from '@bxvtt/shared/client';
import type {
  Command,
  PersonActivity,
  Problem,
  SystemEntry,
  TownPlaceActivity,
  WalkStep,
} from '@bxvtt/shared/protocol';
import {
  describeRecordedRejections,
  emptyContext,
  extendContextWithEntryNames,
  type TextContext,
} from '@bxvtt/shared/text';
import { ACTIVITY_MS } from '../src/activities';
import type { Clock } from '../src/util';
import type { TestConnection, TestServer, TestUser } from './helpers';
import {
  BXAPI_URL,
  connect,
  createCharacter,
  createTable,
  createUser,
  received,
  startServer,
  waitFor,
  commandFor,
  hearing,
} from './helpers';
import { markedAdventure } from './no-referee-adventure';

const ADVENTURE_ID = 'sample:mill';
const SEED = 715_202_612_239;
const TEMPLE: TownPlaceActivity = { kind: 'town_place', place: 'temple', service: null };
const EAST: Command = { command_type: 'move_party', direction: 'east' };
const WEST: Command = { command_type: 'move_party', direction: 'west' };
const NORTH: Command = { command_type: 'move_party', direction: 'north' };
/** More abreast than the party has members, which the game refuses everywhere. */
const TOO_WIDE: Command = { command_type: 'set_party_columns', columns: 9 };

/** A clock that only the test moves. */
class HandClock implements Clock {
  private time = Date.now();
  private readonly works = new Set<() => void>();

  now = (): number => this.time;

  every = (_ms: number, work: () => void): (() => void) => {
    this.works.add(work);
    return () => this.works.delete(work);
  };

  // The repeated work does here what a timer does at its own moment.
  after = (): (() => void) => () => undefined;

  /** Moves the time, and runs the repeated work once. */
  move(ms: number): void {
    this.time += ms;
    for (const work of this.works) work();
  }
}

const clock = new HandClock();

/** A game with Alice's fighter and Bob's, and a tab for each of them. */
interface Game {
  id: string;
  alices: TestConnection;
  bobs: TestConnection;
}

/** The problem that a request ends with. */
async function problemOf(request: Promise<unknown>): Promise<Problem> {
  try {
    await request;
  } catch (error) {
    if (error instanceof BxvttProblemError) return error.problem;
    throw error;
  }
  throw new Error('The request succeeded.');
}

/** What a tab says the others are doing. */
function shown({ messages }: TestConnection): PersonActivity[] {
  const last = messages.findLast((message) => message.type === 'activities' || message.type === 'snapshot');
  return last !== undefined && 'activities' in last ? (last.activities ?? []) : [];
}

/** The refused actions that a tab received in its feed. */
function refusals({ messages }: TestConnection): SystemEntry[] {
  return messages.flatMap((message) =>
    message.type === 'feed' && message.entry.kind === 'system' && message.entry.code === 'action_refused'
      ? [message.entry]
      : [],
  );
}

/** A text context that knows only the names in an entry. */
function namesOnly(entry: SystemEntry | undefined): TextContext {
  return extendContextWithEntryNames(emptyContext(), entry?.names);
}

/** A new walk on the mill's floor. */
function walkTo(to: WalkStep['to'], level_number = 1): WalkStep {
  return { id: randomUUID(), dungeon_id: 'mill', level_number, to };
}

describe('what the people in a game with no referee see of each other', () => {
  let server: TestServer;
  let alice: TestUser;
  let bob: TestUser;
  const open: TestConnection[] = [];

  beforeAll(async () => {
    const goblin = (await (await fetch(`${BXAPI_URL}/v1/rules/monsters/goblin`)).json()) as Record<
      string,
      unknown
    >;
    server = await startServer({ clock }, { 'mill.json': markedAdventure(goblin) });
  });
  afterAll(() => server.close());
  afterEach(() => {
    for (const connection of open.splice(0)) connection.close();
  });

  /** Starts a game in town. New people play each one, so that no limit carries over. */
  const inTown = async (): Promise<Game> => {
    alice = await createUser(server, 'Alice');
    bob = await createUser(server, 'Bob');
    const table = await alice.client.createTable({ kind: 'no_referee', adventure_id: ADVENTURE_ID });
    await bob.client.joinTable(table.invite_code);
    for (const [user, name, seed] of [
      [alice, 'Wren', 21],
      [bob, 'Odo', 24],
    ] as const) {
      const character = await createCharacter(user, name, 'fighter', seed, table.id);
      await user.client.addToRoster(table.id, character.id);
    }
    await alice.client.startGame(table.id, { adventure_id: ADVENTURE_ID, seed: SEED });
    const alices = await connect(server, alice, table.id);
    const bobs = await connect(server, bob, table.id);
    open.push(alices, bobs);
    return { id: table.id, alices, bobs };
  };

  /** Starts a game and takes the party two squares into the mill. */
  const inTheMill = async (): Promise<Game> => {
    const game = await inTown();
    await alice.client.sendCommand(game.id, { command_type: 'enter_dungeon', dungeon_id: 'mill' });
    await alice.client.sendCommand(game.id, EAST);
    await alice.client.sendCommand(game.id, EAST);
    return game;
  };

  /** Sends a frame that the server can't read from each tab, whose answer follows everything sent before it. */
  const settled = async (...tabs: TestConnection[]): Promise<void> => {
    for (const tab of tabs) {
      const errors = () => tab.messages.filter((message) => message.type === 'error').length;
      const before = errors();
      tab.connection.sendActivity({} as TownPlaceActivity);
      await waitFor(() => errors() > before);
    }
  };

  describe('a place in town', () => {
    it('reaches the others and not the sender, and people who come later', async () => {
      const { id, alices, bobs } = await inTown();
      bobs.connection.sendActivity(TEMPLE);
      await waitFor(() => shown(alices).length > 0);
      expect(shown(alices)).toEqual([{ user_id: bob.id, activity: TEMPLE }]);
      expect(bobs.messages.some((message) => message.type === 'activities')).toBe(false);

      const later = await connect(server, alice, id);
      const bobsNext = await connect(server, bob, id);
      open.push(later, bobsNext);
      expect(shown(later)).toEqual([{ user_id: bob.id, activity: TEMPLE }]);
      expect((await received(bobsNext, 'snapshot')).activities).toEqual([]);

      bobs.connection.sendActivity(null);
      await waitFor(() => shown(alices).length === 0);
    });

    it('stays while the browser renews it, and then ends by itself', async () => {
      const { alices, bobs } = await inTown();
      bobs.connection.sendActivity(TEMPLE);
      await waitFor(() => shown(alices).length > 0);
      clock.move(ACTIVITY_MS - 1);
      const sent = alices.messages.filter((message) => message.type === 'activities').length;
      bobs.connection.sendActivity(TEMPLE);
      bobs.connection.sendActivity(TEMPLE);
      await settled(bobs);
      clock.move(ACTIVITY_MS - 1);
      await settled(alices);
      expect(shown(alices)).toHaveLength(1);
      // A renewal says nothing new, so nobody hears it.
      expect(alices.messages.filter((message) => message.type === 'activities')).toHaveLength(sent);
      clock.move(1);
      await waitFor(() => shown(alices).length === 0);
    });

    it('ends when the tab closes, when the person steps away, and when the party leaves town', async () => {
      const { id, alices, bobs } = await inTown();
      const second = await connect(server, bob, id);
      second.connection.sendActivity(TEMPLE);
      await waitFor(() => shown(alices).length === 1);
      // Bob's other tab is still open.
      second.close();
      await waitFor(() => shown(alices).length === 0);

      bobs.connection.sendActivity(TEMPLE);
      await waitFor(() => shown(alices).length === 1);
      await bob.client.setAway(id, true);
      clock.move(1);
      await waitFor(() => shown(alices).length === 0);
      await bob.client.setAway(id, false);

      bobs.connection.sendActivity(TEMPLE);
      await waitFor(() => shown(alices).length === 1);
      await alice.client.sendCommand(id, { command_type: 'enter_dungeon', dungeon_id: 'mill' });
      await waitFor(() => shown(alices).length === 0);
      bobs.connection.sendActivity(TEMPLE);
      await settled(bobs, alices);
      expect(shown(alices)).toEqual([]);
    });

    it('has no text, names only a line that the town has, and has a limit', async () => {
      const { alices, bobs } = await inTown();
      const send = (activity: unknown) => bobs.connection.sendActivity(activity as TownPlaceActivity);
      const errors = () => bobs.messages.flatMap((each) => (each.type === 'error' ? [each.code] : []));
      send({ ...TEMPLE, text: 'Hello there' });
      send({ ...TEMPLE, place: 'Hello there' });
      send({ kind: 'walk', dungeon_id: 'mill', level_number: 1, to: { kind: 'way_out' } });
      for (const service of [-1, 0.5, 1e9]) send({ ...TEMPLE, service });
      await waitFor(() => errors().length === 6);
      expect(errors()).toEqual(Array(6).fill('validation_error'));
      // The town has two places, so this is the first position that names none.
      send({ ...TEMPLE, service: 2 });
      for (let i = 0; i < 24; i += 1) send(i % 2 === 0 ? TEMPLE : null);
      await waitFor(() => errors().includes('rate_limited'));
      expect(JSON.stringify(alices.messages)).not.toContain('Hello there');
      expect(JSON.stringify(alices.messages)).not.toContain('"service":2');
    });
  });

  describe('a walk', () => {
    it('shows the others where it goes, and ends when the walker says so', async () => {
      const { id, alices, bobs } = await inTheMill();
      const walk = walkTo({ kind: 'room', area_id: 'yard' });
      expect((await alice.client.sendCommand(id, WEST, undefined, walk)).accepted).toBe(true);
      await waitFor(() => shown(bobs).length > 0);
      const { id: walk_id, ...place } = walk;
      expect(shown(bobs)).toEqual([{ user_id: alice.id, activity: { kind: 'walk', walk_id, ...place } }]);
      expect(shown(alices)).toEqual([]);

      alices.connection.endWalk(walk_id);
      await waitFor(() => shown(bobs).length === 0);
      const late = await problemOf(alice.client.sendCommand(id, WEST, undefined, walk));
      expect(late).toMatchObject({ code: 'walk_stopped' });
      expect(late).not.toHaveProperty('stopped_by');
    });

    it.each(['in the same game', 'in a restored game'])(
      'is safe from a late end of the one before it, %s',
      async (where) => {
        const { id, alices, bobs } = await inTheMill();
        const save = await alice.client.createSave(id, 'In the mill');
        const first = walkTo({ kind: 'way_out' });
        await alice.client.sendCommand(id, WEST, undefined, first);
        await waitFor(() => shown(bobs).length > 0);
        if (where === 'in a restored game') {
          const { question } = await alice.client.askToRestore(id, save.id);
          if (question === null) throw new Error('The save was restored without a question.');
          await bob.client.answerRestore(id, question.id, 'agree');
        }
        // The same place again, so only the ID tells the two walks apart.
        const next = walkTo({ kind: 'way_out' });
        await alice.client.sendCommand(id, WEST, undefined, next);
        const theirs = { user_id: alice.id, activity: { kind: 'walk', walk_id: next.id } };
        await waitFor(() =>
          shown(bobs).some(({ activity }) => 'walk_id' in activity && activity.walk_id === next.id),
        );

        bobs.connection.stopWalk(alice.id, first.id);
        alices.connection.endWalk(first.id);
        alices.connection.sendActivity(null);
        await settled(alices, bobs);
        expect(shown(bobs)).toMatchObject([theirs]);
        expect(alices.messages.some((message) => message.type === 'walk_stopped')).toBe(false);
        expect((await alice.client.sendCommand(id, EAST, undefined, next)).accepted).toBe(true);
        bobs.connection.stopWalk(alice.id, next.id);
        expect(await received(alices, 'walk_stopped')).toMatchObject({ walk_id: next.id });
      },
    );

    it('stops for a friend, also in a browser that ignores the stop', async () => {
      const { id, alices, bobs } = await inTheMill();
      const walk = walkTo({ kind: 'way_out' });
      const { revision } = await alice.client.sendCommand(id, WEST, undefined, walk);
      await waitFor(() => shown(bobs).length > 0);
      bobs.connection.stopWalk(alice.id, walk.id);
      const stopped = await received(alices, 'walk_stopped');
      expect(stopped).toEqual({ type: 'walk_stopped', walk_id: walk.id, user_id: bob.id });
      await waitFor(() => shown(bobs).length === 0);
      expect(bobs.messages.some((message) => message.type === 'walk_stopped')).toBe(false);

      // The browser goes on as if nothing had happened, and again later.
      for (const wait of [0, ACTIVITY_MS * 2]) {
        clock.move(wait);
        const refused = await problemOf(alice.client.sendCommand(id, WEST, revision, walk));
        expect(refused).toMatchObject({
          status: 409,
          code: 'walk_stopped',
          detail: 'Bob stopped the walk.',
          stopped_by: bob.id,
        });
      }
      expect((await alice.client.getGame(id)).revision).toBe(revision);
      // Alice may set out again.
      expect(
        (await alice.client.sendCommand(id, WEST, undefined, walkTo({ kind: 'way_out' }))).accepted,
      ).toBe(true);
    });

    it('ends when someone else acts for the party, and says who', async () => {
      const { id, bobs } = await inTheMill();
      const walk = walkTo({ kind: 'square', x: 0, y: 0 });
      await alice.client.sendCommand(id, WEST, undefined, walk);
      await waitFor(() => shown(bobs).length > 0);
      await bob.client.sendCommand(id, EAST);
      await waitFor(() => shown(bobs).length === 0);
      const refused = await problemOf(alice.client.sendCommand(id, WEST, undefined, walk));
      expect(refused).toMatchObject({ code: 'walk_stopped', acted_first: { user_id: bob.id } });
      expect(refused).not.toHaveProperty('stopped_by');
      // A search is Odo's own order, and it holds the party up all the same.
      const next = walkTo({ kind: 'way_out' });
      await alice.client.sendCommand(id, WEST, undefined, next);
      await waitFor(() => shown(bobs).length > 0);
      const search = { command_type: 'search', character_id: 'character-0002', kind: 'secret_doors' };
      expect((await bob.client.sendCommand(id, search)).rejections).toEqual([]);
      await waitFor(() => shown(bobs).length === 0);
    });

    it('ends when the game refuses a step, when nobody renews it, and when the walker disconnects', async () => {
      const { id, alices, bobs } = await inTheMill();
      const step = (command: Command) =>
        alice.client.sendCommand(id, command, undefined, walkTo({ kind: 'way_out' }));
      expect((await step(NORTH)).accepted).toBe(false);
      await settled(bobs);
      expect(shown(bobs)).toEqual([]);

      await step(WEST);
      await waitFor(() => shown(bobs).length > 0);
      clock.move(ACTIVITY_MS);
      await waitFor(() => shown(bobs).length === 0);

      await step(EAST);
      await waitFor(() => shown(bobs).length > 0);
      alices.close();
      await waitFor(() => shown(bobs).length === 0);
    });

    it('stops after the step that was on its way', async () => {
      const { id, alices, bobs } = await inTheMill();
      const walk = walkTo({ kind: 'way_out' });
      const { game } = server.server.ctx;
      const execute = game.executeLocked.bind(game);
      vi.spyOn(game, 'executeLocked').mockImplementationOnce(async (...step) => {
        bobs.connection.stopWalk(alice.id, walk.id);
        await received(alices, 'walk_stopped');
        return execute(...step);
      });
      const [first, second] = await Promise.all([
        alice.client.sendCommand(id, WEST, undefined, walk),
        // This one waits for the first, and Bob's stop comes before its turn.
        problemOf(alice.client.sendCommand(id, WEST, undefined, walk)),
      ]);
      expect(first.accepted).toBe(true);
      expect(second).toMatchObject({ code: 'walk_stopped', stopped_by: bob.id });
      expect((await alice.client.getGame(id)).revision).toBe(first.revision);
      expect(shown(bobs)).toEqual([]);
    });

    it('ends when its browser signs out, while the person is still here in another', async () => {
      const { id, bobs } = await inTheMill();
      const { secret } = await alice.client.createReturnLink();
      const client = hearing(server, new BxvttClient({ baseUrl: server.url }));
      const { token } = await client.signInWithReturnLink(secret);
      const second = await connect(server, { ...alice, client, token }, id);
      open.push(second);
      const walk = walkTo({ kind: 'way_out' });
      await client.sendCommand(id, WEST, undefined, walk);
      await waitFor(() => shown(bobs).length > 0);
      // Her first browser has nothing to end.
      const [alices] = open;
      alices?.connection.sendActivity(null);
      if (alices !== undefined) await settled(alices, bobs);
      expect(shown(bobs)).toHaveLength(1);

      await client.signOut();
      await waitFor(() => shown(bobs).length === 0);
      expect(server.server.ctx.hub.connectionsOf(id, alice.id)).toBe(1);
      expect(await problemOf(alice.client.sendCommand(id, WEST, undefined, walk))).toMatchObject({
        code: 'walk_stopped',
      });
    });

    it('holds after a second stop, and ignores a stop from someone who left', async () => {
      const { id, alices, bobs } = await inTheMill();
      const walk = walkTo({ kind: 'way_out' });
      await alice.client.sendCommand(id, WEST, undefined, walk);
      bobs.connection.stopWalk(alice.id, walk.id);
      bobs.connection.stopWalk(alice.id, walk.id);
      await settled(bobs, alices);
      expect(alices.messages.filter((message) => message.type === 'walk_stopped')).toHaveLength(1);
      expect(await problemOf(alice.client.sendCommand(id, WEST, undefined, walk))).toMatchObject({
        code: 'walk_stopped',
        stopped_by: bob.id,
      });

      const next = walkTo({ kind: 'way_out' });
      await alice.client.sendCommand(id, WEST, undefined, next);
      await bob.client.leaveTable(id);
      bobs.connection.stopWalk(alice.id, next.id);
      await settled(alices);
      expect((await alice.client.sendCommand(id, EAST, undefined, next)).accepted).toBe(true);
    });

    it("doesn't start for a person who stepped away", async () => {
      const { id, bobs } = await inTheMill();
      await alice.client.setAway(id, true);
      const walk = walkTo({ kind: 'way_out' });
      expect(await problemOf(alice.client.sendCommand(id, WEST, undefined, walk))).toMatchObject({
        code: 'forbidden',
      });
      await alice.client.setAway(id, false);
      expect((await alice.client.sendCommand(id, WEST, undefined, walk)).accepted).toBe(true);
      await waitFor(() => shown(bobs).length > 0);
    });

    it('goes only to a place that the party knows, and is only a step', async () => {
      const { id, bobs } = await inTheMill();
      const { revision } = await alice.client.getGame(id);
      const refused = [];
      for (const [command, walk] of [
        // The store is there, and the party hasn't entered it.
        [WEST, walkTo({ kind: 'room', area_id: 'store' })],
        [WEST, walkTo({ kind: 'room', area_id: 'no such room' })],
        [WEST, walkTo({ kind: 'square', x: 4, y: 3 })],
        [WEST, walkTo({ kind: 'transition', x: 1, y: 0 })],
        [WEST, walkTo({ kind: 'way_out' }, 2)],
        [{ command_type: 'rest', watches: [] }, walkTo({ kind: 'way_out' })],
      ] as const) {
        const { request_id: _id, ...problem } = await problemOf(
          alice.client.sendCommand(id, command as Command, undefined, walk),
        );
        refused.push(problem);
      }
      // One answer for all of them, so a walk can't be used to look for rooms.
      expect(refused[0]).toMatchObject({ code: 'validation_error' });
      expect(new Set(refused.map((each) => JSON.stringify(each))).size).toBe(1);
      expect((await alice.client.getGame(id)).revision).toBe(revision);
      await settled(bobs);
      expect(bobs.messages.some((message) => message.type === 'activities')).toBe(false);
    });
  });

  describe('a refusal', () => {
    it('of a decision for the party goes to everyone once, with the name of who tried', async () => {
      const { id, alices, bobs } = await inTheMill();
      const result = await alice.client.sendCommand(id, TOO_WIDE);
      expect(result.accepted).toBe(false);
      await alice.client.sendCommand(id, TOO_WIDE);
      await settled(bobs, alices);
      for (const tab of [alices, bobs]) {
        expect(refusals(tab)).toEqual([
          expect.objectContaining({
            user_id: alice.id,
            visibility: 'everyone',
            params: { command_type: 'set_party_columns' },
            // The browser words the refusal, as it words the game's events.
            rejections: [{ code: 'exploration.party.bad_columns', params: { max_columns: 2 } }],
          }),
        ]);
      }
      // Two refusals by turns are still the same two.
      const stairs: Command = { command_type: 'use_stairs' };
      for (const command of [stairs, TOO_WIDE, stairs, TOO_WIDE])
        expect((await alice.client.sendCommand(id, command)).accepted).toBe(false);
      await settled(bobs);
      expect(refusals(bobs)).toHaveLength(2);
      const { entries } = await bob.client.getFeed(id, { limit: 5 });
      expect(entries.at(-1)).toMatchObject({ kind: 'system', code: 'action_refused' });
      // The same choice after the party moved is news again.
      await alice.client.sendCommand(id, WEST);
      await alice.client.sendCommand(id, TOO_WIDE);
      await waitFor(() => refusals(bobs).length === 3);
    });

    it('has no entry when only the person who tried can use the reason', async () => {
      const { id, bobs } = await inTheMill();
      // The map shows the wall, and the game's mode is on every screen.
      for (const command of [NORTH, { command_type: 'enter_dungeon', dungeon_id: 'mill' }]) {
        const { accepted, rejections } = await alice.client.sendCommand(id, command);
        expect(accepted).toBe(false);
        expect(rejections.length).toBeGreaterThan(0);
      }
      await settled(bobs);
      expect(refusals(bobs)).toEqual([]);
    });

    it('names the member it is about, as the players know them', async () => {
      const { id, bobs } = await inTheMill();
      const coins = { command_type: 'grant_coins', character_id: 'character-0001', coins: { gp: 5000 } };
      const user = await alice.client.me();
      const { game } = server.server.ctx;
      const given = await game.command(id, user, 'referee', commandFor(server, id, coins), 'req_coins');
      expect(given.rejections).toEqual([]);
      expect((await bob.client.sendCommand(id, WEST)).accepted).toBe(false);
      await waitFor(() => refusals(bobs).length === 1);
      const [entry] = refusals(bobs);
      expect(entry).toMatchObject({ user_id: bob.id, names: { members: { 'character-0001': 'Wren' } } });
      expect(describeRecordedRejections(entry?.rejections ?? [], namesOnly(entry))).toMatch(/Wren/);
    });

    it('stays out of the feed of a game that a person plays alone', async () => {
      const { id, alices } = await inTheMill();
      await bob.client.leaveTable(id);
      expect((await alice.client.sendCommand(id, TOO_WIDE)).accepted).toBe(false);
      await settled(alices);
      expect(refusals(alices)).toEqual([]);
    });

    it('of an order for one member stays with the sender', async () => {
      const { id, alices, bobs } = await inTown();
      const result = await alice.client.sendCommand(id, {
        command_type: 'equip_item',
        character_id: 'character-0001',
        item_id: 'plate_mail',
      } as Command);
      expect(result.accepted).toBe(false);
      await alice.client.postFeed(id, { text: 'After' });
      await waitFor(() => bobs.messages.some((each) => each.type === 'feed' && each.entry.kind === 'chat'));
      expect([...refusals(alices), ...refusals(bobs)]).toEqual([]);
    });

    it('never repeats an ID that the sender made up', async () => {
      const { id, bobs } = await inTown();
      const result = await alice.client.sendCommand(id, {
        command_type: 'enter_dungeon',
        dungeon_id: 'Hello there',
      });
      expect(result.accepted).toBe(false);
      expect(JSON.stringify(result.rejections)).toContain('Hello there');
      await alice.client.postFeed(id, { text: 'After' });
      await waitFor(() => bobs.messages.some((each) => each.type === 'feed' && each.entry.kind === 'chat'));
      expect(JSON.stringify(bobs.messages)).not.toContain('Hello there');
      expect(refusals(bobs)).toEqual([]);
    });
  });

  describe('a restore', () => {
    /** Alice asks to restore a save, and Bob agrees. */
    const restore = async (id: string, saveId: string): Promise<void> => {
      const before = (await alice.client.getGame(id)).session_id;
      const { question } = await alice.client.askToRestore(id, saveId);
      await bob.client.answerRestore(id, question?.id ?? '', 'agree');
      expect((await alice.client.getGame(id)).session_id).not.toBe(before);
    };

    it('ends a walk, although the party is on the same level again', async () => {
      const { id, bobs } = await inTheMill();
      const save = await alice.client.createSave(id, 'In the mill');
      const walk = walkTo({ kind: 'way_out' });
      const { revision } = await alice.client.sendCommand(id, WEST, undefined, walk);
      await waitFor(() => shown(bobs).length === 1);
      await restore(id, save.id);
      await waitFor(() => shown(bobs).length === 0);
      const late = await problemOf(alice.client.sendCommand(id, WEST, undefined, walk));
      expect(late.code).toBe('walk_stopped');
      expect(late).not.toHaveProperty('stopped_by');
      const old = await problemOf(alice.client.sendCommand(id, WEST, revision));
      expect(old.code).toBe('revision_conflict');
      expect(old).not.toHaveProperty('acted_first');
      expect((await alice.client.sendCommand(id, WEST)).accepted).toBe(true);
    });

    it('ends the notice of a place, although the party is in town again', async () => {
      const { id, alices, bobs } = await inTown();
      const save = await alice.client.createSave(id, 'In town');
      bobs.connection.sendActivity(TEMPLE);
      await waitFor(() => shown(alices).length === 1);
      await restore(id, save.id);
      await waitFor(() => shown(alices).length === 0);
      // Bob's page is still open, and says so again.
      bobs.connection.sendActivity(TEMPLE);
      await waitFor(() => shown(alices).length === 1);
    });

    it('makes a refusal news again, at the same revision', async () => {
      const { id, bobs } = await inTown();
      const { revision } = await alice.client.getGame(id);
      const save = await alice.client.createSave(id, 'In town');
      for (let i = 0; i < 2; i += 1) await alice.client.sendCommand(id, TOO_WIDE);
      await waitFor(() => refusals(bobs).length === 1);
      await restore(id, save.id);
      // The start of the game set the width, and a restored save counts from 0 again.
      await alice.client.sendCommand(id, { command_type: 'set_party_columns', columns: 2 });
      expect((await alice.client.getGame(id)).revision).toBe(revision);
      for (let i = 0; i < 2; i += 1) await alice.client.sendCommand(id, TOO_WIDE);
      await settled(bobs);
      expect(refusals(bobs)).toHaveLength(2);
    });
  });

  it('tells a person whose act came second who acted first', async () => {
    const { id } = await inTheMill();
    const { revision } = await alice.client.getGame(id);
    await bob.client.sendCommand(id, WEST, revision);
    await bob.client.sendCommand(id, WEST);
    const second = await problemOf(alice.client.sendCommand(id, EAST, revision));
    expect(second).toMatchObject({ code: 'revision_conflict', acted_first: { user_id: bob.id } });
    const { entries } = await alice.client.getFeed(id, { limit: 5 });
    const first = entries.find((entry) => entry.seq === (second.acted_first as { seq: number }).seq);
    expect(first).toMatchObject({ kind: 'game', revision: revision + 1, user_id: bob.id });
    // Nobody but Bob acted since, so he hears of nobody.
    const own = await problemOf(bob.client.sendCommand(id, EAST, revision));
    expect(own.code).toBe('revision_conflict');
    expect(own).not.toHaveProperty('acted_first');
    // After more commands than the server looks through, it names nobody and not the wrong person.
    for (let i = 0; i < 50; i += 1)
      await bob.client.sendCommand(id, {
        command_type: 'turn_party',
        facing: i % 2 === 0 ? 'north' : 'east',
      });
    const late = await problemOf(alice.client.sendCommand(id, EAST, revision));
    expect(late.code).toBe('revision_conflict');
    expect(late).not.toHaveProperty('acted_first');
  });

  it('does none of it at a table with a referee', async () => {
    const referee = await createUser(server, 'Ruth');
    const player = await createUser(server, 'Pim');
    const table = await createTable(referee, [player]);
    const character = await createCharacter(player, 'Wren', 'fighter', 21, table.id);
    await player.client.addToRoster(table.id, character.id);
    await referee.client.updateTable(table.id, { settings: { party_control: 'anyone' } });
    await referee.client.startGame(table.id, { adventure_id: ADVENTURE_ID, seed: SEED });
    const ruths = await connect(server, referee, table.id);
    const pims = await connect(server, player, table.id);
    open.push(ruths, pims);
    pims.connection.sendActivity(TEMPLE);
    pims.connection.stopWalk(referee.id, randomUUID());
    const { revision } = await player.client.getGame(table.id);
    await player.client.sendCommand(table.id, { command_type: 'enter_dungeon', dungeon_id: 'mill' });
    // A walk to a place that nobody knows is an ordinary step here, and so is the next one.
    const walk = walkTo({ kind: 'room', area_id: 'no such room' });
    expect((await player.client.sendCommand(table.id, EAST, undefined, walk)).accepted).toBe(true);
    ruths.connection.stopWalk(player.id, walk.id);
    expect((await player.client.sendCommand(table.id, WEST, undefined, walk)).accepted).toBe(true);
    expect((await player.client.sendCommand(table.id, NORTH)).accepted).toBe(false);
    expect((await player.client.sendCommand(table.id, TOO_WIDE)).accepted).toBe(false);
    const late = await problemOf(referee.client.sendCommand(table.id, EAST, revision));
    expect(late.code).toBe('revision_conflict');
    expect(late).not.toHaveProperty('acted_first');
    await settled(ruths, pims);
    for (const tab of [ruths, pims]) {
      expect(refusals(tab)).toEqual([]);
      expect(await received(tab, 'snapshot')).not.toHaveProperty('activities');
      expect(tab.messages.some(({ type }) => type === 'activities' || type === 'walk_stopped')).toBe(false);
    }
  });
});
