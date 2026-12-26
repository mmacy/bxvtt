import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BxvttProblemError } from '@bxvtt/shared/client';
import type { CommandResult, DeclarationsState, GameState, TacticalState } from '@bxvtt/shared/protocol';
import { memberTest, redactForPlayers } from '@bxvtt/shared/protocol';
import { BxapiProblem, BxapiUnreachable } from '../src/bxapi';
import type { TestConnection, TestServer, TestUser } from './helpers';
import {
  comparePlayerCopies,
  connect,
  createCharacter,
  createTable,
  createUser,
  findRefereeData,
  startServer,
  waitFor,
} from './helpers';

/** The adventure document of `fixtures/toll-house.adventure.json`. */
const tollHouse = JSON.parse(
  await readFile(new URL('./fixtures/toll-house.adventure.json', import.meta.url), 'utf8'),
) as { kind: string };

/** The party, in the order its members join. */
const WREN = 'character-0001';
const ODO = 'character-0002';
/** Wren's retainer, a fighter. */
const HILD = 'character-0003';
/** Odo's retainer, a normal human. */
const BREE = 'character-0004';
/** The referee's companion, a level 3 thief whom the players see as a fighter. */
const MIREL = 'character-0005';

/**
 * What no player may receive about Mirel, about a retainer's loyalty, or from the referee's notes. `false-guard` is the
 * adventure's own ID for Mirel.
 */
const SECRETS = [
  '"class_id":"thief"',
  'a thief',
  'false-guard',
  'REFEREE-ONLY',
  '"loyalty"',
  '"loyalty_modifier"',
];

/** Runs a request that the server must refuse, and returns the problem. */
async function refused(request: Promise<unknown>): Promise<BxvttProblemError['problem']> {
  try {
    await request;
  } catch (error) {
    if (error instanceof BxvttProblemError) return error.problem;
    throw error;
  }
  throw new Error('The server accepted a request that it should have refused.');
}

/**
 * Alice plays Wren and is the caller, and Bob plays Odo. Wren hires Hild, Odo hires Bree, and the referee adds Mirel,
 * whose orders only the referee gives.
 */
describe('a party with retainers and a companion of the referee', () => {
  let server: TestServer;
  let referee: TestUser;
  let alice: TestUser;
  let bob: TestUser;

  interface Company {
    tableId: string;
    game: GameState;
    send: (user: TestUser, command: Record<string, unknown>) => Promise<CommandResult>;
    /** Sends a command that has to be accepted, as the referee unless `user` is given. */
    must: (command: Record<string, unknown>, user?: TestUser) => Promise<GameState>;
    bobWs: TestConnection;
  }

  const company = async (settings: Record<string, unknown> = {}, seed = 5): Promise<Company> => {
    const tableId = (await createTable(referee, [alice, bob], 'Toll house')).id;
    await referee.client.updateTable(tableId, { settings: { auto_resolve: false, ...settings } } as never);
    for (const [user, name, roll] of [
      [alice, 'Wren', 21],
      [bob, 'Odo', 24],
    ] as const)
      await user.client.addToRoster(
        tableId,
        (await createCharacter(user, name, 'fighter', roll, tableId)).id,
      );
    const listing = await referee.client.uploadAdventure(tableId, tollHouse);
    await referee.client.startGame(tableId, { adventure_id: listing.id, seed });
    const bobWs = await connect(server, bob, tableId);
    const send: Company['send'] = (user, command) => user.client.sendCommand(tableId, command as never);
    const must: Company['must'] = async (command, user = referee) => {
      const result = await send(user, command);
      expect(result.rejections).toEqual([]);
      return result.game;
    };
    for (const character_id of [WREN, ODO])
      await must({ command_type: 'grant_coins', character_id, coins: { gp: 200 } });
    const applicants = (await must({ command_type: 'seek_retainers' }, alice)).view.town_applicants;
    const offer = (user: TestUser, character_id: string, name: string) =>
      must(
        {
          command_type: 'offer_retainer',
          character_id,
          applicant_id: applicants.find((applicant) => applicant.name === name)?.id,
          wage_cp_per_day: 400,
          treasure_share_pct: 50,
        },
        user,
      );
    await offer(alice, WREN, 'Hild');
    const hired = await offer(bob, ODO, 'Bree');
    // The seed decides whether an applicant accepts, so a change of the engine's rolls shows here.
    expect(hired.view.party.map((member) => member.name)).toEqual(['Wren', 'Odo', 'Hild', 'Bree']);
    await must({ command_type: 'join_party', character_ref: 'false-guard' });
    return { tableId, game: await bob.client.getGame(tableId), send, must, bobWs };
  };

  /** Takes the party into the toll house and opens a battle with goblins. */
  const fight = async (table: Company): Promise<GameState> => {
    await table.must({ command_type: 'enter_dungeon', dungeon_id: 'toll' }, alice);
    await table.must({ command_type: 'move_party', direction: 'east' }, alice);
    await table.must({
      command_type: 'spawn_monsters',
      template_id: 'goblin',
      count_fixed: 2,
      distance_feet: 20,
      stance: 'hostile',
      party_aware: true,
      aware: true,
    });
    return table.must({ command_type: 'engage_battle' });
  };

  const declarations = async (user: TestUser, tableId: string): Promise<DeclarationsState> => {
    const state = await user.client.getDeclarations(tableId);
    if (state === null) throw new Error('The table is not in a battle.');
    return state;
  };

  /**
   * Expects the players' copy of every entry that Bob reads to come out of the referee's own copy, with the companions
   * it names. A client does this for a referee with the lens off.
   */
  const expectPlayersCopies = async (tableId: string) => {
    const read = async (user: TestUser) =>
      (await user.client.getFeed(tableId)).entries.flatMap((entry) => (entry.kind === 'game' ? [entry] : []));
    const theirs = new Map((await read(bob)).map((entry) => [entry.seq, entry]));
    const mine = (await read(referee)).filter((entry) => theirs.has(entry.seq));
    expect(mine.some((entry) => entry.names?.companions?.includes(MIREL))).toBe(true);
    for (const entry of mine) {
      const companions = new Set(entry.names?.companions);
      const visible = entry.events.map((event) => event.visibility !== 'referee');
      const copy = redactForPlayers(
        entry.events.filter((_event, index) => visible[index]),
        entry.messages.filter((_line, index) => visible[index]),
        memberTest(Object.keys(entry.names?.members ?? {})),
        (id) => companions.has(id),
      );
      const { events, messages } = theirs.get(entry.seq) ?? {};
      expect(copy).toEqual({ events, messages });
    }
  };

  /** Everything Bob received, over HTTP and over the WebSocket. */
  const bobReceived = (table: Company) => [
    ...bob.received,
    ...table.bobWs.messages.map((message) => JSON.stringify(message)),
  ];

  beforeAll(async () => {
    server = await startServer();
    referee = await createUser(server, 'Rhea');
    alice = await createUser(server, 'Alice');
    bob = await createUser(server, 'Bob');
  }, 60_000);

  afterAll(async () => {
    await server.close();
  });

  describe('in town', () => {
    let table: Company;
    beforeAll(async () => {
      table = await company();
    }, 60_000);

    it('has a seat for each player character alone, and lists the companion apart from the party', () => {
      expect(table.game.seats.map((seat) => [seat.name, seat.user_id])).toEqual([
        ['Wren', alice.id],
        ['Odo', bob.id],
      ]);
      expect(table.game.view.party.map((member) => member.name)).toEqual(['Wren', 'Odo', 'Hild', 'Bree']);
      expect(table.game.view.companions.map((member) => [member.name, member.class_name])).toEqual([
        ['Mirel', 'Fighter'],
      ]);
      expect(table.game.view.marching_order).toEqual([WREN, ODO, HILD, BREE, MIREL]);
    });

    it("lets the player in the employer's seat order a retainer, and refuses everyone else's players", async () => {
      const unequip = { command_type: 'unequip_item', character_id: HILD, item_id: 'sword' };
      const problem = await refused(table.send(bob, unequip));
      expect(problem).toMatchObject({
        code: 'forbidden',
        detail: 'Hild takes orders from Wren.',
      });
      await table.must(unequip, alice);
      expect(await refused(table.send(bob, { command_type: 'dismiss_retainer', member_id: HILD }))).toEqual(
        expect.objectContaining({ code: 'forbidden' }),
      );
    });

    it("records that the referee's companion was dead when the marching order changed", async () => {
      const table = await company();
      const fallen = await table.must({ command_type: 'damage_member', character_id: MIREL, amount: 99 });
      expect(fallen.view.companions).toMatchObject([{ id: MIREL, dead: true }]);
      await table.must({ command_type: 'reorder_party', order: [ODO, WREN, HILD, BREE, MIREL] }, alice);
      for (const user of [referee, bob]) {
        const { entries } = await user.client.getFeed(table.tableId);
        expect(entries.at(-1)).toMatchObject({ dead_members: [MIREL] });
      }
      table.bobWs.close();
    }, 60_000);

    it("refuses every player an order to the referee's companion, however the command names the companion", async () => {
      for (const command of [
        { command_type: 'unequip_item', character_id: MIREL, item_id: 'sword' },
        { command_type: 'take_control', character_id: WREN, member_id: MIREL },
      ])
        for (const player of [alice, bob])
          expect(await refused(table.send(player, command))).toMatchObject({
            code: 'forbidden',
            detail: 'The referee controls Mirel.',
          });
    });

    it("refuses the caller who names the referee's companion for a part of the party's work", async () => {
      for (const command of [
        { command_type: 'search', character_id: MIREL, kind: 'room' },
        { command_type: 'take_treasure', feature_id: 'chest', recipient_id: MIREL },
        { command_type: 'evade', caster_id: MIREL },
        { command_type: 'use_feature', feature_id: 'lever', character_id: MIREL },
      ])
        expect(await refused(table.send(alice, command))).toMatchObject({
          code: 'forbidden',
          detail: 'The referee controls Mirel.',
        });
    });

    it('refuses a player who removes a retainer or offers work from another seat', async () => {
      expect(
        (await refused(table.send(alice, { command_type: 'remove_member', character_id: HILD }))).code,
      ).toBe('referee_command');
      expect(
        await refused(
          table.send(bob, {
            command_type: 'offer_retainer',
            character_id: WREN,
            applicant_id: 'applicant-0004',
            wage_cp_per_day: 100,
            treasure_share_pct: 50,
          }),
        ),
      ).toMatchObject({ detail: 'Alice plays Wren.' });
      expect((await refused(table.send(bob, { command_type: 'seek_retainers' }))).code).toBe('forbidden');
    });

    it('hands the companion to a player and back, with the sheet following the control', async () => {
      const handed = await table.must({ command_type: 'grant_control', character_id: ODO, member_id: MIREL });
      expect(handed.view.companions).toEqual([]);
      expect(handed.view.party.find((member) => member.id === MIREL)?.controller_id).toBe(ODO);
      expect(
        (
          await refused(
            table.send(alice, { command_type: 'take_control', character_id: WREN, member_id: MIREL }),
          )
        ).detail,
      ).toBe('Mirel takes orders from Odo.');
      // The player who gives the orders now hands the companion on.
      const passed = await table.must(
        { command_type: 'take_control', character_id: WREN, member_id: MIREL },
        bob,
      );
      expect(passed.view.party.find((member) => member.id === MIREL)?.controller_id).toBe(WREN);
    });
  });

  describe('when an employer dies', () => {
    it("gives the promoted retainer's seat to the player who gave the retainer's orders, and restores it from a save", async () => {
      const table = await company();
      const save = await referee.client.createSave(table.tableId, 'Before');
      await table.must({ command_type: 'damage_member', character_id: WREN, amount: 1000 });
      expect(
        (await refused(table.send(bob, { command_type: 'promote_retainer', member_id: HILD }))).code,
      ).toBe('forbidden');
      const promoted = await table.must({ command_type: 'promote_retainer', member_id: HILD }, alice);
      expect(promoted.seats.find((seat) => seat.member_id === HILD)?.user_id).toBe(alice.id);
      expect(promoted.view.party.find((member) => member.id === HILD)?.kind).toBe('player_character');
      expect(promoted.caller_user_id).toBe(alice.id);
      const notice = (await bob.client.getFeed(table.tableId)).entries.filter(
        (entry) => entry.kind === 'system' && entry.code === 'seat_changed',
      );
      expect(notice.at(-1)).toMatchObject({
        user_id: null,
        params: { member_id: HILD, user_id: alice.id },
      });
      const restored = await referee.client.restoreSave(table.tableId, save.id);
      expect(restored.seats.map((seat) => seat.name)).toEqual(['Wren', 'Odo']);
      expect(restored.view.party.find((member) => member.id === HILD)?.controller_id).toBe(WREN);
      table.bobWs.close();
    }, 60_000);
  });

  describe('in a battle by range', () => {
    it('waits for the companion, whose declaration only the referee makes and reads', async () => {
      const table = await company();
      const met = await fight(table);
      expect(met.view.encounter?.declarers).toEqual([WREN, ODO, HILD, BREE, MIREL]);
      const { tableId } = table;
      expect((await refused(bob.client.declare(tableId, HILD, { action: 'hold' } as never))).detail).toBe(
        'Hild takes orders from Wren.',
      );
      expect((await refused(alice.client.declare(tableId, MIREL, { action: 'hold' } as never))).detail).toBe(
        'The referee controls Mirel.',
      );
      expect(
        (
          await refused(
            alice.client.previewCandidates(tableId, [
              {
                member_id: MIREL,
                declaration: { action: 'attack' },
                target_field: 'targets',
                target_ids: ['monster-0001'],
              } as never,
            ]),
          )
        ).code,
      ).toBe('forbidden');
      for (const [user, id] of [
        [alice, WREN],
        [alice, HILD],
        [bob, ODO],
        [bob, BREE],
      ] as const)
        await user.client.declare(tableId, id, { action: 'hold' } as never);
      expect((await declarations(bob, tableId)).declared).not.toContain(MIREL);
      const early = await alice.client.resolveRound(tableId).then(
        (result) => result.accepted,
        () => false,
      );
      expect(early).toBe(false);

      // The companion backs away, which nothing in the players' copy says.
      await referee.client.declare(tableId, MIREL, {
        action: 'move',
        move: 'fighting_withdrawal',
      } as never);
      const seen = await declarations(bob, tableId);
      expect(seen.declared).toContain(MIREL);
      expect(Object.keys(seen.declarations)).not.toContain(MIREL);
      expect((await declarations(referee, tableId)).declarations[MIREL]).toMatchObject({ action: 'move' });
      const resolved = await alice.client.resolveRound(tableId);
      expect(resolved.accepted).toBe(true);
      expect(Object.keys((await declarations(bob, tableId)).previous ?? {})).not.toContain(MIREL);
      expect(Object.keys((await declarations(referee, tableId)).previous ?? {})).toContain(MIREL);
      table.bobWs.close();
    }, 60_000);

    it('resolves by itself once the companion has a declaration too', async () => {
      const table = await company({ auto_resolve: true });
      await fight(table);
      const { tableId } = table;
      for (const [user, id] of [
        [alice, WREN],
        [alice, HILD],
        [bob, ODO],
        [bob, BREE],
      ] as const)
        await user.client.declare(tableId, id, { action: 'hold' } as never);
      expect((await referee.client.getGame(tableId)).view.encounter?.battle_round).toBe(0);
      await referee.client.declare(tableId, MIREL, { action: 'hold' } as never);
      await waitFor(() =>
        table.bobWs.messages.some(
          (message) => message.type === 'game' && message.game?.view.encounter?.battle_round === 1,
        ),
      );
      table.bobWs.close();
    }, 60_000);

    /** Makes bxapi fail to resolve a round while `failure` returns an error, and returns how to undo it. */
    const failRounds = (failure: () => Error | null): (() => void) => {
      const bxapi = server.server.ctx.bxapi;
      const original = bxapi.request;
      bxapi.request = (async (method: string, path: string, options?: Parameters<typeof original>[2]) => {
        const error = options?.rawBody?.includes('"resolve_battle_round"') === true ? failure() : null;
        if (error !== null) throw error;
        return original.call(bxapi, method, path, options);
      }) as typeof bxapi.request;
      return () => {
        bxapi.request = original;
      };
    };

    it('tells everyone when bxapi fails to resolve the round by itself, until an action changes or the round resolves', async () => {
      const table = await company({ auto_resolve: true });
      await fight(table);
      const { tableId } = table;
      let failure: Error | null = new BxapiProblem(
        500,
        { code: 'internal_error', detail: 'The server failed to handle the request.', status: 500 },
        null,
      );
      const restore = failRounds(() => failure);
      const hold = { action: 'hold' } as never;
      const latest = () =>
        table.bobWs.messages.findLast((message) => message.type === 'declarations')?.declarations;
      try {
        for (const [user, id] of [
          [alice, WREN],
          [alice, HILD],
          [bob, ODO],
          [bob, BREE],
        ] as const)
          expect((await user.client.declare(tableId, id, hold)).resolve_failed).toBeNull();
        // The declaration is saved, and nobody asked for the round, so the referee's request succeeds.
        const last = await referee.client.declare(tableId, MIREL, hold);
        expect(last).toMatchObject({ round: 0, resolve_failed: 'bxapi_error' });
        expect((await declarations(bob, tableId)).resolve_failed).toBe('bxapi_error');
        await waitFor(() => latest()?.resolve_failed === 'bxapi_error');

        // Another action clears it, and this time nothing answers.
        expect((await bob.client.clearDeclaration(tableId, ODO)).resolve_failed).toBeNull();
        await waitFor(() => latest()?.resolve_failed === null);
        failure = new BxapiUnreachable('refused', false);
        expect((await bob.client.declare(tableId, ODO, hold)).resolve_failed).toBe('bxapi_unavailable');

        // The caller tries again.
        failure = null;
        const retried = await alice.client.resolveRound(tableId);
        expect(retried.accepted).toBe(true);
        expect(retried.declarations).toMatchObject({ round: 1, resolve_failed: null });
      } finally {
        restore();
        table.bobWs.close();
      }
    }, 60_000);

    it('refuses a declaration made for a round that has resolved, and stores nothing', async () => {
      const table = await company();
      await fight(table);
      const { tableId } = table;
      const hold = { action: 'hold' } as const;
      const chosen = (await declarations(alice, tableId)).round ?? undefined;
      expect((await alice.client.declare(tableId, WREN, hold, chosen)).declared).toContain(WREN);
      expect((await referee.client.resolveRound(tableId, true)).accepted).toBe(true);

      const stale = await refused(alice.client.declare(tableId, HILD, hold, chosen));
      expect(stale).toMatchObject({ status: 409, code: 'revision_conflict' });
      expect(await declarations(alice, tableId)).toMatchObject({ round: 1, declared: [] });
      // Without a round, the declaration is for the one that is open, as an older client sends it.
      expect((await alice.client.declare(tableId, HILD, hold)).declared).toEqual([HILD]);
      table.bobWs.close();
    }, 60_000);

    it('keeps a changed setting when the round it starts fails', async () => {
      const table = await company();
      await fight(table);
      const { tableId } = table;
      for (const id of [WREN, ODO, HILD, BREE, MIREL])
        await referee.client.declare(tableId, id, { action: 'hold' } as never);
      const restore = failRounds(() => new BxapiUnreachable('refused', false));
      try {
        const updated = await referee.client.updateTable(tableId, { settings: { auto_resolve: true } });
        expect(updated.settings.auto_resolve).toBe(true);
        expect((await declarations(alice, tableId)).resolve_failed).toBe('bxapi_unavailable');
      } finally {
        restore();
        table.bobWs.close();
      }
    }, 60_000);

    it("lets the employer's player order a deserter who is fleeing, and fills the rest with hold", async () => {
      const table = await company();
      await fight(table);
      const { tableId } = table;
      const fled = await table.must({ command_type: 'check_loyalty', member_id: HILD, modifier: -12 });
      expect(fled.view.party.find((member) => member.id === HILD)).toMatchObject({
        controller_id: null,
        retainer: { deserting: true },
      });
      expect((await refused(bob.client.declare(tableId, HILD, { action: 'hold' } as never))).detail).toBe(
        'Hild takes orders from Wren.',
      );
      await alice.client.declare(tableId, HILD, { action: 'move', move: 'retreat' } as never);
      expect((await declarations(alice, tableId)).declared).toContain(HILD);
      await alice.client.clearDeclaration(tableId, HILD);
      const round = await referee.client.resolveRound(tableId, true);
      expect(round.accepted).toBe(true);
      table.bobWs.close();
    }, 60_000);

    it("refuses the employer's player outside an encounter, where a deserter leaves", async () => {
      const table = await company();
      const gone = await table.must({ command_type: 'check_loyalty', member_id: HILD, modifier: -12 });
      expect(gone.view.marching_order).toEqual([WREN, ODO, BREE, MIREL]);
      table.bobWs.close();
    }, 60_000);
  });

  describe('in a battle on the grid', () => {
    it("plays a round in which each member's turn belongs to whoever orders them", async () => {
      const table = await company({ ruleset: { combat_mode: 'tactical' } });
      await fight(table);
      const { tableId } = table;
      const state = async (user: TestUser): Promise<TacticalState> => {
        const current = await user.client.getTactical(tableId);
        if (current === null) throw new Error('The table is not in a tactical battle.');
        return current;
      };
      expect((await refused(alice.client.declareTactical(tableId, MIREL, {}))).detail).toBe(
        'The referee controls Mirel.',
      );
      expect((await refused(bob.client.declareTactical(tableId, HILD, {}))).detail).toBe(
        'Hild takes orders from Wren.',
      );
      const undeclared = await state(bob);
      expect(undeclared.declared).not.toContain(MIREL);
      const pushed = table.bobWs.messages.length;
      await referee.client.declareTactical(tableId, MIREL, { gaze_defense: 'avert_eyes' });
      const forReferee = await state(referee);
      expect(forReferee.declared).toContain(MIREL);
      expect(forReferee.declarations[MIREL]).toMatchObject({ gaze_defense: 'avert_eyes' });
      // The only thing that changes for a player is that the referee has declared, here and in the pushed frame.
      const declared = { ...undeclared, declared: [...undeclared.declared, MIREL] };
      expect(await state(bob)).toEqual(declared);
      const frame = () => table.bobWs.messages.slice(pushed).find((message) => message.type === 'tactical');
      await waitFor(() => frame() !== undefined);
      expect(frame()).toEqual({ type: 'tactical', tactical: declared });
      await referee.client.declareTactical(tableId, MIREL, {});
      expect((await state(bob)).declared).toContain(MIREL);
      const opened = await alice.client.openTacticalRound(tableId);
      expect(opened.accepted).toBe(true);

      const seenActing = new Set<string>();
      let endedByCaller = false;
      for (let step = 0; step < 40; step += 1) {
        const now = await state(referee);
        const encounter = (await referee.client.getGame(tableId)).view.encounter;
        const acting = encounter?.tactical?.acting ?? [];
        if (!now.round_open || acting.length === 0) break;
        const forBob = await state(bob);
        if (acting.includes(MIREL)) {
          expect(Object.keys(now.turns)).toContain(MIREL);
          // The players' copy says that the referee controls the companion, and nothing about what Mirel may do.
          expect(forBob.turns[MIREL]).toEqual({
            character_id: MIREL,
            rejection: { code: 'party.control.referee_controls', params: { character: MIREL } },
            move_rejection: null,
            ...{
              moves: [],
              exits: [],
              attacks: [],
              body_attacks: [],
              doors: [],
              magic: [],
              pass_through: [],
            },
            ...{ can_hide: false, disrupted: false },
          });
          for (const command of [
            { command_type: 'end_tactical_turn', character_id: MIREL },
            { command_type: 'end_tactical_turn' },
            { command_type: 'take_tactical_action', action: { character_id: MIREL, action: 'dodge' } },
          ])
            expect((await refused(table.send(alice, command))).code).toBe('forbidden');
        }
        if (acting.includes(MIREL) && acting.includes(ODO)) {
          // Alice, the caller, can't end the party's turn while Mirel can act, so she may end Odo's turn by name. She
          // can't delay it, and Bob, who isn't the caller, can't end Wren's.
          const odo = { command_type: 'end_tactical_turn', character_id: ODO };
          // bxapi reads each of these as true.
          for (const delay of [true, 'true', 1])
            expect((await refused(table.send(alice, { ...odo, delay }))).code).toBe('forbidden');
          expect(
            (await refused(table.send(bob, { command_type: 'end_tactical_turn', character_id: WREN }))).code,
          ).toBe('forbidden');
          await table.must(odo, alice);
          seenActing.add(ODO);
          endedByCaller = true;
          continue;
        }
        const next = acting[0] ?? '';
        seenActing.add(next);
        const owner = next === MIREL ? referee : next === WREN || next === HILD ? alice : bob;
        await table.must({ command_type: 'end_tactical_turn', character_id: next }, owner);
      }
      expect(seenActing).toContain(MIREL);
      expect(endedByCaller).toBe(true);
      expect((await state(referee)).round_open).toBe(false);
      await expectPlayersCopies(tableId);
      table.bobWs.close();
    }, 60_000);

    it("shows players each combatant's initiative roll except the companion's", async () => {
      const table = await company({ ruleset: { combat_mode: 'tactical', individual_initiative: true } });
      const { tableId } = table;
      await fight(table);
      expect((await referee.client.openTacticalRound(tableId)).accepted).toBe(true);
      const [roll] = (await bob.client.getFeed(tableId)).entries
        .flatMap((entry) => (entry.kind === 'game' ? entry.events : []))
        .flatMap((event) => (event.event_type === 'tactical_initiative_rolled' ? [event] : []));
      expect(roll?.entries).toContainEqual({ key: MIREL });
      const others = roll?.entries.filter((entry) => entry.key !== MIREL) ?? [];
      expect(others.some((entry) => !entry.key.startsWith('character-'))).toBe(true);
      for (const entry of others) expect(entry.total).toEqual(expect.any(Number));
      await expectPlayersCopies(tableId);
      const report = await comparePlayerCopies(
        server,
        (await referee.client.getGame(tableId)).session_id,
        [WREN, ODO, HILD, BREE, MIREL],
        [MIREL],
      );
      expect(report.types).toContain('tactical_initiative_rolled');
      expect(report.problems).toEqual([]);
      table.bobWs.close();
    }, 60_000);
  });

  it('tells everyone when a deserter drops the spell they declared', async () => {
    const table = await company({ ruleset: { combat_mode: 'tactical' } });
    const { tableId } = table;
    const hired = await table.must(
      {
        command_type: 'offer_retainer',
        character_id: WREN,
        applicant_id: table.game.view.town_applicants.find((applicant) => applicant.name === 'Sela')?.id,
        wage_cp_per_day: 400,
        treasure_share_pct: 50,
      },
      alice,
    );
    const sela = hired.view.party.find((member) => member.name === 'Sela');
    const spell = sela?.memorized_spells[0]?.spell_id as string;
    const selaId = sela?.id ?? '';
    await fight(table);
    await alice.client.declareTactical(tableId, selaId, { spell_id: spell });
    expect((await alice.client.openTacticalRound(tableId)).accepted).toBe(true);
    await table.must({ command_type: 'check_loyalty', member_id: selaId, modifier: -12 });
    const entry = (await bob.client.getFeed(tableId)).entries.at(-1);
    expect(entry?.kind === 'game' ? entry.events : []).toContainEqual(
      expect.objectContaining({
        event_type: 'declaration_dropped',
        character_id: selaId,
        cause: 'deserting',
        spell_id: spell,
      }),
    );
    const deserting = await alice.client.getGame(tableId);
    expect(deserting.view.party.find((member) => member.id === selaId)).toMatchObject({
      controller_id: null,
      retainer: { deserting: true },
    });
    table.bobWs.close();
  }, 60_000);

  it('refuses a newcomer when the party is full', async () => {
    const tableId = (await createTable(referee, [])).id;
    for (let index = 1; index <= 20; index += 1)
      await referee.client.addToRoster(
        tableId,
        (await createCharacter(referee, `Fighter ${index}`, 'fighter', index, tableId)).id,
      );
    const listing = await referee.client.uploadAdventure(tableId, tollHouse);
    await referee.client.startGame(tableId, { adventure_id: listing.id, seed: 5 });
    const send = (command: object) => referee.client.sendCommand(tableId, command as never);
    await send({ command_type: 'grant_coins', character_id: WREN, coins: { gp: 100 } });
    const applicants = (await send({ command_type: 'seek_retainers' })).game.view.town_applicants;
    const full = { code: 'party_invalid', detail: 'The party is full.' };
    const offer = {
      command_type: 'offer_retainer',
      character_id: WREN,
      applicant_id: applicants[0]?.id,
      wage_cp_per_day: 400,
      treasure_share_pct: 50,
    };
    expect(await refused(send(offer))).toMatchObject(full);
    expect(await refused(send({ command_type: 'join_party', character_ref: 'false-guard' }))).toMatchObject(
      full,
    );
  }, 60_000);

  describe("the players' copies", () => {
    it('say nothing of what the referee does with a companion, unless the players see it happen', async () => {
      const table = await company();
      const { tableId } = table;
      const joined = await table.must({ command_type: 'join_party', character_ref: 'false-sellsword' });
      const ysolt = joined.view.companions.find((companion) => companion.name === 'Ysolt')?.id ?? '';
      await table.must({ command_type: 'rest', kind: 'night' }, alice);
      const { party } = await referee.client.getRefereeState(tableId);
      const book = party.members.find((member) => member.id === ysolt)?.spell_book ?? [];
      const start = (await referee.client.getFeed(tableId)).entries.at(-1)?.seq ?? 0;
      await table.must({
        command_type: 'prepare_spells',
        character_id: ysolt,
        selections: [{ spell_id: book[0] }],
      });
      await table.must({ command_type: 'unequip_item', character_id: ysolt, item_id: 'dagger' });
      const since = async (user: TestUser) =>
        (await user.client.getFeed(tableId, { after: start })).entries.filter(
          (entry) => entry.kind === 'game',
        );
      expect(await since(referee)).toMatchObject([
        { command_type: 'prepare_spells', actor_id: ysolt, visibility: 'referees' },
        { command_type: 'unequip_item', actor_id: ysolt },
      ]);
      // Bob reads the stored feed, and has had each entry over the WebSocket.
      await waitFor(() =>
        table.bobWs.messages.some(
          (message) => message.type === 'game' && message.game?.revision === joined.revision + 3,
        ),
      );
      const pushed = table.bobWs.messages.flatMap((message) =>
        message.type === 'feed' && message.entry.kind === 'game' && message.entry.seq > start
          ? [message.entry]
          : [],
      );
      for (const entries of [await since(bob), pushed])
        for (const entry of entries) {
          expect(entry).toMatchObject({ command_type: null, actor_id: null });
          expect(entry.kind === 'game' ? entry.events : []).not.toEqual([]);
        }
      expect(JSON.stringify([await since(bob), pushed])).not.toMatch(/prepare_spells|unequip_item/);

      // A command for a member whom a player orders still names its type and its member.
      await table.must({ command_type: 'unequip_item', character_id: HILD, item_id: 'sword' });
      expect((await since(bob)).at(-1)).toMatchObject({ command_type: 'unequip_item', actor_id: HILD });

      // So does the party's purchase of healing for a companion, who only receives it.
      await table.must({ command_type: 'damage_member', character_id: MIREL, amount: 3 });
      const heal = { command_type: 'purchase_healing', character_id: MIREL, service: 'cure_light_wounds' };
      await table.must(heal, alice);
      expect((await since(bob)).at(-1)).toMatchObject({ command_type: 'purchase_healing', actor_id: MIREL });
      table.bobWs.close();
    }, 60_000);

    it("equal bxapi's own, and hold nothing from the companion's sheet", async () => {
      const table = await company();
      await fight(table);
      const { tableId } = table;
      bob.received.length = 0;
      let struck = false;
      for (let round = 0; round < 10 && !struck; round += 1) {
        const now = await referee.client.getGame(tableId);
        const group = now.view.encounter?.groups[0];
        const target = group?.members.find((member) => member.status === 'alive')?.id;
        expect(now.mode).toBe('battle');
        await referee.client.declare(tableId, MIREL, {
          action: 'attack',
          move: 'close',
          target_group_id: group?.id,
          targets: [target],
        } as never);
        await referee.client.resolveRound(tableId, true);
        struck = JSON.stringify(await bob.client.getFeed(tableId)).includes(`"attacker_id":"${MIREL}"`);
      }
      expect(struck).toBe(true);
      const swing = (await bob.client.getFeed(tableId)).entries
        .flatMap((entry) => (entry.kind === 'game' ? entry.events : []))
        .find((event) => event.event_type === 'attack_rolled' && event.attacker_id === MIREL);
      expect(swing).toMatchObject({ modifier: null, total: null, attacker_sheet_hidden: true });
      await expectPlayersCopies(tableId);
      const report = await comparePlayerCopies(
        server,
        (await referee.client.getGame(tableId)).session_id,
        [WREN, ODO, HILD, BREE, MIREL],
        [MIREL],
      );
      expect(report.types).toContain('attack_rolled');
      expect(report.problems).toEqual([]);
      await bob.client.getFeed(tableId);
      await bob.client.getGame(tableId);
      expect(findRefereeData(bobReceived(table), SECRETS)).toEqual([]);
      table.bobWs.close();
    }, 60_000);
  });
});
