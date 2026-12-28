// The text of a room in the sample adventures follows what happened there, played with a seed against a real bxapi: it
// stops describing monsters once they are gone and treasure once the party has it, and nobody is surprised by the
// bandits that the bunkroom's text shows asleep.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { enterAtSite } from './travel.mjs';

const baseUrl = process.env.BXAPI_URL ?? 'http://127.0.0.1:8651';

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

/** Play one sample with a lone fighter, and delete everything the play created. */
async function play(file, dungeon_id, run, seed = 1) {
  const meta = await call('GET', '/v1/meta');
  const { character } = await call('POST', '/v1/generate/character', {
    name: 'Fen',
    class_id: 'fighter',
    alignment: 'lawful',
    purchases: ['sword', 'chainmail', 'shield'].map((item_id) => ({ item_id })),
    equip_item_ids: ['sword', 'chainmail', 'shield'],
    seed: 109,
  });
  const document = JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'));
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
  const path = `/v1/sessions/${session.id}`;
  const send = async (command) => {
    const outcome = await call('POST', `${path}/commands?include=view&visibility=referee`, command);
    expect(outcome.accepted, JSON.stringify(outcome.rejections)).toBe(true);
    return outcome;
  };
  const place = (level_number, position, facing) =>
    send({
      command_type: 'place_party',
      location: { kind: 'dungeon', dungeon_id, level_number, position, facing },
    });
  try {
    await enterAtSite(send, document.payload, dungeon_id);
    await run({
      send,
      place,
      /** Step into a room from the cell beside it, past its door when it has one. */
      enter: async (level_number, position, direction, door) => {
        await place(level_number, position, direction);
        if (door) {
          const [x, y] = position;
          await send({
            command_type: 'set_door_state',
            ...{ dungeon_id, level_number, x, y, direction },
            ...{ open: true, unlocked: true },
          });
        }
        return send({ command_type: 'move_party', direction });
      },
      clear: () => send({ command_type: 'end_encounter', outcome: 'departed', resolve_area: true }),
    });
  } finally {
    await call('DELETE', path);
    await call('DELETE', `/v1/adventures/${uploaded.id}`);
  }
}

const TOLL = ['the-toll-bridge.json', 'bridge'];
const BELL = ['the-drowned-bell.json', 'priory'];

/** The description the players read for the room the party is in. */
const roomText = ({ view }) => {
  const { dungeon_id, level_number, position } = view.location;
  const level = view.explored.find((l) => l.dungeon_id === dungeon_id && l.level_number === level_number);
  return level.areas.find((area) => area.cells.some((cell) => cell.join() === position.join())).description;
};

describe('the text of a room whose monsters are gone', () => {
  it.each([
    ['the toll gate', TOLL, [1, [3, 5], 'east', false], 'three bandits', 'Nobody sits on the three'],
    ['the bunkroom', TOLL, [1, [4, 7], 'south', true], 'snoring bandits', 'all of them empty'],
    ['the well chamber', BELL, [1, [18, 5], 'north', false], 'Leathery things', 'streaked white'],
  ])('changes in %s', async (_name, [file, dungeon], way, before, after) => {
    await play(file, dungeon, async ({ enter, clear }) => {
      expect(roomText(await enter(...way))).toContain(before);
      const text = roomText(await clear());
      expect(text).toContain(after);
      expect(text).not.toContain(before);
    });
  });
});

describe('the text of a room that the party has changed', () => {
  it('leaves out the candlesticks once the party takes them', async () => {
    await play(...BELL, async ({ send, place }) => {
      const altar = { command_type: 'take_treasure', feature_id: 'chapel_altar' };
      expect(roomText(await place(1, [16, 12], 'east'))).toContain('two silver candlesticks');
      const taken = await send(altar);
      expect(roomText(taken)).not.toContain('candlesticks');
      const feature = taken.view.explored[0].features.find((entry) => entry.emptied);
      expect(feature.description).toBe('A crumpled altar cloth lies on the bare altar.');
    });
  });

  it('shows the portcullis raised from the first step into the east gatehouse', async () => {
    await play(...TOLL, async ({ enter, clear }) => {
      const entered = roomText(await enter(1, [19, 6], 'east', true));
      expect(entered).toContain('stands raised');
      expect(entered).toContain('was dozing');
      expect(roomText(await clear())).not.toContain('bandit');
    });
  });
});

describe('the bunkroom', () => {
  it('never surprises the party, whatever the seed', async () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      await play(
        ...TOLL,
        async ({ enter }) => {
          const { events } = await enter(1, [4, 7], 'south', true);
          expect(events.find((e) => e.event_type === 'surprise_rolled' && e.side === 'party')).toMatchObject({
            roll: null,
            surprised: false,
          });
        },
        seed,
      );
    }
  });
});

describe('the toll gate once Mag Corrie is beaten', () => {
  const surrender = 'They throw down their cudgels';
  it.each([
    ['gives up while the collectors are there', false],
    ['says nothing about collectors who are already gone', true],
  ])('%s', async (_name, cleared) => {
    await play(...TOLL, async ({ send, enter }) => {
      if (cleared) {
        await send({
          command_type: 'resolve_area',
          ...{ dungeon_id: 'bridge', level_number: 1, area_id: 'toll_gate' },
        });
      }
      await send({ command_type: 'set_flag', key: 'bridge.captain', value: 'beaten' });
      const outcome = await enter(1, [3, 5], 'east', false);
      expect(JSON.stringify(outcome).includes(surrender)).toBe(!cleared);
      expect(roomText(outcome)).toContain('Nobody sits on the three');
    });
  });

  it('clears out collectors who let the party by before then', async () => {
    await play(...TOLL, async ({ send, place, enter }) => {
      await enter(1, [3, 5], 'east', false);
      const parted = await send({ command_type: 'part_ways' });
      expect(roomText(parted)).not.toContain('Nobody sits on the three');
      await send({ command_type: 'set_flag', key: 'bridge.captain', value: 'beaten' });
      await place(1, [3, 5], 'east');
      const outcome = await send({ command_type: 'move_party', direction: 'east' });
      expect(JSON.stringify(outcome)).toContain(surrender);
      expect(outcome.view.encounter).toBeNull();
      expect(roomText(outcome)).toContain('Nobody sits on the three');
    });
  });
});
