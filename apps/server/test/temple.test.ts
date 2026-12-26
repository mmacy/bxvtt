import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GameEntry, GameState } from '@bxvtt/shared/protocol';
import { findRepoRoot } from '../src/config';
import type { TestServer, TestUser } from './helpers';
import { createCharacter, createTable, createUser, startServer } from './helpers';

/**
 * The temple at a shared table, against the real engine. Flarg, a fighter with 1 hit point, dies to a goblin in
 * the priory, and the party carries his body back to Hollin Ferry. Brenna and Clarence live. bxapi has no
 * recorded example of the purchases osrlib 2.11.0 and later refuse, so these tests make them against bxapi.
 */
describe('buying healing at the temple', () => {
  let server: TestServer;
  let referee: TestUser;
  let alice: TestUser;
  let tableId: string;
  let flargId: string;
  let brennaId: string;

  /** Sends a command that must be accepted. */
  const send = async (user: TestUser, command: Record<string, unknown>) => {
    const result = await user.client.sendCommand(tableId, command as never);
    if (!result.accepted)
      throw new Error(`${String(command.command_type)}: ${JSON.stringify(result.rejections)}`);
    return result;
  };
  const game = async (): Promise<GameState> => alice.client.getGame(tableId);
  /** Sends Alice's command and returns `accepted`, or the refusal's codes and `reason` params. */
  const attempt = async (command: Record<string, unknown>) => {
    const result = await alice.client.sendCommand(tableId, command as never);
    if (result.accepted) return 'accepted';
    return result.rejections.map((r) => [
      r.code,
      (r.params as Record<string, unknown> | undefined)?.reason ?? null,
    ]);
  };
  const purseGp = (state: GameState, id: string) => {
    const member = state.view.party.find((entry) => entry.id === id);
    return (member?.inventory as { purse?: { gp?: number } } | undefined)?.purse?.gp ?? 0;
  };
  const partyGp = (state: GameState) =>
    state.view.party.reduce((sum, member) => sum + purseGp(state, member.id), 0);

  const flargDead = (s: GameState) =>
    s.view.party.find((member) => member.id === flargId)?.conditions.includes('dead') ?? false;

  /** Takes the party into the priory, where one goblin kills Flarg while the party holds, and back to town. */
  const killFlargAndReturn = async () => {
    await send(alice, { command_type: 'enter_dungeon', dungeon_id: 'priory' });
    let state = (
      await send(referee, {
        command_type: 'spawn_monsters',
        template_id: 'goblin',
        count_fixed: 1,
        distance_feet: 0,
      })
    ).game;
    if (state.mode === 'encounter') state = (await send(alice, { command_type: 'engage_battle' })).game;
    for (let round = 0; round < 30 && state.mode === 'battle' && !flargDead(state); round += 1) {
      await referee.client.resolveRound(tableId, true);
      state = await game();
    }
    expect(flargDead(state)).toBe(true);
    expect(state.mode).toBe('battle');
    await send(referee, { command_type: 'end_encounter', outcome: 'departed' });
    await send(referee, {
      command_type: 'place_party',
      location: {
        kind: 'dungeon',
        dungeon_id: 'priory',
        level_number: 1,
        position: [14, 23],
        facing: 'north',
      },
    });
    await send(alice, { command_type: 'travel_to_town' });
    expect((await game()).mode).toBe('town');
  };

  beforeAll(async () => {
    const bell = await readFile(`${findRepoRoot()}/adventures/the-drowned-bell.json`, 'utf8');
    server = await startServer({}, { 'the-drowned-bell.json': bell });
    referee = await createUser(server, 'Rhea');
    alice = await createUser(server, 'Alice');
    tableId = (await createTable(referee, [alice])).id;
    // Seed 106 rolls a 1 on Flarg's hit die, which the standard rules would roll again.
    await referee.client.updateTable(tableId, {
      settings: { auto_resolve: false, ruleset: { hp_reroll_at_first_level: false } },
    });
    const flarg = await createCharacter(alice, 'Flarg', 'fighter', 106);
    const brenna = await createCharacter(alice, 'Brenna', 'fighter', 61);
    const clarence = await createCharacter(alice, 'Clarence', 'cleric', 62);
    for (const character of [flarg, brenna, clarence]) await alice.client.addToRoster(tableId, character.id);
    await referee.client.startGame(tableId, { adventure_id: 'sample:the-drowned-bell', seed: 7 });
    const state = await game();
    flargId = state.view.party.find((member) => member.name === 'Flarg')?.id ?? '';
    brennaId = state.view.party.find((member) => member.name === 'Brenna')?.id ?? '';
    expect(state.view.party.find((member) => member.id === flargId)?.current_hp).toBe(1);
    await killFlargAndReturn();
  }, 120_000);

  afterAll(async () => {
    await server.close();
  });

  it('refuses a cure for a member at full hit points, and takes no coins', async () => {
    const before = await game();
    expect(before.view.town_healing_rejections[brennaId]?.cure_light_wounds).toEqual([
      expect.objectContaining({
        code: 'town.healing.no_effect',
        params: expect.objectContaining({ reason: 'full_hit_points' }),
      }),
    ]);
    // The party can pay, so the refusal is the cure's, not the fee's.
    expect(before.view.town_healing_funds_gp ?? 0).toBeGreaterThanOrEqual(
      before.view.town_healing_prices.cure_light_wounds ?? 0,
    );
    expect(
      await attempt({
        command_type: 'purchase_healing',
        character_id: brennaId,
        service: 'cure_light_wounds',
        caster_level: before.view.town_healing_caster_levels[brennaId]?.cure_light_wounds,
      }),
    ).toEqual([['town.healing.no_effect', 'full_hit_points']]);
    expect(partyGp(await game())).toBe(partyGp(before));
  });

  it("refuses the paralysis cure for a member who isn't paralysed", async () => {
    const view = (await game()).view;
    expect(view.town_healing_mode_names.cure_light_wounds).toEqual({
      heal: expect.any(String),
      cure_paralysis: expect.any(String),
    });
    expect(view.town_healing_mode_rejections[brennaId]?.cure_light_wounds?.cure_paralysis).toEqual([
      expect.objectContaining({ params: expect.objectContaining({ reason: 'not_paralysed' }) }),
    ]);
    expect(
      await attempt({
        command_type: 'purchase_healing',
        character_id: brennaId,
        service: 'cure_light_wounds',
        spell_mode: 'cure_paralysis',
      }),
    ).toEqual([['town.healing.no_effect', 'not_paralysed']]);
  });

  it('records who is dead when the marching order changes, for everyone who reads the story', async () => {
    const order = (await game()).view.party.map((member) => member.id);
    await send(alice, { command_type: 'reorder_party', order });
    for (const user of [alice, referee]) {
      const { entries } = await user.client.getFeed(tableId, { limit: 50 });
      const entry = entries.findLast(
        (one): one is GameEntry =>
          one.kind === 'game' && one.events.some((event) => event.event_type === 'party_reordered'),
      );
      expect(entry?.events).toContainEqual(expect.objectContaining({ order }));
      expect(entry?.dead_members).toEqual([flargId]);
      // No other entry has the field, the one of the death included.
      expect(entries.filter((one) => 'dead_members' in one)).toHaveLength(1);
    }
  });

  it("refuses raise dead that the party's purses can't pay for", async () => {
    const view = (await game()).view;
    const price = view.town_healing_prices.raise_dead ?? 0;
    expect(view.town_healing_funds_gp ?? 0).toBeLessThan(price);
    // The fee isn't part of the rejections: the temple can raise Flarg.
    expect(view.town_healing_rejections[flargId]?.raise_dead).toEqual([]);
    expect(
      await attempt({
        command_type: 'purchase_healing',
        character_id: flargId,
        service: 'raise_dead',
        caster_level: view.town_healing_caster_levels[flargId]?.raise_dead,
      }),
    ).toEqual([['items.purchase.insufficient_funds', null]]);
  });

  it('raises a member dead for two days only at the level the view gives', async () => {
    await send(referee, {
      command_type: 'grant_coins',
      character_id: brennaId,
      coins: { gp: 3000 },
    });
    await send(referee, { command_type: 'advance_time', n: 2, unit: 'day' });
    const view = (await game()).view;
    const level = view.town_healing_caster_levels[flargId]?.raise_dead;
    expect(level).toBeGreaterThan(7);
    // With no level, the engine sends the lowest cleric who can cast raise dead, who can't reach two days back.
    // That's what bxvtt 0.6.0 sent unless the player typed a level.
    expect(
      await attempt({ command_type: 'purchase_healing', character_id: flargId, service: 'raise_dead' }),
    ).toEqual([['town.healing.no_effect', 'caster_level_too_low']]);
    expect(
      await attempt({
        command_type: 'purchase_healing',
        character_id: flargId,
        service: 'raise_dead',
        caster_level: level,
      }),
    ).toBe('accepted');
    const after = await game();
    expect(after.view.party.find((member) => member.id === flargId)?.conditions).not.toContain('dead');
  });

  it('refuses raise dead for a member dead longer than any temple cleric reaches', async () => {
    // Brenna's gold from the last raising is too heavy to walk with, and since osrlib 2.20.0 a party that can't walk
    // can't set out from town (mmacy/osrlib-python#622). The referee holds it while the party goes out, so the
    // refusal below is about the time Flarg has been dead and not the price.
    const left = purseGp(await game(), brennaId);
    if (left > 0)
      await send(referee, { command_type: 'remove_coins', character_id: brennaId, coins: { gp: left } });
    await killFlargAndReturn();
    if (left > 0)
      await send(referee, { command_type: 'grant_coins', character_id: brennaId, coins: { gp: left } });
    // The highest temple cleric reaches 28 days back, and the referee can move the clock up to 28 days at a time.
    await send(referee, { command_type: 'advance_time', n: 28, unit: 'day' });
    await send(referee, { command_type: 'advance_time', n: 28, unit: 'day' });
    const view = (await game()).view;
    expect(view.town_healing_caster_levels[flargId]?.raise_dead).toBeUndefined();
    expect(view.town_healing_rejections[flargId]?.raise_dead).toEqual([
      expect.objectContaining({ params: expect.objectContaining({ reason: 'dead_too_long' }) }),
    ]);
    expect(
      await attempt({
        command_type: 'purchase_healing',
        character_id: flargId,
        service: 'raise_dead',
        caster_level: 14,
      }),
    ).toEqual([['town.healing.no_effect', 'dead_too_long']]);
  }, 120_000);
});
