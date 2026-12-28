// The Toll and The Second Ram, played alone and in both orders on the Kingsway.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { KINGSWAY, WETHERCOTE } from '../src/kingsway.mjs';

const baseUrl = process.env.BXAPI_URL ?? 'http://127.0.0.1:8651';
const TOLL = JSON.parse(readFileSync(new URL('../the-toll-bridge.json', import.meta.url), 'utf8'));
const RAM = JSON.parse(readFileSync(new URL('../the-second-ram.json', import.meta.url), 'utf8'));
// The copy that other tests play. It plays from the town in `payload.town`.
const PLAIN_TOLL = JSON.parse(
  readFileSync(
    new URL('../../apps/server/test/fixtures/toll-without-map.adventure.json', import.meta.url),
    'utf8',
  ),
);
const RULESET = { referee: 'absent', combat_mode: 'abstract', individual_initiative: true };

// The road from home, and the way round the Gibbet by the fell.
const ROAD_OUT = ['southeast', 'northeast', 'southeast', 'northeast', 'southeast'];
const ROAD_HOME = ['northwest', 'southwest', 'northwest', 'southwest', 'northwest'];
const FELL_OUT = ['southeast', 'northeast', 'northeast', 'southeast'];

const KITS = [
  ['Fen', 'fighter', ['sword', 'chainmail', 'shield'], 109],
  ['Odo', 'cleric', ['mace', 'chainmail', 'shield'], 63],
  ['Tam', 'thief', ['sword', 'leather'], 19],
  ['Bru', 'dwarf', ['war_hammer', 'chainmail', 'shield'], 5],
];

async function call(method, path, body) {
  const response = await fetch(new URL(path, baseUrl), {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path} returned ${response.status}: ${text}`);
  return text ? JSON.parse(text) : null;
}

/** A party of four that has food and water for two weeks. Give `hitPoints` for one that survives any fight on the map. */
async function partyDocument(hitPoints) {
  const meta = await call('GET', '/v1/meta');
  const characters = [];
  for (const [name, class_id, equip_item_ids, seed] of KITS) {
    const purchases = [...equip_item_ids, 'rations_standard', 'rations_standard', 'waterskin'];
    const { character } = await call('POST', '/v1/generate/character', {
      ...{ name, class_id, alignment: 'lawful', equip_item_ids, seed },
      purchases: purchases.map((item_id) => ({ item_id })),
    });
    if (hitPoints) Object.assign(character, { level: 8, max_hp: hitPoints, current_hp: hitPoints });
    characters.push(character);
  }
  return {
    kind: 'party',
    schema_version: meta.schema_version,
    engine_version: meta.engine_version,
    payload: { characters },
  };
}

/** One game. `events` has every event since the last call of `since`. */
class Game {
  constructor(id) {
    this.path = `/v1/sessions/${id}`;
    this.events = [];
  }

  async send(command) {
    const outcome = await call('POST', `${this.path}/commands?include=view&visibility=referee`, command);
    expect(outcome.accepted, `${command.command_type}: ${JSON.stringify(outcome.rejections)}`).toBe(true);
    this.view = outcome.view;
    this.events.push(...outcome.events);
    return outcome;
  }

  async refresh() {
    this.view = await call('GET', `${this.path}/view`);
    return this;
  }

  since() {
    return this.events.splice(0);
  }

  get mode() {
    return this.view.mode;
  }

  objective(id) {
    return this.view.quests.flatMap((quest) => quest.objectives).find((objective) => objective.id === id);
  }

  quest(id) {
    return this.view.quests.find((quest) => quest.id === id);
  }

  /** Fight by range until the battle ends. The party stands where it is, and strikes what comes to its front rank. */
  async fight() {
    if (this.mode === 'encounter') await this.send({ command_type: 'engage_battle' });
    for (let round = 0; this.mode === 'battle' && round < 80; round += 1) {
      const { groups, declarers } = this.view.encounter;
      const declarations = declarers.map((character_id) => {
        const target = groups.find((group) => group.count > 0 && group.front_rank.includes(character_id));
        return target
          ? { character_id, action: 'attack', target_group_id: target.id }
          : { character_id, action: 'hold' };
      });
      await this.send({ command_type: 'resolve_battle_round', declarations });
    }
    expect(['battle', 'game_over']).not.toContain(this.mode);
  }

  /** Let a round of a battle on a grid go by, with everyone in the party standing still. */
  async standStill() {
    const field = () => this.view.encounter?.tactical;
    if (!field().round_open) await this.send({ command_type: 'declare_tactical_round', declarations: [] });
    while (field()?.round_open)
      await this.send({ command_type: 'end_tactical_turn', character_id: field().acting[0] });
    expect(this.mode).toBe('tactical');
  }

  /** March these ways, and camp when the day's march is spent. Leave a calm group alone, and fight the rest. */
  async march(directions) {
    if (this.mode === 'town') await this.send({ command_type: 'set_out' });
    for (const direction of directions) {
      const start = this.view.travel.at;
      while (this.view.travel?.at === start) {
        const move = this.view.travel.moves.find((entry) => entry.direction === direction);
        const spent = move.rejections.some(({ code }) => code === 'travel.day.spent');
        const kind = this.view.travel.day.rest_owed ? 'day' : 'night';
        await this.send(spent ? { command_type: 'rest', kind } : { command_type: 'travel', direction });
        const calm = ['indifferent', 'friendly'].includes(this.view.encounter?.stance);
        if (this.mode === 'encounter' && calm) await this.send({ command_type: 'part_ways' });
        else await this.fight();
      }
    }
  }

  async walk(direction, steps = 1) {
    for (let i = 0; i < steps; i += 1) {
      await this.send({ command_type: 'move_party', direction });
      if (this.mode === 'encounter' && ['indifferent', 'friendly'].includes(this.view.encounter.stance))
        await this.send({ command_type: 'part_ways' });
      else await this.fight();
    }
  }

  async throughDoor(direction, steps = 1) {
    await this.send({ command_type: 'open_door', direction });
    await this.walk(direction, steps);
  }

  /** Choose the action the player sees, with the handles from the player view. */
  async use(label) {
    for (const feature of this.view.explored[0].features) {
      const use = feature.uses.find((entry) => entry.label === label);
      if (use) return this.send({ command_type: 'use_feature', feature_id: feature.id, use_id: use.id });
    }
    throw new Error(`No action named ${label}`);
  }

  /** The referee puts the party on a cell of the bridge, and the party takes one step and fights what is there. */
  async storm(position, step) {
    const location = { kind: 'dungeon', dungeon_id: 'bridge', level_number: 1, position, facing: 'north' };
    await this.send({ command_type: 'place_party', location });
    await this.send(step);
    await this.fight();
  }

  /** Climb the ladder to the captain's loft, and beat Mag Corrie and her bodyguard. */
  beatMag() {
    return this.storm([12, 4], { command_type: 'use_stairs' });
  }

  /** Walk through the open door into the east gatehouse, where somebody kicks the winch loose. */
  raiseGate() {
    return this.storm([19, 6], { command_type: 'move_party', direction: 'east' });
  }

  /** Walk off the bridge by its west end. */
  async leaveBridge() {
    const location = {
      kind: 'dungeon',
      dungeon_id: 'bridge',
      level_number: 1,
      position: [1, 6],
      facing: 'west',
    };
    await this.send({ command_type: 'place_party', location });
    await this.send({ command_type: 'leave_dungeon' });
  }
}

/** Play a document, and delete everything the play created. */
async function play(run, { seed = 1, document = TOLL, hitPoints = 600, ruleset = {} } = {}) {
  const uploaded = await call('POST', '/v1/adventures', document);
  const sessions = [];
  const open = async (session) => {
    sessions.push(session.id);
    return new Game(session.id).refresh();
  };
  try {
    const party_document = await partyDocument(hitPoints);
    const start = { adventure_id: uploaded.id, party_document, seed, ruleset: { ...RULESET, ...ruleset } };
    await run(await open(await call('POST', '/v1/sessions', start)), {
      /** Play on from this point in a second game, and leave the first as it is. */
      branch: async (game) => {
        const save = await call('POST', `${game.path}/saves`, {});
        try {
          return await open(await call('POST', `/v1/saves/${save.id}/restore`, {}));
        } finally {
          await call('DELETE', `/v1/saves/${save.id}`);
        }
      },
    });
  } finally {
    for (const id of sessions) await call('DELETE', `/v1/sessions/${id}`);
    await call('DELETE', `/v1/adventures/${uploaded.id}`);
  }
}

const codes = (events) => events.map((event) => event.code);
const fired = (events, id) =>
  events.filter((event) => event.event_type === 'trigger_fired' && event.trigger_id === id);
const purse = (view) => view.party.map((member) => member.inventory.purse.gp);

const states = (game) =>
  Object.fromEntries(
    ['beat_mag_corrie', 'raise_portcullis', 'bring_word_home'].map((id) => [id, game.objective(id)?.state]),
  );

describe('the Toll without a map', () => {
  it('is the Toll in everything but the map and the way home', () => {
    const { setting, placement, ...rest } = structuredClone(TOLL.payload);
    expect([setting.id, placement.town]).toEqual(['kingsway', 'wethercote']);
    rest.triggers = rest.triggers.filter(({ id }) => id !== 'gibbet_watch');
    const quest = rest.quests.find(({ id }) => id === 'open_the_kingsway');
    expect(quest.objectives.pop().id).toBe('bring_word_home');
    expect(PLAIN_TOLL).toEqual({ ...TOLL, payload: rest });
  });

  it.each([
    ['the gate goes up', 'beatMag', 'raiseGate'],
    ['Mag Corrie is beaten', 'raiseGate', 'beatMag'],
  ])('is won at the bridge when %s second', async (_name, first, second) => {
    const run = async (game) => {
      await game.send({ command_type: 'enter_dungeon', dungeon_id: 'bridge' });
      await game[first]();
      expect(game.mode).toBe('exploring');
      expect(game.quest('open_the_kingsway').status).toBe('active');
      const before = purse(game.view);
      await game[second]();
      expect(game.mode).toBe('victory');
      expect(purse(game.view)).toEqual(before.map((gold) => gold + 25));
    };
    await play(run, { document: PLAIN_TOLL });
  });
});

describe('the towns of the Kingsway', () => {
  it('leaves Wethercote as it is without a map', async () => {
    const seen = [];
    for (const document of [TOLL, PLAIN_TOLL]) {
      const look = async (game) => {
        await game.send({ command_type: 'seek_retainers' });
        const town = Object.fromEntries(Object.entries(game.view).filter(([key]) => key.startsWith('town_')));
        seen.push(town);
      };
      await play(look, { document, seed: 3 });
    }
    const [mapped, plain] = seen;
    expect(mapped.town_enter_dungeon_rejections.map(({ code }) => code)).toEqual(['travel.map.use_road']);
    expect(plain.town_enter_dungeon_rejections).toEqual([]);
    expect(mapped.town_applicants.map(({ name }) => name)).toEqual(
      expect.arrayContaining(['Wilf Garth', 'Hester Lorne']),
    );
    // A feature's id is made from where it is, so the two differ.
    const text = ({ town_features }) =>
      town_features.map(({ description, uses }) => [description, uses.map(({ label }) => label)]);
    expect(text(mapped)).toEqual(text(plain));
    for (const town of seen) {
      delete town.town_features;
      delete town.town_enter_dungeon_rejections;
    }
    expect(mapped).toEqual(plain);
  });

  it('warns of the Gibbet in Wethercote, on every visit until Mag Corrie is beaten', async () => {
    await play(async (game) => {
      const ask = async () => {
        const [miller] = game.view.town_features;
        expect(miller.uses.map(({ label }) => label)).toEqual(['Hear the miller out']);
        game.since();
        await game.send({ command_type: 'use_feature', feature_id: miller.id, use_id: miller.uses[0].id });
        return game.since().find(({ event_type }) => event_type === 'feature_used').narrative;
      };
      const warning =
        /The shepherds leave the road before the Gibbet and go north over the fell\. They've seen armed men in the heather, with wolves at their heels\."$/;
      expect(await ask()).toMatch(warning);
      await game.march(['southeast', 'northwest']);
      await game.send({ command_type: 'enter_town' });
      expect(game.view.town_name).toBe('Wethercote');
      expect(await ask()).toMatch(warning);
      await game.send({ command_type: 'set_flag', key: 'bridge.captain', value: 'beaten' });
      expect(await ask()).toMatch(/as if it were honest trade\."$/);
    });
  });

  it('gives Staddon a town of its own, where the bridge is spoken of', async () => {
    await play(async (game) => {
      const home = game.view;
      await game.march(FELL_OUT);
      await game.march(['southeast']);
      await game.send({ command_type: 'enter_town' });
      expect(game.view.town_name).toBe('Staddon');
      expect(game.view.town_description).not.toBe(home.town_description);
      expect(game.view.town_service_kinds).toEqual(['outfitter', 'money_changer', 'hiring_hall']);
      const [jennet] = game.view.town_features;
      game.since();
      await game.send({ command_type: 'use_feature', feature_id: jennet.id, use_id: jennet.uses[0].id });
      expect(game.since().find(({ event_type }) => event_type === 'feature_used').narrative).toMatch(
        /ladder/,
      );
    });
  });
});

describe('the end of The Toll on the map', () => {
  it('comes in Wethercote, once Mag Corrie is beaten and the gate is up', async () => {
    await play(async (game, { branch }) => {
      await game.march(FELL_OUT);
      await game.send({ command_type: 'enter_dungeon', dungeon_id: 'bridge' });

      // Home too soon: with nothing done, with only the captain beaten, and with only the gate up.
      for (const deeds of [[], ['beatMag'], ['raiseGate']]) {
        const early = await branch(game);
        for (const deed of deeds) await early[deed]();
        await early.leaveBridge();
        await early.march(ROAD_HOME.slice(1));
        await early.send({ command_type: 'enter_town' });
        expect(early.mode).toBe('town');
        expect(states(early)).toEqual({
          beat_mag_corrie: deeds.includes('beatMag') ? 'complete' : 'incomplete',
          raise_portcullis: deeds.includes('raiseGate') ? 'complete' : 'incomplete',
          bring_word_home: 'incomplete',
        });
      }

      await game.beatMag();
      await game.raiseGate();
      await game.leaveBridge();
      await game.march(['southeast']);
      await game.send({ command_type: 'enter_town' });
      expect(game.view.town_name).toBe('Staddon');
      expect(game.view.town_description).toMatch(/gate stands open/);
      expect(game.view.expedition_open).toBe(false);
      expect(game.quest('open_the_kingsway').status).toBe('active');
      expect(states(game).bring_word_home).toBe('incomplete');

      const before = purse(game.view);
      game.since();
      await game.march(ROAD_HOME);
      await game.send({ command_type: 'enter_town' });
      expect(game.mode).toBe('victory');
      expect(codes(game.events).filter((code) => code === 'session.quest.completed')).toHaveLength(1);
      expect(purse(game.view)).toEqual(before.map((gold) => gold + 25));
      // The reward is an award of its own, beside what the party earned on the way home.
      const awards = game.events.filter((event) => event.event_type === 'xp_awarded' && event.award === 150);
      expect(awards.map(({ character_id }) => character_id)).toEqual(game.view.party.map(({ id }) => id));
    });
  });
});

describe('the road over the Kingsway', () => {
  it('is walked both ways with no referee, and the Gibbet is watched once', async () => {
    await play(async (game) => {
      await game.march(ROAD_OUT.slice(0, 2));
      expect(fired(game.since(), 'gibbet_watch')).toHaveLength(0);
      await game.march([ROAD_OUT[2]]);
      expect(game.view.travel.at).toBe('0403');
      const events = game.since();
      expect(fired(events, 'gibbet_watch')).toHaveLength(1);
      expect(game.view.journal.at(-1).text).toMatch(/^The heather below the Gibbet shakes/);
      await game.march(ROAD_OUT.slice(3));
      await game.send({ command_type: 'enter_town' });
      expect(game.view.town_name).toBe('Staddon');
      await game.march(ROAD_HOME);
      await game.send({ command_type: 'enter_town' });
      expect(game.view.town_name).toBe('Wethercote');
      expect(fired(game.since(), 'gibbet_watch')).toHaveLength(0);
    });
  });

  it('starts the fight at the Gibbet by range, and moves it onto a field where the wolves arrive late', async () => {
    const run = async (game) => {
      await game.send({ command_type: 'set_out' });
      for (const direction of ROAD_OUT.slice(0, 3)) await game.send({ command_type: 'travel', direction });
      expect(game.mode).toBe('battle');
      expect(game.view.encounter.groups.map(({ count, label }) => [count, label])).toEqual([
        [3, 'bandit'],
        [2, 'wolf'],
      ]);
      while (game.mode === 'battle') {
        const declarations = game.view.encounter.declarers.map((character_id) => ({
          character_id,
          action: 'hold',
        }));
        await game.send({ command_type: 'resolve_battle_round', declarations });
      }
      expect(game.mode).toBe('tactical');
      const [, wolves] = game.view.encounter.groups;
      expect(game.view.encounter.groups.map(({ approaching }) => approaching)).toEqual([false, true]);
      const onTheField = () =>
        game.view.encounter.tactical.combatants.filter(({ group_id }) => group_id === wolves.id);
      expect(onTheField()).toEqual([]);
      for (let round = 0; onTheField().length < 2 && round < 10; round += 1) await game.standStill();
      expect(onTheField().map(({ square }) => square)).toEqual([
        [expect.any(Number), expect.any(Number)],
        [expect.any(Number), expect.any(Number)],
      ]);
      expect(game.view.encounter.groups[1]).toMatchObject({ count: 2, approaching: false });
    };
    await play(run, { seed: 5, ruleset: { combat_mode: 'tactical' } });
  });

  it('has no meeting at the Gibbet for a party that goes round by the fell and beats Mag Corrie', async () => {
    await play(async (game) => {
      await game.march(FELL_OUT);
      await game.send({ command_type: 'enter_dungeon', dungeon_id: 'bridge' });
      await game.beatMag();
      await game.leaveBridge();
      await game.march([ROAD_HOME[1]]);
      expect(game.view.travel.at).toBe('0403');
      await game.march(ROAD_HOME.slice(2));
      expect(game.view.travel.at).toBe('0103');
      expect(fired(game.events, 'gibbet_watch')).toHaveLength(0);
    });
  });
});

describe('the wandering monsters of the Kingsway', () => {
  /** Start across the fell and camp when the march ends, until something comes in the night. */
  async function camp(game) {
    await game.send({ command_type: 'set_out' });
    for (const direction of FELL_OUT.slice(0, 2)) await game.send({ command_type: 'travel', direction });
    await game.send({ command_type: 'travel', direction: FELL_OUT[2] });
    // The day ends between two hexes, short of High Fold.
    expect(game.mode).toBe('traveling');
    expect(game.view.travel.at).toBe('0303');
    let night;
    for (let count = 0; count < 4 && game.mode === 'traveling'; count += 1)
      night = await game.send({ command_type: 'rest', kind: 'night' });
    expect(codes(night.events)).toContain('exploration.rest.interrupted');
    expect(game.mode).toBe('encounter');
    game.since();
  }
  const evade = (game) => game.send({ command_type: 'evade', drop: 'none' });

  it('break into a night in camp, and lose a party that gets away', async () => {
    const run = async (game) => {
      await camp(game);
      await evade(game);
      expect(codes(game.events)).toContain('encounter.evasion.succeeded');
      expect(game.mode).toBe('traveling');
    };
    await play(run, { seed: 1 });
  });

  it('chase a party for a day, and catch it on the next', async () => {
    const run = async (game) => {
      await camp(game);
      await evade(game);
      expect(codes(game.since())).toContain('encounter.flight.pursued');
      expect(game.mode).toBe('encounter');
      await evade(game);
      expect(codes(game.since())).toContain('encounter.flight.caught');
      await game.fight();
      expect(game.mode).toBe('traveling');
    };
    await play(run, { seed: 2 });
  });

  it('have bandits on the toll road until Mag Corrie is beaten', async () => {
    await play(async (game) => {
      await game.march(FELL_OUT);
      expect(game.view.travel.at).toBe('0503');
      let met = [];
      for (let night = 0; night < 12 && !met.includes('bandit'); night += 1) {
        const { events } = await game.send({ command_type: 'rest', kind: 'night' });
        const checks = events.filter(({ event_type }) => event_type === 'encounter_check');
        expect(checks.filter(({ absent_row }) => absent_row)).toEqual([]);
        met = game.view.encounter?.groups.map(({ label }) => label) ?? [];
        await game.fight();
      }
      expect(met).toEqual(['bandit']);

      await game.send({ command_type: 'enter_dungeon', dungeon_id: 'bridge' });
      await game.beatMag();
      await game.leaveBridge();
      expect(game.view.travel.at).toBe('0503');
      let check;
      for (let night = 0; night < 12 && !check?.absent_row; night += 1) {
        const { events } = await game.send({ command_type: 'rest', kind: 'night' });
        check = events.find(({ event_type }) => event_type === 'encounter_check');
        if (!check?.absent_row) await game.fight();
      }
      // The dice gave the bandits' row, and nobody came.
      expect(check).toMatchObject({
        zone: 'toll-road',
        absent_row: "Mag Corrie's bandits",
        encounter: false,
        visibility: 'referee',
      });
      expect(game.mode).toBe('traveling');
    });
  });
});

describe('the map of the Kingsway', () => {
  it('has nothing of The Toll in the wood on 0404', () => {
    const { placement, setting, triggers, quests } = TOLL.payload;
    expect(JSON.stringify([placement, triggers, quests])).not.toContain('0404');
    // A place is only a name and a description, so nothing on this hex opens or gives anything.
    const place = setting.region.places.find(({ at }) => at === '0404');
    expect(place).toEqual({ at: '0404', name: "Aske's Wood", description: expect.any(String) });
  });

  it('is the same in a second adventure, and both are played in one campaign', async () => {
    expect(TOLL.payload.setting).toEqual(KINGSWAY);
    expect(RAM.payload.setting).toEqual(TOLL.payload.setting);
    expect(TOLL.payload.town).toEqual({ ...WETHERCOTE, travel_turns: { bridge: 1 } });

    const made = [];
    try {
      for (const document of [TOLL, RAM]) {
        const { id } = await call('POST', '/v1/adventures', document);
        made.push(`/v1/adventures/${id}`);
      }
      const [toll, other] = made.map((path) => path.split('/').at(-1));
      const campaign = await call('POST', '/v1/campaigns', {
        name: 'The Kingsway',
        map_adventure_id: toll,
        party_document: await partyDocument(600),
        ruleset: RULESET,
      });
      const path = `/v1/campaigns/${campaign.id}`;
      made.unshift(path);
      await call('POST', `${path}/adventures`, { key: 'toll', adventure_id: toll });
      await call('POST', `${path}/adventures`, { key: 'wood', adventure_id: other });

      const visit = async (key, run) => {
        const opened = await call('POST', `${path}/runs`, { key, seed: 1 });
        made.unshift(`/v1/sessions/${opened.session.id}`);
        const game = await new Game(opened.session.id).refresh();
        await run(game);
        await game.send({ command_type: 'leave_adventure' });
        await call('POST', `${path}/runs/${opened.run}/close`, { session_id: opened.session.id });
      };
      await visit('toll', async (game) => {
        await game.march([ROAD_OUT[0]]);
        expect(game.view.travel.at).toBe('0203');
      });
      // The second visit begins where the first one stopped.
      await visit('wood', async (game) => {
        expect(game.view.travel.at).toBe('0203');
        await game.march([...ROAD_OUT.slice(1, 3), 'south']);
        expect(game.view.travel.at).toBe('0404');
        await game.send({ command_type: 'enter_dungeon', dungeon_id: 'wool_house' });
        expect(game.mode).toBe('exploring');
        await game.send({ command_type: 'leave_dungeon' });
      });
    } finally {
      for (const path of made) await call('DELETE', path);
    }
  });
});

/** Keep a finished adventure and walk on from its town with the same party. */
async function goOn(first, document, seed, run) {
  const campaign = await call('POST', `${first.path}/campaign`, { name: 'The Kingsway', keep: 'adventure' });
  const path = `/v1/campaigns/${campaign.id}`;
  let adventure;
  let opened;
  try {
    expect(campaign.last_run.session_id).toBe(first.path.split('/').at(-1));
    adventure = await call('POST', '/v1/adventures', document);
    await call('POST', `${path}/adventures`, { key: 'next', adventure_id: adventure.id });
    opened = await call('POST', `${path}/runs`, { key: 'next', seed });
    const game = await new Game(opened.session.id).refresh();
    await run(game);
    expect(game.mode).toBe('victory');
    await call('POST', `${path}/runs/${opened.run}/close`, { session_id: opened.session.id });
  } finally {
    if (opened) await call('DELETE', `/v1/sessions/${opened.session.id}`);
    await call('DELETE', path);
    if (adventure) await call('DELETE', `/v1/adventures/${adventure.id}`);
  }
}

/** From the west gate, climb to Mag, cross to the winch and double back. */
async function winToll(game) {
  await game.send({ command_type: 'enter_dungeon', dungeon_id: 'bridge' });
  await game.walk('east', 3);
  await game.throughDoor('east', 8);
  await game.walk('north');
  await game.throughDoor('north');
  await game.send({ command_type: 'use_stairs' });
  await game.fight();
  await game.send({ command_type: 'use_stairs' });
  await game.walk('south', 2);
  await game.walk('east', 8);
  await game.walk('west', 15);
  await game.throughDoor('west', 4);
  await game.send({ command_type: 'leave_dungeon' });
  await game.march(ROAD_HOME.slice(1));
  await game.send({ command_type: 'enter_town' });
  expect(game.mode).toBe('victory');
}

const fromStaddon = ['southwest', 'southwest'];
const fromWethercote = [...ROAD_OUT.slice(0, 3), 'south'];

async function office(game, directions) {
  await game.march(directions);
  expect(game.view.travel.at).toBe('0404');
  await game.send({ command_type: 'enter_dungeon', dungeon_id: 'wool_house' });
  await game.walk('east', 3);
  await game.use('Read the orders');
  expect(game.view.journal.at(-1).text).toMatch(/gong.*ogres/);
  await game.walk('south');
  await game.use('Lift the bar');
}

async function pressRoom(game) {
  await game.walk('north', 2);
  await game.walk('east', 4);
  await game.walk('south');
  await game.throughDoor('east');
}

async function sinkPress(game) {
  await game.use('Pull the pin');
  expect(game.view.explored[0].features.filter((f) => f.area_id === 'press_room')).toEqual([]);
  await game.walk('west');
  await game.walk('north');
  await game.walk('west', 3);
  await game.walk('south');
  await game.walk('west', 4);
  await game.send({ command_type: 'leave_dungeon' });
  expect(game.mode).toBe('traveling');
}

async function returnToStaddon(game) {
  await game.march(['northeast', 'northeast']);
  const before = purse(game.view);
  await game.send({ command_type: 'enter_town' });
  expect(game.mode).toBe('victory');
  expect(game.view.town_name).toBe('Staddon');
  for (const [index, member] of game.view.party.entries()) {
    if (!member.conditions.includes('dead')) expect(member.inventory.purse.gp).toBe(before[index] + 25);
  }
}

describe('The Second Ram with four first-level characters and no referee', () => {
  const start = { document: RAM, seed: 2, hitPoints: 0 };

  it('follows the carters to the sample room without searching', async () => {
    await play(async (game) => {
      const ask = async (label) => {
        const person = game.view.town_features.find((f) => f.uses.some((u) => u.label === label));
        const { events } = await game.send({
          command_type: 'use_feature',
          feature_id: person.id,
          use_id: person.uses[0].id,
        });
        return events.find((event) => event.event_type === 'feature_used').narrative;
      };
      const jennet = RAM.payload.town.features.find((f) => f.id === 'jennet_crake');
      expect(RAM.payload.town.referee_notes).not.toContain("the smugglers' route");
      expect(jennet.referee_notes).toContain('followed them to the wool house');
      expect(await ask('Ask Jennet')).toMatch(/Jennet Crake.*Aske's Wood.*wool house.*ogres.*gong/);
      expect(await ask('Ask Bess')).toMatch(/Gibbet.*Bess Rudd.*south/);
      await office(game, ['northwest', 'southwest', 'south']);
      await game.walk('south');
      await game.throughDoor('south');
      const partyGold = () => purse(game.view).reduce((total, gp) => total + gp, 0);
      const before = partyGold();
      await game.send({ command_type: 'take_treasure', feature_id: game.view.features_here[0] });
      expect(partyGold()).toBe(before + 60);
    }, start);
  });

  it('wins from Staddon without opening the chest and takes the waymarks to the Toll', async () => {
    await play(async (game, { branch }) => {
      expect(game.view.town_name).toBe('Staddon');
      await office(game, fromStaddon);
      await game.use('Copy the marks');
      await pressRoom(game);
      const greedy = await branch(game);
      await greedy.use('Empty the chest');
      expect(greedy.view.encounter.groups).toMatchObject([{ label: 'ogre', count: 3 }]);
      await sinkPress(game);
      const detour = await branch(game);
      await detour.march(['north', ...ROAD_HOME.slice(2)]);
      await detour.send({ command_type: 'enter_town' });
      expect(detour.view.town_name).toBe('Wethercote');
      expect(detour.mode).toBe('town');
      expect(detour.objective('tell_bess').state).toBe('incomplete');
      await returnToStaddon(game);
      expect(game.view.town_features.map((f) => f.description).join(' ')).not.toContain('six lead seals');

      await goOn(game, TOLL, 1, async (toll) => {
        expect(toll.view.town_name).toBe('Staddon');
        const { flags } = await call('GET', `${toll.path}/referee-view`);
        expect(flags['ram.marks']).toBe('copied');
        await toll.march(['southwest', 'north']);
        expect(toll.view.travel.at).toBe('0503');
        expect(toll.events.some((e) => e.event_type === 'course_rolled')).toBe(false);
        await winToll(toll);
      });
    }, start);
  });

  it('can silence the gong by way of the flour cellar without playing the Toll', async () => {
    await play(async (game) => {
      await office(game, fromStaddon);
      await game.walk('north', 2);
      await game.walk('east', 3);
      await game.throughDoor('north', 3);
      await game.use('Muffle the gong');
      await game.walk('south', 2);
      await game.throughDoor('south');
      await game.walk('east');
      await game.walk('south');
      await game.throughDoor('east');
      const taken = await game.use('Empty the chest');
      expect(taken.events.some((event) => event.event_type === 'item_acquired')).toBe(true);
      expect(game.mode).toBe('exploring');
      await sinkPress(game);
      const gong = game.view.explored[0].features.find((f) => f.area_id === 'gong_room');
      expect(gong.uses).toEqual([]);
      expect(gong.description).toMatch(/cord has snapped/);
      await returnToStaddon(game);
    }, start);
  });

  it('wins the Toll alone, then walks from Wethercote and takes the pay without rousing the ogres', async () => {
    await play(
      async (game) => {
        await game.march(FELL_OUT);
        await winToll(game);
        await goOn(game, RAM, 2, async (ram) => {
          expect(ram.view.town_name).toBe('Wethercote');
          await office(ram, fromWethercote);
          await ram.use('Copy the marks');
          await pressRoom(ram);
          const chest = ram.view.explored[0].features.find((f) =>
            f.uses.some((u) => u.label === 'Empty the chest'),
          );
          expect(chest.description).toContain('Mag Corrie');
          const before = purse(ram.view);
          await ram.use('Empty the chest');
          expect(ram.mode).toBe('exploring');
          expect(purse(ram.view)[0]).toBe(before[0] + 160);
          await sinkPress(ram);
          await returnToStaddon(ram);
          expect(ram.view.town_description).toMatch(/gate stands open/);
        });
      },
      { seed: 1, hitPoints: 0 },
    );
  });
});
