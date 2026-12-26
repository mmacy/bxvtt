import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BxvttProblemError, isProblem } from '@bxvtt/shared/client';
import type { GameState, TacticalState } from '@bxvtt/shared/protocol';
import type { TestConnection, TestServer, TestUser } from './helpers';
import {
  connect,
  createFromRoll,
  createTable,
  createUser,
  findRefereeData,
  recordBxapi,
  startServer,
  waitFor,
} from './helpers';

/** The party's members, in the order of the roster. */
const [ALICE_MEMBER, BOB_MEMBER, REFEREE_FIGHTER, REFEREE_MAGE] = [
  'character-0001',
  'character-0002',
  'character-0003',
  'character-0004',
];

/** Runs a request that the server must refuse, and returns the problem. */
async function refused(request: Promise<unknown>): Promise<BxvttProblemError> {
  try {
    await request;
  } catch (error) {
    if (error instanceof BxvttProblemError) return error;
    throw error;
  }
  throw new Error('The server accepted a request that it should have refused.');
}

/**
 * A tactical battle at a table of a referee and three players. Alice holds the two-handed sword and the torch (and is
 * the caller), Bob holds a fighter with a sword, the referee holds a fighter with only a two-handed sword and a
 * magic-user, and Carol holds no seat. They meet the two goblins of the barrow's guard room.
 */
describe('a tactical battle at a shared table', () => {
  let server: TestServer;
  let referee: TestUser;
  let alice: TestUser;
  let bob: TestUser;
  let carol: TestUser;
  let tableId: string;
  let bobWs: TestConnection;
  let game: GameState;

  const send = (user: TestUser, command: Record<string, unknown>) =>
    user.client.sendCommand(tableId, command as never);
  const tactical = async (user = referee): Promise<TacticalState> => {
    const state = await user.client.getTactical(tableId);
    if (state === null) throw new Error('The table is not in a tactical battle.');
    return state;
  };

  beforeAll(async () => {
    server = await startServer();
    referee = await createUser(server, 'Rhea');
    alice = await createUser(server, 'Alice');
    bob = await createUser(server, 'Bob');
    carol = await createUser(server, 'Carol');
    tableId = (await createTable(referee, [alice, bob, carol], 'Tactical table')).id;
    await referee.client.updateTable(tableId, {
      settings: {
        ruleset: { combat_mode: 'tactical' },
        auto_resolve: false,
        caller_user_id: alice.id,
        party_control: 'caller',
      },
    });
    const make = async (
      user: TestUser,
      name: string,
      classId: string,
      items: string[],
      seed: number,
      spells?: string[],
    ) => {
      const character = await createFromRoll(
        user,
        {
          name,
          class_id: classId,
          alignment: 'lawful',
          purchases: items.map((item_id) => ({ item_id })),
          equip_item_ids: items.filter((id) => id !== 'torch' && id !== 'tinder_box'),
          ...(spells === undefined ? {} : { starting_spell_ids: spells }),
        },
        seed,
        tableId,
      );
      await user.client.addToRoster(tableId, character.id);
    };
    await make(alice, 'Brenna', 'fighter', ['two_handed_sword', 'torch', 'tinder_box'], 80);
    await make(bob, 'Tomas', 'fighter', ['leather', 'sword'], 81);
    await make(referee, 'Brock', 'fighter', ['two_handed_sword'], 82);
    await make(referee, 'Mira', 'magic_user', ['dagger'], 83, ['sleep']);
    await referee.client.startGame(tableId, { adventure_id: 'builtin-barrow', seed: 5 });
    // A caster memorizes spells after a night's sleep.
    await send(referee, { command_type: 'rest', kind: 'night' });
    await send(referee, {
      command_type: 'prepare_spells',
      character_id: REFEREE_MAGE,
      selections: [{ spell_id: 'sleep' }],
    });
    await send(alice, { command_type: 'enter_dungeon', dungeon_id: 'barrow' });
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const lit = await send(alice, {
        command_type: 'light_source',
        character_id: ALICE_MEMBER,
        item_id: 'torch',
      });
      if (lit.messages.some((message) => message.includes('lights'))) break;
    }
    await send(alice, { command_type: 'move_party', direction: 'east' });
    await send(alice, { command_type: 'move_party', direction: 'east' });
    bobWs = await connect(server, bob, tableId);
    game = (await send(alice, { command_type: 'engage_battle' })).game;
  });

  afterAll(async () => {
    bobWs.close();
    await server.close();
  });

  it('opens in tactical mode, and the autosave before it is the one made when the party met the goblins', async () => {
    expect(game.mode).toBe('tactical');
    const saves = await referee.client.listSaves(tableId);
    const before = saves.items.find(
      (save) => save.label === 'Autosave: Met 2 goblins in the Barrow, level 1',
    );
    expect(before?.mode).toBe('encounter');
  });

  it('states each tactical command as the server enforces it', async () => {
    for (const user of [referee, alice, bob]) {
      const state = await user.client.getGame(tableId);
      const named = (type: string) => state.commands.find((command) => command.command_type === type);
      expect(named('move_combatant')).toMatchObject({ class: 'member', member_field: 'character_id' });
      expect(named('take_tactical_action')).toMatchObject({
        class: 'member',
        member_field: 'action.character_id',
      });
      // It ends the party's turn, or the turn of the one member that `character_id` names.
      expect(named('end_tactical_turn')).toMatchObject({ class: 'party', member_field: 'character_id' });
      expect(named('declare_tactical_round')).toMatchObject({ class: 'battle', member_field: null });
    }
    const forPlayer = await bob.client.getGame(tableId);
    expect(forPlayer.commands.map((command) => command.command_type)).not.toContain('set_battlefield');
    const forReferee = await referee.client.getGame(tableId);
    expect(forReferee.commands.find((command) => command.command_type === 'set_battlefield')).toMatchObject({
      class: 'referee',
    });
  });

  it('refuses a direct declare_tactical_round from everyone', async () => {
    for (const user of [alice, referee]) {
      const problem = await refused(send(user, { command_type: 'declare_tactical_round' }));
      expect(problem.problem.code).toBe('use_declarations');
      expect(problem.problem.status).toBe(409);
    }
  });

  /** The square of a combatant, from the game state's view. */
  const squareOf = (state: GameState, id: string): [number, number] => {
    const found = state.view.encounter?.tactical?.combatants.find((combatant) => combatant.id === id);
    if (found === undefined) throw new Error(`${id} is not on the field.`);
    return found.square;
  };
  const current = () => referee.client.getGame(tableId);

  describe('between rounds', () => {
    it('stores the slow weapon of a member who wields only it, and no more, when the battle starts', async () => {
      const state = await tactical(bob);
      expect(state).toMatchObject({ active: true, round: 0, round_open: false, unavailable: false });
      expect(state.revision).toBe(game.revision);
      expect(state.options?.members.map((member) => member.character_id)).toEqual([
        ALICE_MEMBER,
        BOB_MEMBER,
        REFEREE_FIGHTER,
        REFEREE_MAGE,
      ]);
      // Brock wields only his two-handed sword, a slow weapon. Brenna also wields her torch.
      expect(state.declarations).toEqual({
        [REFEREE_FIGHTER]: { character_id: REFEREE_FIGHTER, weapon_id: 'two_handed_sword' },
      });
      expect(state.declared_by).toEqual({ [REFEREE_FIGHTER]: referee.id });
      expect(state.previous).toEqual({});
      expect(state.turns).toEqual({});
      expect(state.refusals).toEqual([]);
    });

    it('stores a declaration for the member in the user’s seat and for no one else', async () => {
      const bobsOwn = await bob.client.declareTactical(tableId, BOB_MEMBER, { gaze_defense: 'avert_eyes' });
      expect(bobsOwn.declarations[BOB_MEMBER]).toEqual({
        character_id: BOB_MEMBER,
        gaze_defense: 'avert_eyes',
      });
      expect(bobsOwn.declared_by[BOB_MEMBER]).toBe(bob.id);
      for (const other of [alice, carol]) {
        const problem = await refused(other.client.declareTactical(tableId, BOB_MEMBER, {}));
        expect(problem.problem.code).toBe('forbidden');
        const clearing = await refused(other.client.clearTacticalDeclaration(tableId, BOB_MEMBER));
        expect(clearing.problem.code).toBe('forbidden');
      }
      // A referee declares for any member, and a member who isn't on the field has nothing to declare.
      const forAlice = await referee.client.declareTactical(tableId, ALICE_MEMBER, {
        weapon_id: 'two_handed_sword',
      });
      expect(forAlice.declared_by[ALICE_MEMBER]).toBe(referee.id);
      const stranger = await refused(referee.client.declareTactical(tableId, 'character-0099', {}));
      expect(stranger.problem.code).toBe('not_a_declarer');
      expect((await tactical(bob)).declarations[BOB_MEMBER]?.gaze_defense).toBe('avert_eyes');
    });

    it('keeps only the fields of bxapi’s declaration', async () => {
      const body = {
        declaration: { gaze_defense: 'avert_eyes', action: 'hold', target_group_id: 'group-0001' },
      };
      const state = await bob.client.declareTactical(tableId, BOB_MEMBER, body.declaration as never);
      expect(Object.keys(state.declarations[BOB_MEMBER] ?? {}).sort()).toEqual([
        'character_id',
        'gaze_defense',
      ]);
      // bxapi's own fields only, and nothing that names a player: the tables hold what was parsed.
      const rows = server.server.ctx.db.all('SELECT declaration_json FROM tactical_declarations');
      for (const row of rows) {
        expect(JSON.stringify(row)).not.toContain('target_group_id');
      }
    });

    it('stores an empty declaration as a decision and clears it as no decision', async () => {
      const empty = await alice.client.declareTactical(tableId, ALICE_MEMBER, {});
      expect(empty.declarations[ALICE_MEMBER]).toEqual({ character_id: ALICE_MEMBER });
      expect(empty.declared_by[ALICE_MEMBER]).toBe(alice.id);
      const cleared = await alice.client.clearTacticalDeclaration(tableId, ALICE_MEMBER);
      expect(cleared.declarations[ALICE_MEMBER]).toBeUndefined();
      // Another member's clear changes nothing about the rest.
      expect(cleared.declarations[BOB_MEMBER]).toBeDefined();
    });

    it('says why bxapi would refuse a stored declaration, and keeps it stored', async () => {
      const state = await bob.client.declareTactical(tableId, BOB_MEMBER, { weapon_id: 'no_such_weapon' });
      expect(state.declarations[BOB_MEMBER]?.weapon_id).toBe('no_such_weapon');
      expect(state.refusals).toEqual([
        {
          member_id: BOB_MEMBER,
          code: 'battle.declaration.weapon_not_wielded',
          params: { character: BOB_MEMBER, item: 'no_such_weapon' },
        },
      ]);
      // Opening the round gets the same refusal, and the declaration stays.
      const opening = await alice.client.openTacticalRound(tableId);
      expect(opening.accepted).toBe(false);
      expect(opening.tactical.round_open).toBe(false);
      expect(opening.tactical.refusals.map((refusal) => refusal.code)).toEqual([
        'battle.declaration.weapon_not_wielded',
      ]);
      expect(opening.tactical.declarations[BOB_MEMBER]?.weapon_id).toBe('no_such_weapon');
      const fixed = await bob.client.declareTactical(tableId, BOB_MEMBER, { gaze_defense: 'avert_eyes' });
      expect(fixed.refusals).toEqual([]);
    });

    it('lets only the caller or a referee open the round', async () => {
      for (const other of [bob, carol]) {
        const problem = await refused(other.client.openTacticalRound(tableId));
        expect(problem.problem.code).toBe('forbidden');
      }
      // With party control set to anyone, a seated player opens it, and an unseated one still can't.
      await referee.client.updateTable(tableId, { settings: { party_control: 'anyone' } });
      expect((await refused(carol.client.openTacticalRound(tableId))).problem.code).toBe('forbidden');
      await referee.client.updateTable(tableId, { settings: { party_control: 'caller' } });
    });
  });

  describe('opening a round', () => {
    let opened: GameState;

    it('sends the stored declarations that declare something, and drops the empty one', async () => {
      await referee.client.declareTactical(tableId, REFEREE_FIGHTER, {});
      await alice.client.declareTactical(tableId, ALICE_MEMBER, { weapon_id: 'two_handed_sword' });
      const before = await referee.client.declareTactical(tableId, REFEREE_MAGE, { spell_id: 'sleep' });
      // The empty declaration counts as stored, so the table sees that Brock's player decided.
      expect(before.declarations[REFEREE_FIGHTER]).toEqual({ character_id: REFEREE_FIGHTER });
      expect(before.refusals).toEqual([]);
      const result = await alice.client.openTacticalRound(tableId);
      expect(result.accepted).toBe(true);
      opened = result.game;
      const declared = opened.view.encounter?.tactical?.declarations ?? {};
      expect(Object.keys(declared).sort()).toEqual([ALICE_MEMBER, BOB_MEMBER, REFEREE_MAGE]);
      expect(declared[REFEREE_MAGE]).toMatchObject({ spell_id: 'sleep' });
    });

    it('says nothing of a start that a browser made by itself and that came too late', async () => {
      const ws = await connect(server, alice, tableId);
      const late = await alice.client
        .openTacticalRound(tableId, opened.revision - 1, true)
        .catch((error: unknown) => error);
      expect(isProblem(late, 'revision_conflict')).toBe(true);
      // The same start from a person's click tells them, and its notice is the only one.
      await alice.client.openTacticalRound(tableId, opened.revision - 1).catch(() => undefined);
      await waitFor(() => ws.messages.some((message) => message.type === 'notice'));
      expect(ws.messages.filter((message) => message.type === 'notice')).toHaveLength(1);
      ws.close();
    });

    it('states the round while it is open, at the revision of the game state', async () => {
      const state = await tactical(bob);
      const view = opened.view.encounter?.tactical;
      expect(state).toMatchObject({ active: true, round: 1, round_open: true, unavailable: false });
      expect(state.revision).toBe(opened.revision);
      expect(Object.keys(state.turns).sort()).toEqual([...(view?.acting ?? [])].sort());
      expect(state.options).toBeNull();
      expect(state.declarations).toEqual({});
      expect(state.previous).toEqual({});
      for (const [memberId, turn] of Object.entries(state.turns)) {
        expect(turn.character_id).toBe(memberId);
      }
      // A player and the referee read the same state.
      expect(await tactical(referee)).toEqual(state);
    });

    it('sends the battlefield grid to a referee and to no one else', async () => {
      const forReferee = await referee.client.getGame(tableId);
      const grid = (forReferee.referee as { battle?: { grid?: unknown } } | null)?.battle?.grid;
      expect(grid).toBeTruthy();
      for (const player of [alice, bob, carol]) {
        const forPlayer = await player.client.getGame(tableId);
        expect(forPlayer.referee).toBeNull();
        expect(JSON.stringify(forPlayer)).not.toContain('"grid"');
      }
    });

    it('takes no declaration while the round is open', async () => {
      const problem = await refused(bob.client.declareTactical(tableId, BOB_MEMBER, {}));
      expect(problem.problem.code).toBe('not_a_declarer');
    });

    it('sends the state in a frame after the game frame of the same revision', async () => {
      const frames = bobWs.messages;
      const gameAt = frames.findIndex(
        (frame) => frame.type === 'game' && frame.game?.revision === opened.revision,
      );
      const stateAt = frames.findIndex(
        (frame) =>
          frame.type === 'tactical' &&
          frame.tactical?.revision === opened.revision &&
          frame.tactical.round_open,
      );
      expect(gameAt).toBeGreaterThanOrEqual(0);
      expect(stateAt).toBeGreaterThan(gameAt);
    });

    it('includes the state in a snapshot of a late joiner', async () => {
      const late = await connect(server, carol, tableId);
      try {
        const snapshot = late.messages.find((frame) => frame.type === 'snapshot');
        expect(snapshot?.type === 'snapshot' ? snapshot.tactical : undefined).toEqual(await tactical(carol));
      } finally {
        late.close();
      }
    });

    it('judges an action once for each revision, and says whom a spell without an aim would take', async () => {
      const mage = (await tactical(referee)).turns[REFEREE_MAGE];
      const budget = mage?.magic.find(
        (option) => option.action === 'cast' && option.spell_mode === 'hd_budget',
      );
      expect(budget).toBeDefined();
      const action = {
        character_id: REFEREE_MAGE,
        action: 'cast' as const,
        spell_id: 'sleep',
        spell_mode: 'hd_budget',
        reversed: false,
        targets: ['monster-0001'],
      };
      const calls = recordBxapi(server);
      try {
        const first = await referee.client.previewTacticalArea(tableId, action);
        const second = await referee.client.previewTacticalArea(tableId, action);
        expect(second).toEqual(first);
        expect(calls.posts('/tactical-area/preview')).toHaveLength(1);
        // Another body is another question.
        await referee.client.previewTacticalArea(tableId, { ...action, targets: ['monster-0002'] });
        expect(calls.posts('/tactical-area/preview')).toHaveLength(2);
        expect(first).toMatchObject({ revision: opened.revision, rejections: [], unavailable: false });
        // Sleep names its victims, so it places no area, and the goblins it can take are the candidates, in the order the dice take them.
        expect(first.squares).toEqual([]);
        expect(first.affected).toEqual(['monster-0001', 'monster-0002']);
      } finally {
        calls.stop();
      }
    });

    it('gives the rejections of an action the session would refuse, and judges only for the seat’s user', async () => {
      const refusedCast = await bob.client.previewTacticalArea(tableId, {
        character_id: BOB_MEMBER,
        action: 'cast',
        spell_id: 'sleep',
        aim: [0, 0],
      });
      expect(refusedCast.rejections.length).toBeGreaterThan(0);
      expect(refusedCast.squares).toEqual([]);
      const problem = await refused(
        bob.client.previewTacticalArea(tableId, { character_id: REFEREE_MAGE, action: 'cast', aim: [0, 0] }),
      );
      expect(problem.problem.code).toBe('forbidden');
    });
  });

  /** The newest game entry of the feed, as the table reads it. */
  const lastEntry = async () => {
    const page = await referee.client.getFeed(tableId, { limit: 30 });
    const entry = page.entries.filter((candidate) => candidate.kind === 'game').at(-1);
    if (entry?.kind !== 'game') throw new Error('The feed has no game entry.');
    return entry;
  };

  /** The first move a member's turn preview offers from the member's own square, as a path. */
  const stepOf = async (memberId: string): Promise<[number, number][]> => {
    const turn = (await tactical(referee)).turns[memberId];
    const from = squareOf(await current(), memberId);
    const move = turn?.moves.find((option) => option.via[0] === from[0] && option.via[1] === from[1]);
    if (move === undefined) throw new Error(`${memberId} has no move to take.`);
    return [from, move.square];
  };

  describe('during a round', () => {
    it('lets a member’s command through for the seat holder and a referee only', async () => {
      const path = await stepOf(BOB_MEMBER);
      const hold = (memberId: string) => ({
        command_type: 'take_tactical_action',
        action: { character_id: memberId, action: 'hold' },
      });
      const turn = { command_type: 'end_tactical_turn' };
      const forbidden = [
        // Another player's member.
        send(alice, { command_type: 'move_combatant', character_id: BOB_MEMBER, path }),
        send(bob, hold(REFEREE_FIGHTER)),
        send(carol, hold(BOB_MEMBER)),
        // A member's own turn, named, is the member's seat holder's. The caller isn't it.
        send(alice, { ...turn, character_id: BOB_MEMBER }),
        send(carol, { ...turn, character_id: BOB_MEMBER }),
        // The party's turn is the caller's, or anyone's when party control says so.
        send(bob, turn),
        send(carol, turn),
      ];
      for (const request of forbidden) expect((await refused(request)).problem.code).toBe('forbidden');
    });

    it('records the acting member in the feed entry of each command', async () => {
      const moved = await send(bob, {
        command_type: 'move_combatant',
        character_id: BOB_MEMBER,
        path: await stepOf(BOB_MEMBER),
      });
      expect(moved.accepted).toBe(true);
      expect(await lastEntry()).toMatchObject({ command_type: 'move_combatant', actor_id: BOB_MEMBER });

      const cast = await send(referee, {
        command_type: 'take_tactical_action',
        action: {
          character_id: REFEREE_MAGE,
          action: 'cast',
          spell_id: 'sleep',
          spell_mode: 'hd_budget',
          targets: ['monster-0001'],
        },
      });
      expect(cast.accepted).toBe(true);
      expect(await lastEntry()).toMatchObject({
        command_type: 'take_tactical_action',
        actor_id: REFEREE_MAGE,
      });

      // A referee acts for any member, and the seat holder for the member's own.
      await send(referee, {
        command_type: 'take_tactical_action',
        action: { character_id: REFEREE_FIGHTER, action: 'hold' },
      });
      expect(await lastEntry()).toMatchObject({ actor_id: REFEREE_FIGHTER });
      await send(bob, { command_type: 'end_tactical_turn', character_id: BOB_MEMBER });
      expect(await lastEntry()).toMatchObject({ command_type: 'end_tactical_turn', actor_id: BOB_MEMBER });
      // The caller ends the turn of everyone who is left, so no member acted alone.
      const ended = await send(alice, { command_type: 'end_tactical_turn' });
      expect(ended.accepted).toBe(true);
      expect(await lastEntry()).toMatchObject({ command_type: 'end_tactical_turn', actor_id: null });
    });
  });

  describe('the next declare step', () => {
    it('keeps what was sent for the round just played, and carries a slow weapon forward', async () => {
      const after = await current();
      expect(after.mode).toBe('tactical');
      const state = await tactical(bob);
      expect(state).toMatchObject({ round: 1, round_open: false, unavailable: false });
      expect(state.revision).toBe(after.revision);
      // The round opened with Brenna's slow weapon, Tomas's guard, and Mira's spell. Brock's empty declaration was left out.
      expect(Object.keys(state.previous).sort()).toEqual([ALICE_MEMBER, BOB_MEMBER, REFEREE_MAGE]);
      expect(state.previous[ALICE_MEMBER]).toMatchObject({ weapon_id: 'two_handed_sword' });
      expect(state.previous[REFEREE_MAGE]).toMatchObject({ spell_id: 'sleep' });
      // Brenna declared the slow weapon last round and the new options still list it. Brock wields only his.
      expect(
        state.options?.members.find((member) => member.character_id === ALICE_MEMBER)?.slow_weapons,
      ).toEqual(['two_handed_sword']);
      expect(state.declarations).toEqual({
        [ALICE_MEMBER]: { character_id: ALICE_MEMBER, weapon_id: 'two_handed_sword' },
        [REFEREE_FIGHTER]: { character_id: REFEREE_FIGHTER, weapon_id: 'two_handed_sword' },
      });
      expect(state.declared_by).toEqual({ [ALICE_MEMBER]: alice.id, [REFEREE_FIGHTER]: referee.id });
    });

    it('lets the owner change or clear a carried declaration like any other', async () => {
      const changed = await alice.client.declareTactical(tableId, ALICE_MEMBER, {});
      expect(changed.declarations[ALICE_MEMBER]).toEqual({ character_id: ALICE_MEMBER });
      const cleared = await referee.client.clearTacticalDeclaration(tableId, REFEREE_FIGHTER);
      expect(cleared.declarations[REFEREE_FIGHTER]).toBeUndefined();
    });

    it('opens a round with nothing stored that declares something', async () => {
      // Brenna's declaration is empty now, so every stored declaration is empty or gone.
      const result = await alice.client.openTacticalRound(tableId);
      expect(result.accepted).toBe(true);
      expect(result.game.view.encounter?.tactical?.declarations).toEqual({});
      expect(result.tactical).toMatchObject({ round: 2, round_open: true, declarations: {} });
      await send(alice, { command_type: 'end_tactical_turn' });
      const next = await tactical(carol);
      // The round just played was sent with nothing, so nothing carries from it and the table sees none.
      expect(next.previous).toEqual({});
      expect(next.round_open).toBe(false);
    });
  });

  describe('when bxapi can not answer a preview', () => {
    it('says so, and asks again after five seconds', async () => {
      const bxapi = server.server.ctx.bxapi;
      const original = bxapi.get;
      await alice.client.openTacticalRound(tableId);
      bxapi.get = (async (path: string, ...rest: unknown[]) => {
        if (path.endsWith('/tactical-round/preview')) throw new Error('bxapi is not answering.');
        return (original as (...args: unknown[]) => unknown).call(bxapi, path, ...rest);
      }) as typeof bxapi.get;
      let down: TacticalState;
      try {
        await send(alice, { command_type: 'end_tactical_turn' });
        down = await tactical(bob);
        expect(down).toMatchObject({ round_open: false, options: null, unavailable: true });
      } finally {
        bxapi.get = original;
      }
      await waitFor(
        () =>
          bobWs.messages.some(
            (message) =>
              message.type === 'tactical' &&
              message.tactical?.revision === down.revision &&
              !message.tactical.unavailable &&
              message.tactical.options !== null,
          ),
        9000,
      );
      expect((await tactical(bob)).options?.members.length).toBeGreaterThan(0);
    }, 20_000);
  });

  describe('to the end of the battle', () => {
    let ended: GameState;
    let lastTactical: TacticalState | null = null;

    it('has no battle end record while the battle goes on', async () => {
      expect(await referee.client.getBattleEnd(tableId)).toBeNull();
      expect(await bob.client.getBattleEnd(tableId)).toBeNull();
    });

    it('plays on until the battle ends', async () => {
      let state = await current();
      for (let step = 0; step < 300 && state.mode === 'tactical'; step += 1) {
        const view = state.view.encounter?.tactical;
        const memberId = view?.acting[0];
        if (view === undefined || view === null) break;
        if (!view.round_open || memberId === undefined) {
          state = (await alice.client.openTacticalRound(tableId)).game;
          continue;
        }
        lastTactical = await tactical(referee);
        const turn = lastTactical.turns[memberId];
        const attack = turn?.attacks[0];
        if (attack !== undefined) {
          await send(referee, {
            command_type: 'take_tactical_action',
            action: {
              character_id: memberId,
              action: 'attack',
              targets: [attack.target_id],
              weapon_id: attack.weapon_id,
              ammunition_id: attack.ammunition_id,
            },
          });
        } else if (turn?.moves.length) {
          const foe = view.combatants.find((combatant) => combatant.side === 'monsters');
          const from = squareOf(state, memberId);
          const near = (square: readonly number[]) =>
            Math.max(
              Math.abs((foe?.square[0] ?? 0) - (square[0] ?? 0)),
              Math.abs((foe?.square[1] ?? 0) - (square[1] ?? 0)),
            );
          const best = [...turn.moves]
            .filter((move) => move.via[0] === from[0] && move.via[1] === from[1])
            .sort((a, b) => near(a.square) - near(b.square))[0];
          if (best !== undefined) {
            await send(referee, {
              command_type: 'move_combatant',
              character_id: memberId,
              path: [from, best.square],
            });
          }
        }
        state = (await send(referee, { command_type: 'end_tactical_turn', character_id: memberId })).game;
      }
      ended = state;
      expect(ended.mode).not.toBe('tactical');
    }, 60_000);

    it('keeps the battle as it stood before the command that ended it, and drops every stored declaration', async () => {
      const record = await bob.client.getBattleEnd(tableId);
      expect(record).not.toBeNull();
      expect(record?.end_revision).toBe(ended.revision);
      expect(record?.encounter.in_battle).toBe(true);
      expect(record?.encounter.tactical).toBeTruthy();
      expect(record?.party.length).toBe(4);
      expect(await referee.client.getBattleEnd(tableId)).toEqual(record);
      expect(await bob.client.getTactical(tableId)).toBeNull();
      expect(server.server.ctx.db.get('SELECT count(*) AS n FROM tactical_declarations')).toEqual({ n: 0 });
      // The table hears that the battle is over.
      await waitFor(() => bobWs.messages.some((m) => m.type === 'tactical' && m.tactical === null));
    });
  });

  describe('what a player received', () => {
    it('holds no battlefield grid and no referee data, in any frame or response', async () => {
      const texts = [...bobWs.messages.map((message) => JSON.stringify(message)), ...bob.received];
      expect(texts.some((text) => text.includes('"type":"tactical"'))).toBe(true);
      expect(texts.filter((text) => text.includes('"grid"'))).toEqual([]);
      expect(findRefereeData(texts)).toEqual([]);
    });

    it('holds the tactical events that bxapi makes for players, and no others', async () => {
      const types = new Set([
        'battlefield_set',
        'combatant_blocked',
        'combatant_faced',
        'combatant_left',
        'combatant_moved',
        'combatant_placed',
        'tactical_initiative_rolled',
        'tactical_round',
        'tactical_turn',
      ]);
      type Loose = Record<string, unknown>;
      const onlyTactical = (list: readonly Loose[]) =>
        list.filter((event) => types.has(String(event.event_type)));
      const page = await server.server.ctx.bxapi.get<{ events: Loose[] }>(
        `/v1/sessions/${game.session_id}/events`,
        { visibility: 'player', limit: 500, after: 0 },
      );
      const engine = onlyTactical(page.events);
      expect(engine.length).toBeGreaterThan(10);
      const received = onlyTactical(
        bobWs.messages.flatMap((message) =>
          message.type === 'feed' && message.entry.kind === 'game'
            ? (message.entry.events as unknown as Loose[])
            : [],
        ),
      );
      // The one difference is on purpose: the numbers behind a monster's initiative roll stay with the referee, and the
      // copy names the side that won in their place.
      const expected = engine.map((event) => {
        if (event.event_type !== 'tactical_initiative_rolled') return event;
        const entries = (event.entries as Array<Loose>).map((entry) => {
          if (entry.key !== 'party')
            return String(entry.key).startsWith('character-') ? entry : { key: entry.key };
          const rolls = entry.rolls as number[];
          return event.mode === 'side' && rolls.length > 1 ? { ...entry, rolls: rolls.slice(-1) } : entry;
        });
        const total = (key: string) =>
          Number((event.entries as Array<Loose>).find((entry) => entry.key === key)?.total);
        // Without an entry for the monsters, no monster that the party sees rolled, and the copy names no winner.
        if (event.mode !== 'side' || !entries.some((entry) => entry.key === 'monsters'))
          return { ...event, entries };
        const winner = total('party') > total('monsters') ? 'party' : 'monsters';
        return { ...event, entries, winner };
      });
      expect(received).toEqual(expected);
    });
  });
});
