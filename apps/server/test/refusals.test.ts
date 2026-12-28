import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DeclarationsState, GameState } from '@bxvtt/shared/protocol';
import { isProblem } from '@bxvtt/shared/client';
import { contextFromPlayerView, describeRejection, type ParamMap } from '@bxvtt/shared/text';
import { findRepoRoot } from '../src/config';
import type { TestConnection, TestServer, TestUser } from './helpers';
import {
  connect,
  createCharacter,
  createFromRoll,
  createTable,
  createUser,
  findRefereeData,
  findUnshownCreatureIds,
  received,
  startServer,
  ORDER_HEADERS,
} from './helpers';

/**
 * The battle round preview at a shared table. Tess the thief, Brenna the fighter, and Mira the magic-user meet the
 * two goblins of The Drowned Bell's guardroom, 20 feet away (30 feet before osrlib 2.18.0 capped a keyed encounter's
 * distance at the room's extent). All three stand in the party's front rank, so Tess
 * can't hide until Brenna closes in ahead of her.
 */
describe('previewing the declarations of a battle round', () => {
  let server: TestServer;
  let referee: TestUser;
  let alice: TestUser;
  let tableId: string;
  let aliceWs: TestConnection;
  let game: GameState;
  let commandCalls = 0;
  let previewCalls = 0;
  let previewFails = false;
  /** Makes bxapi's preview answer as an osrlib older than 2.8 does, without `can_hide` and `can_back_stab`. */
  let previewWithoutLists = false;

  beforeAll(async () => {
    const bell = await readFile(`${findRepoRoot()}/adventures/the-drowned-bell.json`, 'utf8');
    server = await startServer({}, { 'the-drowned-bell.json': bell });
    const bxapi = server.server.ctx.bxapi;
    const original = bxapi.request.bind(bxapi);
    bxapi.request = (async (method: string, path: string, options?: Parameters<typeof original>[2]) => {
      if (method === 'POST' && path.endsWith('/commands')) commandCalls += 1;
      if (method === 'POST' && path.endsWith('/battle-round/preview')) {
        previewCalls += 1;
        if (previewFails) throw new Error('bxapi is down');
        if (previewWithoutLists) {
          const result = (await original(method, path, options)) as Record<string, unknown>;
          const { can_hide: _hide, can_back_stab: _backStab, ...older } = result;
          return older;
        }
      }
      return original(method, path, options);
    }) as typeof bxapi.request;
    referee = await createUser(server, 'Rhea');
    alice = await createUser(server, 'Alice');
    tableId = (await createTable(referee, [alice])).id;
    const tess = await createCharacter(alice, 'Tess', 'thief', 60);
    const brenna = await createCharacter(alice, 'Brenna', 'fighter', 61);
    const mira = await createFromRoll(
      alice,
      {
        name: 'Mira',
        class_id: 'magic_user',
        alignment: 'neutral',
        starting_spell_ids: ['magic_missile'],
      },
      12,
    );
    for (const character of [tess, brenna, mira]) await alice.client.addToRoster(tableId, character.id);
    aliceWs = await connect(server, alice, tableId);
    await referee.client.startGame(tableId, { adventure_id: 'sample:the-drowned-bell', seed: 7 });
    await referee.client.updateTable(tableId, { settings: { auto_resolve: false } });
    await alice.client.sendCommand(tableId, { command_type: 'rest', kind: 'night' });
    await alice.client.sendCommand(tableId, {
      command_type: 'prepare_spells',
      character_id: 'character-0003',
      selections: [{ spell_id: 'magic_missile' }],
    });
    await alice.client.sendCommand(tableId, { command_type: 'enter_dungeon', dungeon_id: 'priory' });
    await referee.client.sendCommand(tableId, {
      command_type: 'place_party',
      location: {
        kind: 'dungeon',
        dungeon_id: 'priory',
        level_number: 1,
        position: [14, 21],
        facing: 'north',
      },
    });
    const met = await alice.client.sendCommand(tableId, { command_type: 'move_party', direction: 'north' });
    expect(met.game.mode).toBe('encounter');
    game = (await alice.client.sendCommand(tableId, { command_type: 'engage_battle' })).game;
    expect(game.mode).toBe('battle');
    expect(game.view.encounter?.declarers).toEqual(['character-0001', 'character-0002', 'character-0003']);
    expect(game.view.encounter?.can_hide).toEqual([]);
  });

  afterAll(async () => {
    aliceWs.close();
    await server.close();
  });

  const group = () => game.view.encounter?.groups[0]?.id ?? '';
  const codes = (state: DeclarationsState | null) =>
    (state?.refusals ?? []).map((refusal) => [refusal.member_id, refusal.code]);

  it('stores a declaration the session would refuse, and names the member and the reason at once', async () => {
    const before = commandCalls;
    const state = await alice.client.declare(tableId, 'character-0001', { action: 'hide' });
    expect(state.preview_unavailable).toBe(false);
    expect(state.declared).toEqual(['character-0001']);
    expect(state.declarations['character-0001']).toMatchObject({ action: 'hide' });
    expect(codes(state)).toEqual([['character-0001', 'battle.declaration.hide_in_front_rank']]);
    // The preview judges a hide where everyone would stand, so Tess can't hide from the front rank.
    expect(state.projection?.can_hide).toEqual([]);
    expect(state.projection?.advance_feet).toEqual({
      'character-0001': 0,
      'character-0002': 0,
      'character-0003': 0,
    });
    // The push to everyone at the table carries the same refusal, and the preview ran nothing.
    const pushed = await received(
      aliceWs,
      'declarations',
      (message) => (message.declarations?.refusals.length ?? 0) > 0,
    );
    expect(codes(pushed.declarations)).toEqual(codes(state));
    expect(commandCalls).toBe(before);
    expect((await alice.client.getGame(tableId)).revision).toBe(game.revision);
  });

  it("clears the refusal when another member's declared move makes the declaration work", async () => {
    const state = await alice.client.declare(tableId, 'character-0002', {
      action: 'attack',
      move: 'close',
      target_group_id: group(),
    });
    expect(state.refusals).toEqual([]);
    expect(state.projection?.advance_feet['character-0002']).toBe(15);
    expect(state.projection?.front_rank[group()]).toEqual(['character-0002']);
    // The preview's ranks pass through, so the board can stand each planned portrait in its rank (spec 217, K-12).
    expect(state.projection?.ranks?.[0]).toContain('character-0002');
    expect(state.projection?.ranks?.flat().sort()).toEqual([
      'character-0001',
      'character-0002',
      'character-0003',
    ]);
    // Brenna's close puts Tess behind the front rank, so the preview offers her a hide that the encounter view
    // doesn't list yet.
    expect(state.projection?.can_hide).toEqual(['character-0001']);
    expect(game.view.encounter?.can_hide).toEqual([]);
    expect(Array.isArray(state.projection?.can_back_stab)).toBe(true);
  });

  it('reads the same state twice with one preview', async () => {
    const before = previewCalls;
    await alice.client.getDeclarations(tableId);
    await alice.client.getDeclarations(tableId);
    expect(previewCalls).toBe(before);
  });

  it('judges candidates at each target beside the stored declarations, and stores nothing', async () => {
    const commands = commandCalls;
    const goblins = (game.view.encounter?.groups[0]?.members ?? []).map((m) => m.id);
    expect(goblins.length).toBeGreaterThan(0);
    const result = await alice.client.previewCandidates(tableId, [
      // Mira stands 20 feet from the goblins. The session says how she would attack from there.
      {
        member_id: 'character-0003',
        declaration: { action: 'attack' },
        target_field: 'target_group_id',
        target_ids: [group()],
      },
      {
        member_id: 'character-0003',
        declaration: { action: 'cast', spell_id: 'magic_missile', spell_mode: 'missiles' },
        target_field: 'targets',
        target_ids: goblins,
      },
    ]);
    expect(result.revision).toBe(game.revision);
    expect(result.unavailable).toBe(false);
    const [attack, cast] = result.judgements;
    expect(Object.keys(attack?.rejections ?? {})).toEqual([group()]);
    expect(['melee', 'missile']).toContain(attack?.attack_kinds[group()]);
    for (const id of goblins) expect(cast?.rejections[id]).toEqual([]);
    const state = await alice.client.getDeclarations(tableId);
    expect(state?.declared).toEqual(['character-0001', 'character-0002']);
    expect(commandCalls).toBe(commands);
  });

  it('judges a candidate for a member who has declared in place of their declaration', async () => {
    // Tess's saved hide works only because Brenna closes in. A close and attack for Brenna is judged in place of
    // her own close, so it works too.
    const result = await alice.client.previewCandidates(tableId, [
      {
        member_id: 'character-0002',
        declaration: { action: 'attack', move: 'close' },
        target_field: 'target_group_id',
        target_ids: [group()],
      },
    ]);
    expect(result.judgements[0]?.rejections[group()]).toEqual([]);
    expect(result.judgements[0]?.attack_kinds[group()]).toBe('melee');
  });

  it("checks a declaration in the whole plan, and refuses one that makes another member's saved declaration fail", async () => {
    const commands = commandCalls;
    // Tess's saved hide works only because Brenna's saved close and attack takes her place in the front rank. A
    // hold for Brenna would leave Tess in front, so the plan refuses the hide. bxapi's candidate judgement accepts
    // the hold, because it reports only Brenna's own rejections (mmacy/osrlib-python#424).
    const judged = await alice.client.previewCandidates(tableId, [
      {
        member_id: 'character-0002',
        declaration: { action: 'move', move: 'close' },
        target_field: 'target_group_id',
        target_ids: [group()],
      },
    ]);
    expect(judged.judgements[0]?.rejections[group()]).toBeDefined();
    // Still true on osrlib 2.17.0: the judgement of Brenna's hold names no rejection, though the plan with it refuses
    // Tess's hide. The check below asks the plan.
    const held = await alice.client.previewCandidates(tableId, [
      {
        member_id: 'character-0002',
        declaration: { action: 'hold' },
        target_field: 'target_group_id',
        target_ids: [group()],
      },
    ]);
    expect(held.judgements[0]?.rejections[group()]).toEqual([]);
    const hold = await alice.client.checkDeclaration(tableId, 'character-0002', { action: 'hold' });
    // Only another member's declaration fails, so the check names no reason of the hold's own.
    expect(hold).toEqual({ revision: game.revision, accepted: false, unavailable: false, rejections: [] });
    // A declaration the session refuses itself comes back with bxapi's reasons, as saving it would show them.
    const unarmed = await alice.client.checkDeclaration(tableId, 'character-0003', {
      action: 'attack',
      weapon_id: 'item-9999',
      target_group_id: group(),
    });
    expect(unarmed.accepted).toBe(false);
    expect(unarmed.rejections?.map((r) => r.code)).toContain('battle.declaration.weapon_not_wielded');
    const close = await alice.client.checkDeclaration(tableId, 'character-0002', {
      action: 'attack',
      move: 'close',
      target_group_id: group(),
    });
    expect(close.accepted).toBe(true);
    // Mira's hold breaks nothing, and a member who can't act is never accepted.
    expect(
      (await alice.client.checkDeclaration(tableId, 'character-0003', { action: 'hold' })).accepted,
    ).toBe(true);
    expect(
      (await alice.client.checkDeclaration(tableId, 'character-0099', { action: 'hold' })).accepted,
    ).toBe(false);
    const state = await alice.client.getDeclarations(tableId);
    expect(state?.declarations['character-0002']).toMatchObject({ action: 'attack', move: 'close' });
    expect(commandCalls).toBe(commands);
    previewFails = true;
    try {
      const down = await alice.client.checkDeclaration(tableId, 'character-0003', { action: 'hold' });
      expect(down).toEqual({ revision: game.revision, accepted: false, unavailable: true, rejections: [] });
    } finally {
      previewFails = false;
    }
  });

  it("leaves out a candidate for a member who can't act, without failing the request", async () => {
    const result = await alice.client.previewCandidates(tableId, [
      {
        member_id: 'character-0099',
        declaration: { action: 'attack' },
        target_field: 'target_group_id',
        target_ids: [group()],
      },
    ]);
    expect(result).toEqual({ revision: game.revision, judgements: [null], unavailable: false });
  });

  it('refuses a fighting withdrawal as a candidate, and a request over the limits', async () => {
    const withdrawal = alice.client.previewCandidates(tableId, [
      {
        member_id: 'character-0003',
        declaration: { action: 'move', move: 'fighting_withdrawal' },
        target_field: 'target_group_id',
        target_ids: [group()],
      },
    ]);
    await expect(withdrawal).rejects.toSatisfy((error) => isProblem(error, 'validation_error'));
    const many = Array.from({ length: 65 }, () => ({
      member_id: 'character-0003',
      declaration: { action: 'hold' as const },
      target_field: 'targets' as const,
      target_ids: [],
    }));
    await expect(alice.client.previewCandidates(tableId, many)).rejects.toSatisfy((error) =>
      isProblem(error, 'validation_error'),
    );
    // At bxapi's limits, 64 candidates with 256 target IDs between them, bxapi judges every one in one request.
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `monster-${String(i + 1000)}`);
    const atLimit = Array.from({ length: 64 }, (_, i) => ({
      member_id: 'character-0003',
      declaration: { action: 'cast' as const, spell_id: 'magic_missile', spell_mode: 'missiles' },
      target_field: 'targets' as const,
      // The IDs name nothing, so the server drops them all for a player. The referee's request carries them.
      target_ids: ids(4).map((id) => `${id}-${i}`),
    }));
    const calls = previewCalls;
    const judged = await referee.client.previewCandidates(tableId, atLimit);
    expect(previewCalls - calls).toBe(1);
    expect(judged.unavailable).toBe(false);
    expect(judged.judgements.every((j) => Object.keys(j?.rejections ?? {}).length === 4)).toBe(true);
    const overTargets = atLimit.map((c, i) =>
      i === 0 ? { ...c, target_ids: [...c.target_ids, 'one-more'] } : c,
    );
    await expect(referee.client.previewCandidates(tableId, overTargets)).rejects.toSatisfy((error) =>
      isProblem(error, 'validation_error'),
    );
  });

  it('answers a player only for the targets the player view lists', async () => {
    const shown = new Set(
      (game.view.encounter?.groups ?? []).flatMap((g) => [g.id, ...g.members.map((m) => m.id)]),
    );
    const refereeState = await referee.client.getRefereeState(tableId);
    const hidden = [
      ...refereeState.monsters.map((monster) => monster.id).filter((id) => !shown.has(id)),
      'monster-0099',
    ];
    const goblin = game.view.encounter?.groups[0]?.members[0]?.id ?? '';
    const candidate = {
      member_id: 'character-0003',
      declaration: { action: 'cast' as const, spell_id: 'magic_missile', spell_mode: 'missiles' },
      target_field: 'targets' as const,
      target_ids: [goblin, ...hidden],
    };
    const response = await fetch(`${server.url}/api/tables/${tableId}/game/declarations/preview`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${alice.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ candidates: [candidate] }),
    });
    expect(response.status).toBe(200);
    const text = await response.text();
    for (const id of hidden) expect(text).not.toContain(`"${id}"`);
    expect(findRefereeData([text])).toEqual([]);
    const forPlayer = JSON.parse(text) as Awaited<ReturnType<typeof alice.client.previewCandidates>>;
    expect(Object.keys(forPlayer.judgements[0]?.rejections ?? {})).toEqual([goblin]);
    // The referee may name any ID.
    const forReferee = await referee.client.previewCandidates(tableId, [candidate]);
    expect(Object.keys(forReferee.judgements[0]?.rejections ?? {})).toEqual(candidate.target_ids);
  });

  it("refuses a player a candidate for a member in another player's seat", async () => {
    const bob = await createUser(server, 'Bob');
    const code = (await referee.client.getTable(tableId)).invite_code;
    if (code === undefined) throw new Error('The referee reads no invite code.');
    await bob.client.joinTable(code);
    const candidate = {
      member_id: 'character-0003',
      declaration: { action: 'attack' as const },
      target_field: 'target_group_id' as const,
      target_ids: [group()],
    };
    await expect(bob.client.previewCandidates(tableId, [candidate])).rejects.toSatisfy((error) =>
      isProblem(error, 'forbidden'),
    );
    // The plan check answers only for a member in the caller's seat too.
    await expect(
      bob.client.checkDeclaration(tableId, 'character-0003', { action: 'hold' }),
    ).rejects.toSatisfy((error) => isProblem(error, 'forbidden'));
  });

  it('checks a withdrawal in the whole plan, and refuses a malformed check before it asks bxapi', async () => {
    const calls = previewCalls;
    const check = (body: unknown) =>
      fetch(`${server.url}/api/tables/${tableId}/game/declarations/check`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${alice.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    for (const body of [
      { member_id: 'character-0003', declaration: { action: 'dance' } },
      { member_id: 'character-0003' },
      { member_id: 'character-0003', declaration: { action: 'hold' }, extra: true },
    ]) {
      const response = await check(body);
      expect(response.status).toBe(422);
      expect(((await response.json()) as { code?: string }).code).toBe('validation_error');
    }
    expect(previewCalls).toBe(calls);
    // A withdrawal has no target, so the plan check, not the candidate preview, is where it gets judged.
    const withdrawal = await alice.client.checkDeclaration(tableId, 'character-0003', {
      action: 'move',
      move: 'fighting_withdrawal',
    });
    expect(withdrawal.unavailable).toBe(false);
    expect(typeof withdrawal.accepted).toBe('boolean');
    // A character_id in the body never redirects the check to another member.
    const other = await alice.client.checkDeclaration(tableId, 'character-0003', {
      character_id: 'character-0001',
      action: 'hold',
    });
    expect(other.accepted).toBe(true);
  });

  it('answers nobody outside the table', async () => {
    const outsider = await createUser(server, 'Olive');
    const candidate = {
      member_id: 'character-0003',
      declaration: { action: 'attack' as const },
      target_field: 'target_group_id' as const,
      target_ids: [group()],
    };
    await expect(outsider.client.previewCandidates(tableId, [candidate])).rejects.toSatisfy((error) =>
      isProblem(error, 'not_found'),
    );
  });

  it('says the preview is unavailable when bxapi fails, and judges nothing', async () => {
    previewFails = true;
    try {
      const result = await alice.client.previewCandidates(tableId, [
        {
          member_id: 'character-0003',
          declaration: { action: 'attack' },
          target_field: 'target_group_id',
          target_ids: [group()],
        },
      ]);
      expect(result).toEqual({ revision: game.revision, judgements: [null], unavailable: true });
    } finally {
      previewFails = false;
    }
  });

  it("shows a player the same preview rejection as the referee for a creature the player view doesn't list", async () => {
    const forReferee = await referee.client.declare(tableId, 'character-0003', {
      action: 'cast',
      spell_id: 'magic_missile',
      spell_mode: 'missiles',
      targets: ['monster-0099'],
    });
    expect(forReferee.refusals).toEqual([
      expect.objectContaining({
        member_id: 'character-0003',
        params: expect.objectContaining({ target: 'monster-0099' }),
      }),
    ]);
    // The party plans together, so a player reads the referee's declaration and bxapi's refusal as they are.
    // osrlib 2.8 refuses an ID the party can't see as it refuses one that doesn't exist, so neither tells a
    // player anything.
    const forPlayer = await alice.client.getDeclarations(tableId);
    expect(forPlayer?.refusals).toEqual(forReferee.refusals);
    const refusal = forPlayer?.refusals[0];
    expect(refusal?.code).toBe('magic.cast.unknown_target');
    const text = describeRejection(
      { code: refusal?.code ?? '', params: refusal?.params as ParamMap },
      contextFromPlayerView(game.view),
    );
    expect(text).not.toMatch(/null|monster-/i);
    expect(forPlayer?.declarations['character-0003']?.targets).toEqual(['monster-0099']);
  });

  it('names the refused member from params.character when a round is resolved anyway, with one bxapi call', async () => {
    const before = commandCalls;
    const result = await alice.client.resolveRound(tableId);
    expect(result.accepted).toBe(false);
    expect(result.game.revision).toBe(game.revision);
    expect(commandCalls - before).toBe(1);
    expect(result.declarations.refusals.map((refusal) => refusal.member_id)).toEqual(['character-0003']);
  });

  it('waits to resolve on its own while the preview refuses a declaration, and resolves once it is clean', async () => {
    await referee.client.updateTable(tableId, { settings: { auto_resolve: true } });
    expect((await alice.client.getGame(tableId)).revision).toBe(game.revision);
    const before = commandCalls;
    await alice.client.declare(tableId, 'character-0003', { action: 'hold' });
    expect(commandCalls - before).toBe(1);
    const after = await alice.client.getGame(tableId);
    expect(after.revision).toBeGreaterThan(game.revision);
    game = after;
  });

  it('keeps the declarations state when the preview fails', async () => {
    if (game.mode !== 'battle')
      throw new Error('The battle ended in one round, so this test needs a new seed.');
    await referee.client.updateTable(tableId, { settings: { auto_resolve: false } });
    previewFails = true;
    try {
      const state = await alice.client.declare(tableId, 'character-0001', { action: 'hold' });
      expect(state.declared).toEqual(['character-0001']);
      expect(state.refusals).toEqual([]);
      expect(state.projection).toBeNull();
      // The state says the declarations went unchecked, so the board doesn't read "no problems" into it.
      expect(state.preview_unavailable).toBe(true);
    } finally {
      previewFails = false;
    }
  });

  it('treats a preview without the hide and back-stab lists as a failed preview', async () => {
    previewWithoutLists = true;
    try {
      const state = await alice.client.declare(tableId, 'character-0002', { action: 'hold' });
      expect(state.declared).toEqual(['character-0001', 'character-0002']);
      expect(state.projection).toBeNull();
      expect(state.preview_unavailable).toBe(true);
    } finally {
      previewWithoutLists = false;
    }
  });

  it('stores and sends only the fields bxapi defines, so a note in a declaration reaches nobody', async () => {
    const secret = 'the chief is invisible behind the altar';
    const declare = async (user: TestUser, memberId: string) => {
      const response = await fetch(`${server.url}/api/tables/${tableId}/game/declarations/${memberId}`, {
        method: 'PUT',
        headers: {
          ...ORDER_HEADERS,
          Authorization: `Bearer ${user.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          declaration: { action: 'hold', note: secret, extra: { note: secret } },
          game_number: server.server.ctx.tables.gameNumber(tableId),
        }),
      });
      expect(response.status).toBe(200);
      return response.text();
    };
    // The referee's own answer drops the note too, so nothing stores it.
    expect(await declare(referee, 'character-0003')).not.toContain(secret);
    expect(await declare(alice, 'character-0002')).not.toContain(secret);
    // A row stored before the server dropped unknown fields loses them when the server reads it.
    server.server.ctx.db.run(
      "UPDATE declarations SET declaration_json = json_set(declaration_json, '$.note', ?) WHERE table_id = ? AND member_id = ?",
      secret,
      tableId,
      'character-0001',
    );
    const read = await alice.client.getDeclarations(tableId);
    expect(read?.declarations['character-0001']).toMatchObject({ action: 'hold' });
    const fresh = await connect(server, alice, tableId);
    try {
      // The snapshot carries the declarations, with the row the server read.
      expect(JSON.stringify(fresh.messages)).toContain('"declarations":{');
      const texts = [
        ...alice.received,
        ...referee.received,
        ...aliceWs.messages.map((message) => JSON.stringify(message)),
        ...fresh.messages.map((message) => JSON.stringify(message)),
      ];
      expect(texts.filter((text) => text.includes(secret))).toEqual([]);
      expect(texts.some((text) => text.includes('"note"'))).toBe(false);
    } finally {
      fresh.close();
    }
    await referee.client.clearDeclaration(tableId, 'character-0003');
  });

  it('never sends the player a creature ID before the player view showed it, or any referee data', async () => {
    const refereeState = await referee.client.getRefereeState(tableId);
    const ids = refereeState.monsters.map((monster) => monster.id);
    expect(ids.length).toBeGreaterThan(0);
    expect(findUnshownCreatureIds(alice.received, ids)).toEqual([]);
    expect(
      findUnshownCreatureIds(
        aliceWs.messages.map((message) => JSON.stringify(message)),
        ids,
      ),
    ).toEqual([]);
    const texts = [...alice.received, ...aliceWs.messages.map((message) => JSON.stringify(message))];
    expect(findRefereeData(texts)).toEqual([]);
  });
});
