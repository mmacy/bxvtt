// What the party does in The Drowned Bell has its effect with no referee, played with a seed against a real bxapi: the
// winch drains the stair, the prior's fall lays his dead to rest, and a Gashnak who flees counts as beaten. The
// referee's commands only set each scene.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const baseUrl = process.env.BXAPI_URL ?? 'http://127.0.0.1:8651';
const dungeon_id = 'priory';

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

class Game {
  constructor(id) {
    this.path = `/v1/sessions/${id}`;
  }

  async command(command) {
    const outcome = await call('POST', `${this.path}/commands?include=view&visibility=referee`, command);
    this.view = outcome.view;
    this.mode = outcome.mode;
    return outcome;
  }

  async send(command) {
    const outcome = await this.command(command);
    expect(outcome.accepted, JSON.stringify(outcome.rejections)).toBe(true);
    return outcome;
  }

  /** The refusal's text for the players, from a command the game turns down. */
  async refused(command) {
    const outcome = await this.command(command);
    expect(outcome.accepted).toBe(false);
    return outcome.rejections[0].params.refusal ?? outcome.rejections[0].code;
  }

  referee() {
    return call('GET', `${this.path}/referee-view`);
  }

  place(level_number, position, facing) {
    return this.send({
      command_type: 'place_party',
      location: { kind: 'dungeon', dungeon_id, level_number, position, facing },
    });
  }

  /** Put the party on the cell beside a room, open the door between them if there is one, and step in. */
  async enter(level_number, position, direction, door = true) {
    await this.place(level_number, position, direction);
    const [x, y] = position;
    if (door) await this.send({ ...doorCommand(level_number, x, y, direction), open: true, unlocked: true });
    return this.send({ command_type: 'move_party', direction });
  }

  get level() {
    const { level_number } = this.view.location;
    return this.view.explored.find((level) => level.level_number === level_number);
  }

  /** What the players read about the room the party is in, and about the things in it. */
  get texts() {
    const here = this.view.location.position.join();
    const area = this.level.areas.find((entry) => entry.cells.some((cell) => cell.join() === here));
    return [area.description, ...this.level.features.map((feature) => feature.description)].join('\n');
  }

  get uses() {
    const features = this.view.location.kind === 'town' ? this.view.town_features : this.level.features;
    return features.flatMap(({ id, uses }) => uses.map((use) => ({ ...use, feature_id: id })));
  }

  use(label) {
    const { feature_id, id } = this.uses.find((entry) => entry.label === label);
    return this.send({ command_type: 'use_feature', feature_id, use_id: id });
  }

  /** Run from a battle until the party gets away. */
  async run() {
    const declarations = this.view.encounter.declarers.map((character_id) => ({
      character_id,
      action: 'move',
      move: 'retreat',
    }));
    await this.send({ command_type: 'resolve_battle_round', declarations });
    while (this.mode === 'encounter') await this.send({ command_type: 'wait' });
    expect(this.mode).toBe('exploring');
  }

  /** Attack the group that `target` picks from those in reach, or from all when none is, until `done` or the end. */
  async fight(target, done) {
    if (this.mode === 'encounter') await this.send({ command_type: 'engage_battle' });
    for (let round = 0; round < 60 && this.mode === 'battle' && !(await done()); round += 1) {
      const { groups, declarers } = this.view.encounter;
      const standing = groups.filter((entry) => entry.count > 0 && !entry.fled);
      const beside = standing.filter((entry) => entry.front_rank.length > 0);
      const group = target(beside.length > 0 ? beside : standing);
      const declarations = declarers.map((character_id) => {
        const feet = group.member_distance_feet[character_id];
        const reach = this.view.party.find(({ id }) => id === character_id).encounter_rate_feet + 5;
        return {
          character_id,
          action: feet <= reach ? 'attack' : 'move',
          target_group_id: group.id,
          ...(feet > 5 ? { move: 'close' } : {}),
        };
      });
      await this.send({ command_type: 'resolve_battle_round', declarations });
    }
  }
}

const doorCommand = (level_number, x, y, direction) => ({
  command_type: 'set_door_state',
  dungeon_id,
  level_number,
  x,
  y,
  direction,
});

/** Play with a lone fighter whom nothing in the priory can kill, and delete everything the play created. */
async function play(run, seed = 1) {
  const meta = await call('GET', '/v1/meta');
  const { character } = await call('POST', '/v1/generate/character', {
    name: 'Fen',
    class_id: 'fighter',
    alignment: 'lawful',
    purchases: [{ item_id: 'sword' }],
    equip_item_ids: ['sword'],
    seed: 109,
  });
  Object.assign(character, { level: 8, max_hp: 600, current_hp: 600 });
  const document = JSON.parse(readFileSync(new URL('../the-drowned-bell.json', import.meta.url), 'utf8'));
  const uploaded = await call('POST', '/v1/adventures', document);
  const session = await call('POST', '/v1/sessions', {
    adventure_id: uploaded.id,
    party_document: {
      kind: 'party',
      schema_version: meta.schema_version,
      engine_version: meta.engine_version,
      payload: { characters: [character] },
    },
    seed,
  });
  try {
    const game = new Game(session.id);
    await game.send({ command_type: 'enter_dungeon', dungeon_id });
    return await run(game);
  } finally {
    await call('DELETE', `/v1/sessions/${session.id}`);
    await call('DELETE', `/v1/adventures/${uploaded.id}`);
  }
}

const journal = ({ view }) => view.journal.map((entry) => entry.text).join('\n');

describe('the winch', () => {
  it('drains the stair when the party turns it, and not before', async () => {
    await play(async (game) => {
      await game.place(2, [19, 16], 'south');
      expect(await game.refused({ command_type: 'use_stairs' })).toContain('Black water fills the stairwell');

      await game.enter(2, [5, 15], 'south');
      expect(game.texts).toContain('drawn tight');
      expect((await game.referee()).flags['priory.sluice']).toBeUndefined();

      await game.use('Turn the winch');
      expect(journal(game)).toContain('The rotten pawl snaps');
      expect(game.texts).toContain('has snapped');
      expect(game.texts).toContain('Its drum is bare');
      expect(game.uses).toEqual([]);
      // The gate to the cistern stands open.
      await game.place(2, [6, 17], 'east');
      await game.send({ command_type: 'move_party', direction: 'east' });
      if (game.mode !== 'exploring') await game.send({ command_type: 'end_encounter', outcome: 'departed' });

      await game.place(2, [19, 16], 'south');
      await game.send({ command_type: 'use_stairs' });
      expect(game.view.location.level_number).toBe(3);
      expect(game.texts).toContain('An iron sluice gate stands open');
      await game.send({ command_type: 'use_stairs' });
      expect(game.view.location.level_number).toBe(2);
    });
  });

  it('is not needed by a party that comes down the crack, and holds the stair shut above it', async () => {
    await play(async (game) => {
      await game.place(2, [18, 22], 'west');
      await game.send({ command_type: 'move_party', direction: 'west' });
      expect(game.view.location.level_number).toBe(3);
      await game.place(3, [19, 16], 'north');
      expect(game.texts).toContain('An iron sluice gate closes the foot of the stair');
      expect(await game.refused({ command_type: 'use_stairs' })).toContain('An iron sluice gate');
    });
  });
});

describe('the dead of the priory', () => {
  const ROOMS = [
    [1, [20, 22], 'east', true, 'bone_hall'],
    [2, [5, 3], 'east', false, 'brothers_crypt'],
    [2, [22, 6], 'north', true, 'founders_tomb'],
    [3, [17, 12], 'west', false, 'drowned_nave'],
    [3, [13, 17], 'south', false, 'bell_pit'],
  ];

  it('crumble with the prior, whether the party met them, never met them, or left them in his fight', async () => {
    await play(async (game) => {
      // The party meets the skeletons of the brothers' crypt, and runs.
      await game.enter(...ROOMS[1]);
      expect(game.texts).toContain('Something rattles');
      await game.run();
      expect(Object.keys((await game.referee()).dungeon_state.keyed_groups)).toEqual([
        'priory:2:brothers_crypt',
      ]);

      // It destroys the prior, and runs from the two dead who still stand beside him.
      await game.enter(...ROOMS[4]);
      const prior = async () => {
        const { monsters } = await game.referee();
        return monsters.find((monster) => monster.template.id === 'drowned_prior');
      };
      await game.fight(
        (groups) => groups.find((group) => group.label.includes('corpse')) ?? groups[0],
        async () => (await prior()).current_hp <= 0,
      );
      expect(game.mode).toBe('battle');
      const standing = game.view.encounter.groups.reduce((sum, group) => sum + group.count, 0);
      expect(standing).toBeGreaterThan(0);
      expect(journal(game)).not.toContain('sinks into the black water');
      await game.run();

      expect(journal(game)).toContain('the dead he called from their graves crumble');
      const referee = await game.referee();
      expect(referee.flags['priory.prior']).toBe('laid_to_rest');
      expect(journal(game)).toContain('Prior Hadric Vole lies still at last.');
      // The monsters removed this way give no experience.
      expect(referee.defeated_monsters.map((monster) => monster.template_id)).toEqual(['drowned_prior']);

      for (const [level, cell, direction, door, id] of ROOMS) {
        await game.enter(level, cell, direction, door);
        expect(game.mode, id).toBe('exploring');
        expect(game.texts, id).not.toMatch(/Something rattles|robed figures|Robed shapes|prior's feet/);
      }
      // Nobody guards the hoard, and the tongue ends the adventure in Hollin Ferry.
      await game.send({ command_type: 'take_treasure', feature_id: 'inside_the_bell' });
      await game.place(1, [14, 23], 'south');
      const home = await game.send({ command_type: 'travel_to_town' });
      expect(home.mode).toBe('victory');
      expect(journal(home)).toContain('Mother Aldis lays the iron tongue on the temple anvil');
    });
  });

  it('leave the walls of the vault as bones once he is at rest', async () => {
    for (const rests of [false, true]) {
      await play(async (game) => {
        if (rests) await game.send({ command_type: 'set_flag', key: 'priory.prior', value: 'laid_to_rest' });
        await game.place(2, [27, 7], 'north');
        await game.send({ command_type: 'take_treasure', feature_id: 'reliquary_casket' });
        expect(game.mode).toBe(rests ? 'exploring' : 'battle');
        expect(journal(game)).toContain(rests ? 'Old bones slide out' : 'bony arms reach out');
        expect(game.texts).toContain('an empty casket');
      });
    }
  });

  it('attack as the Hand is taken, whatever the seed', async () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      await play(async (game) => {
        await game.place(2, [27, 7], 'north');
        await game.send({ command_type: 'take_treasure', feature_id: 'reliquary_casket' });
        expect(game.view.encounter.stance).toBe('attacks');
      }, seed);
    }
  });

  it('do not fall out of the walls again when the party drops the Hand and picks it up', async () => {
    await play(async (game) => {
      await game.place(2, [27, 7], 'north');
      await game.send({ command_type: 'take_treasure', feature_id: 'reliquary_casket' });
      await game.send({ command_type: 'end_encounter', outcome: 'departed' });
      await game.send({ command_type: 'set_flag', key: 'priory.prior', value: 'laid_to_rest' });
      const [{ id: character_id }] = game.view.party;
      await game.send({ command_type: 'drop_items', character_id, item_ids: ['hand_of_saint_corvane'] });
      await game.send({ command_type: 'take_treasure', feature_id: 'pile' });
      expect(journal(game)).toContain('bony arms reach out');
      expect(journal(game)).not.toContain('Old bones slide out');
    });
  });
});

describe('Gashnak One-Ear', () => {
  it('counts as beaten when he flees, in the village as well as on the Holm', async () => {
    let fled = false;
    for (let seed = 1; seed <= 40 && !fled; seed += 1) {
      fled = await play(async (game) => {
        await game.enter(1, [26, 15], 'south');
        await game.fight(
          (groups) => groups.find((group) => !group.label.includes('Gashnak')) ?? groups[0],
          () => false,
        );
        const { defeated_monsters } = await game.referee();
        const gashnak = defeated_monsters.find((monster) => monster.template_id === 'gashnak');
        if (gashnak?.outcome !== 'routed') return false;

        expect(journal(game)).toContain('Gashnak One-Ear is beaten, and the Red Thumbs have no chief.');
        expect(game.texts).toContain('This was the cell of Gashnak One-Ear');
        expect((await game.referee()).party.members.map((member) => member.name)).toContain('Osric Penn');
        await game.place(1, [14, 23], 'south');
        await game.send({ command_type: 'travel_to_town' });
        expect(journal(game)).toContain('The reeve counts out the bounty');
        expect(JSON.stringify(await game.use('Buy Wat a drink'))).toContain('They have no chief now');
        return true;
      }, seed);
    }
    expect(fled, 'Gashnak flees with one of the seeds').toBe(true);
  });
});

describe('the stuck doors on the ways a party repeats', () => {
  it.each([
    ['the bone hall', [1, [20, 22], 'east'], [[[20, 22], 'east']]],
    ["the warden's cell", [1, [26, 15], 'south'], [[[26, 15], 'south']]],
    [
      "the founders' tomb",
      [2, [19, 3], 'east'],
      [
        [[19, 3], 'east'],
        [[22, 6], 'north'],
      ],
    ],
    ['the sluice room', [2, [5, 15], 'south'], [[[5, 15], 'south']]],
    ['the bell pit', [3, [13, 17], 'south', false], [[[19, 17], 'south']]],
  ])('stay free once the party has been in %s', async (_name, way, doors) => {
    await play(async (game) => {
      const [level] = way;
      for (const [cell, direction] of doors) {
        await game.place(level, cell, direction);
        const discovery = await game.send({ command_type: 'open_door', direction });
        expect(discovery.events).toContainEqual(
          expect.objectContaining({ code: 'exploration.door.stuck', direction }),
        );
      }
      await game.enter(...way);
      if (game.mode !== 'exploring') {
        await game.send({ command_type: 'end_encounter', outcome: 'departed', resolve_area: true });
      }
      const { doors: states } = (await game.referee()).dungeon_state;
      for (const [cell, direction] of doors) {
        await game.place(level, cell, direction);
        expect(await game.refused({ command_type: 'open_door', direction })).toBe(
          'exploration.door.already_open',
        );
        await game.send({ command_type: 'close_door', direction });
        await game.send({ command_type: 'open_door', direction });
      }
      expect(Object.values(states).filter((door) => door.unstuck)).toHaveLength(doors.length);
    });
  });
});
