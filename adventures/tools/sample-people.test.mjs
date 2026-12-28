// The people for hire in the sample adventures, played with a seed against a real bxapi: both candidates in Wethercote
// take the party's offer, and at the Hand of Saint Corvane every retainer in The Drowned Bell checks loyalty, and one
// who fails deserts.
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

const KITS = [
  ['Fen', 'fighter', ['sword', 'chainmail', 'shield'], 109],
  ['Odo', 'cleric', ['mace', 'chainmail', 'shield'], 63],
  ['Tam', 'thief', ['sword', 'leather'], 19],
  ['Bru', 'dwarf', ['war_hammer', 'chainmail', 'shield'], 5],
];

/** Play one sample with a party of four, and delete everything the play created. */
async function play(file, seed, run) {
  const meta = await call('GET', '/v1/meta');
  const characters = [];
  for (const [name, class_id, equip_item_ids, characterSeed] of KITS) {
    const { character } = await call('POST', '/v1/generate/character', {
      name,
      class_id,
      alignment: 'lawful',
      purchases: equip_item_ids.map((item_id) => ({ item_id })),
      equip_item_ids,
      seed: characterSeed,
    });
    characters.push(character);
  }
  const document = JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'));
  const uploaded = await call('POST', '/v1/adventures', document);
  const session = await call('POST', '/v1/sessions', {
    adventure_id: uploaded.id,
    party_document: {
      kind: 'party',
      schema_version: meta.schema_version,
      engine_version: meta.engine_version,
      payload: { characters },
    },
    seed,
  });
  const path = `/v1/sessions/${session.id}`;
  const send = async (command) => {
    const outcome = await call('POST', `${path}/commands?include=view&visibility=referee`, command);
    expect(outcome.accepted, JSON.stringify(outcome.rejections)).toBe(true);
    return outcome;
  };
  try {
    await run({ document, send, referee: () => call('GET', `${path}/referee-view`) });
  } finally {
    await call('DELETE', path);
    await call('DELETE', `/v1/adventures/${uploaded.id}`);
  }
}

/** Look for retainers, and have the party offer each of the adventure's candidates what they ask until one agrees. */
async function hireCandidates({ document, send, referee }) {
  const { view } = await send({ command_type: 'seek_retainers' });
  const { town, setting, placement } = document.payload;
  const home = setting?.towns.find(({ id }) => id === placement.town)?.town ?? town;
  for (const { id, name } of home.retainers.candidates) {
    const applicant = view.town_applicants.find((entry) => entry.name === name);
    expect(applicant, `${id} answers the first search`).toBeDefined();
    for (const member of view.party) {
      const { events } = await send({
        command_type: 'offer_retainer',
        character_id: member.id,
        applicant_id: applicant.id,
        wage_cp_per_day: applicant.wage_cp_per_day,
        treasure_share_pct: applicant.treasure_share_pct,
      });
      if (events.some((event) => event.code === 'town.hiring.hired')) break;
    }
  }
  const { party } = await referee();
  return party.retainers.map(
    (retainer) => party.members.find((member) => member.id === retainer.member_id).name,
  );
}

describe('the people for hire in the samples', () => {
  it('both join the party in Wethercote', async () => {
    await play('the-toll-bridge.json', 3, async (game) => {
      expect(await hireCandidates(game)).toEqual(['Wilf Garth', 'Hester Lorne']);
    });
  });

  it('check loyalty when the Hand is taken, and one who fails leaves when the fight ends', async () => {
    await play('the-drowned-bell.json', 2, async (game) => {
      const { document, send, referee } = game;
      expect(await hireCandidates(game)).toEqual(['Nell Tarrow', 'Bram Stott']);
      await enterAtSite(send, document.payload, 'priory');
      const vault = document.payload.dungeons[0].levels[1].areas.find((area) => area.id === 'relic_vault');
      const { view } = await send({
        command_type: 'place_party',
        location: {
          kind: 'dungeon',
          dungeon_id: 'priory',
          level_number: 2,
          position: vault.cells[0],
          facing: 'north',
        },
      });
      const taken = await send({
        command_type: 'take_treasure',
        feature_id: 'reliquary_casket',
        recipient_id: view.party[0].id,
      });
      const types = taken.events.map((event) => event.event_type);
      expect(types.indexOf('loyalty_checked')).toBeGreaterThan(types.indexOf('monsters_spawned'));
      const checks = taken.events.filter((event) => event.event_type === 'loyalty_checked');
      expect(checks.map((event) => event.passed)).toEqual([false, true]);
      const { party } = await referee();
      expect(party.retainers.map((retainer) => retainer.deserting)).toEqual([true, false]);
      const ended = await send({ command_type: 'end_encounter', outcome: 'departed', resolve_area: false });
      expect(ended.events).toContainEqual(
        expect.objectContaining({ event_type: 'member_removed', reason: 'deserted' }),
      );
    });
  });
});
