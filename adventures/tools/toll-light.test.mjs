// Check the bridge clock separately from the time the party spends on the road.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { enterAtSite } from './travel.mjs';

const baseUrl = process.env.BXAPI_URL ?? 'http://127.0.0.1:8651';
const document = JSON.parse(readFileSync(new URL('../the-toll-bridge.json', import.meta.url), 'utf8'));
const SEED = 1;

async function call(method, path, body, expected) {
  const response = await fetch(new URL(path, baseUrl), {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (response.status !== expected) throw new Error(`${method} ${path} returned ${response.status}: ${text}`);
  return text ? JSON.parse(text) : null;
}

async function generate(name, class_id, purchases, equipped, seed, spells) {
  const { character } = await call(
    'POST',
    '/v1/generate/character',
    {
      name,
      class_id,
      alignment: 'lawful',
      purchases: purchases.map((item_id) => ({ item_id })),
      equip_item_ids: equipped,
      seed,
      ...(spells ? { starting_spell_ids: spells } : {}),
    },
    200,
  );
  return character;
}

/** Play from town, optionally after a night's rest and spell preparation, and return the light events by turn. */
async function playToBridge({ restFirst, file = document }) {
  const meta = await call('GET', '/v1/meta', undefined, 200);
  const party = {
    kind: 'party',
    schema_version: meta.schema_version,
    engine_version: meta.engine_version,
    payload: {
      characters: [
        await generate(
          'Fen',
          'fighter',
          ['sword', 'chainmail', 'shield', 'torch'],
          ['sword', 'chainmail', 'shield'],
          109,
        ),
        await generate('Wren', 'magic_user', ['dagger', 'torch'], ['dagger'], 19, ['sleep']),
        await generate(
          'Odo',
          'cleric',
          ['mace', 'chainmail', 'shield', 'holy_symbol'],
          ['mace', 'chainmail', 'shield'],
          63,
        ),
        await generate(
          'Tam',
          'thief',
          ['sword', 'leather', 'thieves_tools', 'torch'],
          ['sword', 'leather'],
          19,
        ),
      ],
    },
  };
  const uploaded = await call('POST', '/v1/adventures', file, 201);
  const session = await call(
    'POST',
    '/v1/sessions',
    { adventure_id: uploaded.id, party_document: party, seed: SEED },
    201,
  );
  try {
    const send = (command) =>
      call('POST', `/v1/sessions/${session.id}/commands?include=view`, command, 200).then((outcome) => {
        expect(outcome.accepted, JSON.stringify(outcome.rejections)).toBe(true);
        return outcome;
      });
    if (restFirst) {
      await send({ command_type: 'rest', kind: 'night' });
      const view = await call('GET', `/v1/sessions/${session.id}/view`, undefined, 200);
      const wren = view.party.find((member) => member.name === 'Wren');
      await send({
        command_type: 'prepare_spells',
        character_id: wren.id,
        selections: [{ spell_id: 'sleep', reversed: false }],
      });
    }
    const arrival = await enterAtSite(send, file.payload, 'bridge');
    if (file.payload.setting) {
      expect(arrival.view.hour).toBe(restFirst ? 15 : 6);
      expect(arrival.view.daytime).toBe(restFirst);
    }
    const turns = [];
    for (let turn = 1; turn <= 8; turn += 1) {
      const outcome = await send({ command_type: 'advance_time', n: 1, unit: 'turn' });
      turns.push(
        outcome.events.map((event) => event.code).filter((code) => code?.startsWith('exploration.light.')),
      );
    }
    return turns;
  } finally {
    await call('DELETE', `/v1/sessions/${session.id}`, undefined, 204).catch(() => {});
    await call('DELETE', `/v1/adventures/${uploaded.id}`, undefined, 204).catch(() => {});
  }
}

describe('the change of light on The Toll at Crookback Bridge', () => {
  const mapped = structuredClone(document);
  if (!mapped.payload.setting) {
    const { dawn_hour, dusk_hour } = mapped.payload;
    mapped.payload.setting = {
      id: 'kingsway',
      name: 'The Kingsway',
      dawn_hour,
      dusk_hour,
      region: { rows: ['SSSSS'], legend: { S: 'settled' } },
      towns: [{ id: 'wethercote', at: '0101', town: { name: 'Wethercote' } }],
    };
    mapped.payload.placement = { town: 'wethercote', dungeons: { bridge: { at: '0501' } } };
  }

  it.each([
    [false, 'dawn'],
    [true, 'dusk'],
  ])('checks the winter hours on the map after rest = %s', async (restFirst, change) => {
    const turns = await playToBridge({ restFirst, file: mapped });
    expect(turns.findIndex((codes) => codes.length > 0) + 1).toBe(6);
    expect(turns[5]).toEqual([`exploration.light.${change}`]);
  });
  if (document.payload.setting) return;

  it('is dawn, before the 6th turn on the bridge, for a party that sets out at once', async () => {
    const turns = await playToBridge({ restFirst: false });
    const first = turns.findIndex((codes) => codes.length > 0);
    expect(first).toBeGreaterThanOrEqual(0);
    expect(first + 1).toBeLessThan(6);
    expect(turns[first]).toEqual(['exploration.light.dawn']);
  });

  it('is dusk, before the 6th turn on the bridge, for a party that rests a night and prepares spells first', async () => {
    const turns = await playToBridge({ restFirst: true });
    const first = turns.findIndex((codes) => codes.length > 0);
    expect(first).toBeGreaterThanOrEqual(0);
    expect(first + 1).toBeLessThan(6);
    expect(turns[first]).toEqual(['exploration.light.dusk']);
  });
});
