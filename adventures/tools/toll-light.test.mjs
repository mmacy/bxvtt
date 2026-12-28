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

/** Place the party at the bridge, optionally after a night's rest and spell preparation, and return the light events by turn. */
async function playToBridge({ restFirst }) {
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
  const uploaded = await call('POST', '/v1/adventures', document, 201);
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
    const arrival = await enterAtSite(send, document.payload, 'bridge');
    expect(arrival.view.hour).toBe(restFirst ? 15 : 6);
    expect(arrival.view.daytime).toBe(restFirst);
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
  it.each([
    [false, 'dawn'],
    [true, 'dusk'],
  ])('comes on the sixth turn at the bridge, after a rest = %s', async (restFirst, change) => {
    const turns = await playToBridge({ restFirst });
    expect(turns.findIndex((codes) => codes.length > 0) + 1).toBe(6);
    expect(turns[5]).toEqual([`exploration.light.${change}`]);
  });
});
