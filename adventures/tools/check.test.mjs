import { beforeEach, describe, expect, it } from 'vitest';
import { checkDocuments } from './check.mjs';
import * as fixtures from './fixtures.mjs';
import { envelope, fetchEngineVersion, setEngineVersion } from './lib.mjs';

const baseUrl = process.env.BXAPI_URL ?? 'http://127.0.0.1:8651';

/** Check one document and return how many checks failed and the report's lines. */
async function check(name, document, options = {}) {
  const lines = [];
  const failures = await checkDocuments([{ name, document }], {
    baseUrl,
    showMaps: false,
    log: (line) => lines.push(line),
    ...options,
  });
  return { failures, report: lines.join('\n') };
}

beforeEach(async () => {
  setEngineVersion(await fetchEngineVersion(baseUrl));
});

describe('the engine version in an envelope', () => {
  it('is the one that was set', () => {
    setEngineVersion('9.8.7');
    expect(envelope({}).engine_version).toBe('9.8.7');
  });

  it('is the version that GET /v1/meta reports', async () => {
    const meta = await (await fetch(new URL('/v1/meta', baseUrl))).json();
    expect(await fetchEngineVersion(baseUrl)).toBe(meta.engine_version);
  });
});

describe('check.mjs on a valid adventure', () => {
  it('sets a flag that only the referee sets, and says so', async () => {
    const { failures, report } = await check('referee-flag', fixtures.refereeFlag());
    expect(failures).toBe(0);
    expect(report).toContain('flag nightfall is "yes" by the referee');
  });

  it('follows a ring of flags once', async () => {
    const { failures, report } = await check('flag-ring', fixtures.flagRing());
    expect(failures).toBe(0);
    expect(report).toContain('c_to_a: fires');
  });

  it('writes a flag again for a trigger that waits for a write', async () => {
    const { failures, report } = await check('flag-written-early', fixtures.flagWrittenEarly());
    expect(failures).toBe(0);
    expect(report).toContain('welcome: fires');
    expect(report).toContain('flag arrival already holds its value');
  });

  it('finds an item that a trigger grants', async () => {
    const { failures, report } = await check('trigger-grants-item', fixtures.triggerGrantsItem());
    expect(failures).toBe(0);
    expect(report).toContain('find_light: all 1 objectives complete');
  });

  it('defeats a monster that only magic harms', async () => {
    const { failures, report } = await check('magic-only-monster', fixtures.magicOnlyMonster());
    expect(failures).toBe(0);
    expect(report).toContain('statue_falls: fires');
  });

  it('spawns a monster for a defeat when the party is in town', async () => {
    const { failures, report } = await check('spawn-from-town', fixtures.spawnFromTown());
    expect(failures).toBe(0);
    expect(report).toContain('rat_catcher: fires');
  });

  it('reveals a hidden cache to take its item, and counts a flag up for a trigger', async () => {
    const { failures, report } = await check('hidden-and-counted', fixtures.hiddenAndCounted());
    expect(failures).toBe(0);
    expect(report).toContain('cache loose_stone is hidden, so the referee reveals it');
    expect(report).toContain('find_the_water: all 1 objectives complete');
    expect(report).toContain('flag rats reaches 3 by the referee');
    expect(report).toContain('rat_tally: fires');
  });

  it('reports the objective that completed a quest that completes on any objective', async () => {
    const { failures, report } = await check('any-objective', fixtures.anyObjective());
    expect(failures).toBe(0);
    expect(report).toContain('either_room: complete after objective reach_hall (1 of 2)');
    expect(report).not.toContain('all 2 objectives complete');
  });
});

describe('check.mjs on a document with unknown fields', () => {
  it('prints where each unknown field is, with the count, and fails', async () => {
    const { failures, report } = await check('misspelled', fixtures.misspelledFields());
    expect(failures).toBe(1);
    expect(report).toContain('2 unknown fields, which bxapi ignores in play:');
    expect(report).toContain('start_hours (Adventure)');
    expect(report).toContain('dungeons[0].levels[0].light_level (LevelSpec)');
  });

  it('reports a document with none', async () => {
    const { report } = await check('clean', fixtures.anyObjective());
    expect(report).toContain('ok    no unknown fields');
  });
});

describe('check.mjs settings', () => {
  it('uses the hit points it is given for the test party', async () => {
    const { failures, report } = await check('ogre-hall', fixtures.ogreHall(), { partyHp: 1 });
    expect(failures).toBeGreaterThan(0);
    expect(report).toContain('the party died');
  });

  it('notes a document stamped with another osrlib version', async () => {
    setEngineVersion('1.0.0');
    const { report } = await check('old-stamp', fixtures.anyObjective());
    expect(report).toContain('is stamped osrlib 1.0.0');
  });
});
