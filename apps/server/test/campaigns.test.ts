import { createHash } from 'node:crypto';
import { BxvttClient } from '@bxvtt/shared/client';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { CampaignMessage, TableDetail, type CampaignState } from '@bxvtt/shared/protocol';
import type { CampaignInfo } from '@bxvtt/shared/bxapi';
import { BxapiClient, BxapiUnreachable, type BxapiRawResponse } from '../src/bxapi';
import {
  hearing,
  commandFor,
  connect,
  createCharacter,
  createGame,
  createUser,
  startServer,
  waitFor,
  type TestServer,
  type TestUser,
  type TestConnection,
} from './helpers';
import { json, str } from '../src/db';
import { HandClock } from './tabs';
import { CHANGED_BEFORE } from '../src/game-words';

vi.mock('../src/campaigns/switch', () => ({ CAMPAIGNS_ENABLED: true }));
function gate<T>() {
  let resolve: (value: T) => void = () => {
    throw Error();
  };
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
const toll = await readFile(new URL('../../../adventures/the-toll-bridge.json', import.meta.url), 'utf8');
const bell = await readFile(new URL('../../../adventures/the-drowned-bell.json', import.meta.url), 'utf8');
const marsh = await readFile(new URL('./fixtures/marsh.adventure.json', import.meta.url), 'utf8');
function vale(destination: boolean) {
  const file = JSON.parse(marsh) as {
    payload: {
      name: string;
      placement: { town: string };
      setting: { name: string; towns: { id: string; at: string; town: { name: string } }[] };
    };
  };
  const { setting, placement } = file.payload;
  setting.name = 'The Vale';
  const town = setting.towns[0];
  if (!town) throw Error();
  setting.towns.push({ ...town, id: 'hazel', at: '0504', town: { ...town.town, name: 'Hazel' } });
  if (destination) {
    file.payload.name = 'To the Vale';
    placement.town = 'hazel';
  }
  return JSON.stringify(file);
}
const bad = marsh.replace('"placement": {', '"placement": {"misspelled":true,');
const start = 'sample:toll',
  next = 'sample:bell';
let server: TestServer, dir: string, ben: TestUser, cy: TestUser, ana: TestUser, id: string;
const tabs: TestConnection[] = [];
let clock: HandClock;
const ctx = () => server.server.ctx;
const db = () => ctx().db;
const bx = () => ctx().bxapi;
const row = () => db().get('SELECT * FROM acts ORDER BY rowid DESC LIMIT 1') ?? {};
const sweep = () => ctx().janitor.sweep();
const campaign = async (user = ben): Promise<CampaignState> => {
  const state = (await user.client.getTable(id)).campaign;
  if (!state) throw Error('missing campaign');
  return state;
};
async function post(user: TestUser, path: string, payload: object, status = 200) {
  const r = await server.server.app.inject({
    method: 'POST',
    url: '/api/tables/' + id + '/' + path,
    headers: { authorization: 'Bearer ' + user.token },
    payload,
  });
  expect(r.statusCode, r.statusCode === 200 ? '' : r.body).toBe(status);
  if (status === 200) TableDetail.parse(r.json());
  return r;
}
async function body(user = ben, adventure = next) {
  const state = await campaign(user);
  const choice = state.adventures.find((a) => a.listing.id === adventure);
  if (!choice) throw Error('no choice ' + adventure);
  return { game_number: state.game_number, adventure, version: choice.version };
}
const ask = async (user = ben, adventure = next, status = 200) =>
  post(user, 'campaign/go-on', await body(user, adventure), status);
const answer = async (user: TestUser, choice = 'agree', status = 200) => {
  const q = (await campaign(user)).question;
  if (!q) throw Error('missing question');
  return post(user, 'questions/' + q.id + '/answers', { answer: choice, version: q.version }, status);
};
async function play(users = [ben], adventure_id = start) {
  const table = await createGame(ben, adventure_id);
  id = table.id;
  for (const u of users) {
    if (u !== ben) await u.client.joinTable(table.invite_code);
    const c = await createCharacter(u, u.name, 'fighter', 11, id);
    await u.client.addToRoster(id, c.id);
  }
  await ben.client.startGame(id, { adventure_id, seed: 5 });
}
async function win() {
  const result = await ctx().game.command(
    id,
    await ben.client.me(),
    'referee',
    commandFor(server, id, { command_type: 'complete_quest', quest_id: 'open_the_kingsway' } as const),
    'req_win',
  );
  expect(result.game.mode).toBe('victory');
}
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'bxvtt-campaign-'));
  clock = new HandClock();
  server = await startServer(
    { dataDir: dir, clock },
    {
      'toll.json': toll,
      'bell.json': bell,
      'marsh.json': marsh,
      'vale.json': vale(true),
      'alder.json': vale(false),
      'bad.json': bad,
    },
  );
  ben = await createUser(server, 'Ben');
  cy = await createUser(server, 'Cy');
  ana = await createUser(server, 'Ana');
});
afterEach(async () => {
  for (const t of tabs.splice(0)) t.close();
  vi.restoreAllMocks();
  await server.close();
  await rm(dir, { recursive: true, force: true });
});
async function gone(path: string) {
  expect((await bx().raw('GET', '/v1/' + path)).status, path).toBe(404);
}
async function cleaned() {
  await sweep();
  expect(db().all('SELECT * FROM leftovers')).toEqual([]);
  const calls = json<{ kind: string; answer?: { id?: string; session?: string } }[]>(row(), 'calls_json');
  for (const call of calls) {
    const value = call.answer;
    if (!value) continue;
    if (call.kind === 'save') await gone('saves/' + value.id);
    if (call.kind === 'restore') await gone('sessions/' + value.id);
    if (row().status !== 'done') {
      if (call.kind === 'convert') await gone('campaigns/' + value.id);
      if (call.kind === 'open') await gone('sessions/' + value.session);
    }
  }
}
it('3. both players go on after a win', async () => {
  await play([ben, cy]);
  const tab = await connect(server, cy, id);
  tabs.push(tab);
  await win();
  const before = await ben.client.getGame(id);
  await ask();
  await waitFor(() =>
    tab.messages.some((m) => CampaignMessage.safeParse(m).data?.campaign.question?.asker === 'Ben'),
  );
  await answer(cy);
  const party = (game: typeof before) => game.view.party.map((m) => [m.name, m.xp, m.inventory.purse]);
  for (const u of [ben, cy]) {
    const game = await u.client.getGame(id);
    expect(game.game_number).toBe((before.game_number ?? 0) + 1);
    expect(party(game)).toEqual(party(before));
    expect(game.seats).toEqual(before.seats);
    expect((await campaign(u)).visit?.adventure.listing.id).toBe(next);
  }
  const rows = db().all('SELECT * FROM campaigns');
  expect(rows).toHaveLength(1);
  const root = '/v1/campaigns/' + str(rows[0] ?? {}, 'id');
  const info = await bx().get<CampaignInfo>(root);
  expect(info.name.startsWith(str(row(), 'id') + ' ')).toBe(true);
  const calls = json<{ kind: string; answer?: CampaignInfo }[]>(row(), 'calls_json');
  const conversion = calls.find((c) => c.kind === 'convert')?.answer;
  if (!conversion) throw Error('missing conversion');
  expect(info.open_run?.key).toBe(
    db().get('SELECT key FROM campaign_adventures WHERE adventure_id=?', next)?.key,
  );
  expect(await bx().get(root + '/adventures', { limit: 100 })).toMatchObject({
    total: conversion.last_run ? 2 : 1,
  });
  await cleaned();
});
it('4. the act restores and leaves a copy of the numbered game after a restore', async () => {
  await play();
  const first = await body();
  const save = await ben.client.createSave(id, 'Town');
  const { game } = await ben.client.orderIn(first.game_number, () => ben.client.askToRestore(id, save.id));
  expect(game?.game_number).toBe(first.game_number + 1);
  await post(ben, 'campaign/go-on', first, 409);
  expect(row()).toEqual({});
  const tables = ctx().tables;
  const install = tables.setGame.bind(tables);
  const changes: string[] = [];
  vi.spyOn(tables, 'setGame').mockImplementation((table, next) => {
    if (next && tables.game(table)?.sessionId !== next.sessionId) changes.push(next.sessionId);
    install(table, next);
  });
  await ask();
  const visit = await ben.client.getGame(id);
  expect(visit.game_number).toBe(first.game_number + 2);
  expect(changes).toEqual([visit.session_id]);
  expect(row()).toMatchObject({ game_number: game?.game_number, session_id: game?.session_id });
  const calls = json<{ kind: string; path: string; answer: { id: string } }[]>(row(), 'calls_json');
  const copy = calls.find((c) => c.kind === 'restore');
  expect(copy?.path).toBe('/v1/saves/' + calls.find((c) => c.kind === 'save')?.answer.id + '/restore');
  expect(calls.find((c) => c.kind === 'leave')?.path).toBe('/v1/sessions/' + copy?.answer.id + '/commands');
  await expect(
    ben.client.orderIn(game?.game_number, () => ben.client.askToRestore(id, save.id)),
  ).rejects.toMatchObject({ problem: { code: 'revision_conflict' } });
});

it('4. one departure by Ben precedes the new game', async () => {
  await play();
  await ask();
  const { entries } = await ben.client.getFeed(id, { limit: 100 });
  const left = entries.filter((e) => e.kind === 'game' && e.command_type === 'leave_adventure');
  expect(left).toHaveLength(1);
  expect(entries.slice(-2)).toMatchObject([
    { kind: 'game', user_id: ben.id, events: [{ code: 'session.adventure.left' }] },
    { kind: 'system', code: 'game_started', user_id: ben.id },
  ]);
});

const writes = ['saves', 'restore', 'commands', 'campaign', 'adventures', 'runs'];
function problem(status: number, code: string): BxapiRawResponse {
  return {
    status,
    body: {
      status,
      code,
      detail: 'private reason',
      rejections: [{ code: 'session.start.expedition_open', params: { name: 'private reason' } }],
    },
    headers: new Headers(),
  };
}
function intercept(
  step: string,
  work: (send: () => Promise<BxapiRawResponse>, path: string) => Promise<BxapiRawResponse>,
) {
  const raw = bx().raw.bind(bx());
  let hit = false;
  return vi.spyOn(bx(), 'raw').mockImplementation(async (method, path, options) => {
    const send = () => raw(method, path, options);
    if (!hit && method === 'POST' && options?.idempotencyKey && path.endsWith('/' + step)) {
      hit = true;
      return work(send, path);
    }
    return send();
  });
}
function lost() {
  return new BxapiUnreachable('lost', true);
}
async function before() {
  await play();
  const save = await ben.client.createSave(id, 'Town');
  await ben.client.askToRestore(id, save.id);
  expect((await ben.client.listSaves(id)).items.some((s) => s.autosave)).toBe(true);
  return {
    game: await ben.client.getGame(id),
    saves: await ben.client.listSaves(id),
    feed: await ben.client.getFeed(id),
  };
}
async function unchanged(old: Awaited<ReturnType<typeof before>>) {
  expect(await ben.client.getGame(id)).toEqual(old.game);
  expect(await ben.client.listSaves(id)).toEqual(old.saves);
  expect(await ben.client.getFeed(id)).toEqual(old.feed);
  expect(await bx().get('/v1/sessions/' + old.game.session_id)).toMatchObject({
    revision: old.game.revision,
  });
  expect(db().all('SELECT * FROM campaigns')).toEqual([]);
  await cleaned();
}

it.each(writes)('5. refusal of %s costs no progress', async (step) => {
  const old = await before();
  const status = step === 'saves' ? 507 : step === 'adventures' ? 422 : 409;
  if (step !== 'adventures')
    intercept(step, async () => {
      if (step === 'commands')
        return {
          status: 200,
          headers: new Headers(),
          body: { accepted: false, rejections: [{ code: 'session.command.wrong_mode' }] },
        };
      return problem(
        status,
        step === 'saves' ? 'storage_full' : step === 'campaign' ? 'hand_off_refused' : 'campaign_refused',
      );
    });
  const response = await ask(ben, step === 'adventures' ? 'sample:bad' : next, status);
  expect(response.body).not.toContain('private reason');
  if (step === 'saves')
    expect(response.json()).toMatchObject({
      code: 'bxapi_storage_full',
      act: 'go_on',
      detail: 'The game service needs more storage. Ask the server host to raise its storage limit.',
    });
  expect(row().status).toBe('refused');
  await unchanged(old);
});

it.each([
  ['campaign.run.limit', 1, 'The party has reached its limit of 1 visit.'],
  ['campaign.run.limit', 8, 'The party has reached its limit of 8 visits.'],
  ['campaign.over', 0, "This party's adventures are over."],
  ['campaign.adventure.unplaced', 0, "This adventure has no place on the party's map."],
  ['session.start.adventure_state_invalid', 0, "The game can't read this adventure's saved progress."],
  [
    'session.start.party_invalid',
    0,
    'The party or town records contain errors. Ask the server host to check the game service.',
  ],
  ['campaign.run.mismatch', 0, "That didn't work."],
  ['campaign.adventure.unknown', 0, "That didn't work."],
  ['session.start.party_fallen', 0, ''],
  ['session.hand_off.still_playing', 0, ''],
] as const)('5. the public refusal for %s with limit %i', async (code, limit, detail) => {
  await play();
  const handOff = code.startsWith('session.');
  intercept(handOff ? 'campaign' : 'runs', async () => {
    const reply = problem(409, handOff ? 'hand_off_refused' : 'campaign_refused');
    return {
      ...reply,
      body: { ...(reply.body as object), rejections: [{ code, params: { limit, secret: 'private' } }] },
    };
  });
  const response = await ask(ben, next, 409);
  expect(response.json()).toMatchObject({ detail });
  expect(response.body).not.toContain('private');
});

function remember(reply: BxapiRawResponse, step: string) {
  const data = reply.body as { id: string; session?: { id: string } };
  return step === 'saves'
    ? 'saves/' + data.id
    : step === 'campaign'
      ? 'campaigns/' + data.id
      : step === 'restore'
        ? 'sessions/' + data.id
        : step === 'runs'
          ? 'sessions/' + data.session?.id
          : null;
}
it.each(writes)('6. losing the reply to %s costs no progress', async (step) => {
  const old = await before();
  let made: string | null = null;
  intercept(step, async (send) => {
    made = remember(await send(), step);
    throw lost();
  });
  await ask(ben, next, 503);
  expect(row().status).toBe('refused');
  await unchanged(old);
  if (made) await gone(made);
});

async function restart() {
  await server.close({ keepInBxapi: true });
  vi.restoreAllMocks();
  server = await startServer({ dataDir: dir });
  ben.client = hearing(server, new BxvttClient({ baseUrl: server.url, token: ben.token }));
}
it.each(writes)('7. a restart cancels the unfinished %s', async (step) => {
  const old = await before();
  let made: string | null = null;
  intercept(step, async (send) => {
    const reply = await send();
    made = remember(reply, step);
    // After this answer the process cannot write another byte of its database.
    vi.spyOn(db(), 'run').mockImplementation(() => {
      throw Error('stopped');
    });
    return reply;
  });
  const payload = await body();
  await server.server.app.inject({
    method: 'POST',
    url: '/api/tables/' + id + '/campaign/go-on',
    headers: { authorization: 'Bearer ' + ben.token },
    payload,
  });
  expect(row().status).toBe('pending');
  vi.restoreAllMocks();
  await restart();
  expect(row()).toMatchObject({ status: 'cancelled', recovered: 1 });
  await unchanged(old);
  if (made) await gone(made);
});
it('8. the last commit survives a restart before notification', async () => {
  await play();
  const old = await ben.client.getGame(id);
  const cleanup = ctx().campaigns?.cleanup;
  if (!cleanup) throw Error();
  vi.spyOn(cleanup, 'sweep').mockResolvedValue(undefined);
  vi.spyOn(ctx().game, 'hold').mockImplementationOnce(() => {
    throw Error('stopped');
  });
  await ask();
  expect(row().status).toBe('done');
  await restart();
  expect((await campaign()).lasting).toBe(true);
  await cleaned();
  await gone('sessions/' + old.session_id);
});
it('9. a refused add leaves a won game free to try another adventure', async () => {
  await play();
  await win();
  const refusal = await ask(ben, 'sample:bad', 422);
  expect(refusal.body).toContain("locations don't fit");
  await cleaned();
  const first = row().calls_json;
  await ask();
  expect(row().status).toBe('done');
  expect(row().calls_json).not.toEqual(first);
  await cleaned();
});
it.each([start, 'sample:alder'])('10. the visit from %s begins in the town on the map', async (source) => {
  await play([ben], source);
  const state = await campaign();
  const choice = state.adventures.find((a) => a.listing.id === 'sample:vale');
  expect(choice?.losses.map((l) => l.code)).toEqual(
    source === start ? ['leaves', 'starts_over'] : ['leaves', 'starts_over', 'chart', 'place'],
  );
  await ask(ben, 'sample:vale');
  const game = await ben.client.getGame(id);
  expect(game.mode).toBe('town');
  expect(game.view.town_name).toBe('Hazel');
  expect(game.view.travel?.chart.name).toBe('The Vale');
});

it('10. each waiting character stays in the town where the party left them', async () => {
  await play([ben, cy, ana], 'sample:alder');
  const leave = async (user: TestUser) => {
    const member = (await user.client.getGame(id)).view.party.find((m) => m.name === user.name);
    if (!member) throw Error('missing character');
    const result = await user.client.sendCommand(id, {
      command_type: 'leave_behind',
      character_id: member.id,
    });
    expect(result.accepted).toBe(true);
  };
  await leave(cy);
  const moved = await ctx().game.command(
    id,
    await ben.client.me(),
    'referee',
    commandFor(server, id, {
      command_type: 'place_party',
      location: { kind: 'town', town_id: 'hazel' },
    } as const),
    'req_move',
  );
  expect(moved.game.view.town_name).toBe('Hazel');
  await leave(ana);
  const offers = (await campaign()).adventures;
  const waiting = (destination: string) =>
    offers.find((a) => a.listing.id === destination)?.losses.filter((l) => l.code === 'waiting');
  expect(waiting('sample:vale')).toEqual([
    { code: 'waiting', town: 'Alder', characters: ['Cy'] },
    { code: 'waiting', town: 'Hazel', characters: ['Ana'] },
  ]);
  expect(waiting(next)).toEqual([]);
});

it('10. a missing file leaves the other adventures on offer after a restart', async () => {
  await play([ben, cy], 'sample:alder');
  const { adventure } = await cy.client.addPlayableAdventure(JSON.parse(marsh));
  const ids = async (user: TestUser) => (await campaign(user)).adventures.map((a) => a.listing.id);
  const before = await ids(ben);
  expect(await ids(cy)).toContain(adventure.id);
  expect((await bx().raw('DELETE', '/v1/adventures/' + adventure.id)).status).toBe(204);
  await restart();
  cy.client = hearing(server, new BxvttClient({ baseUrl: server.url, token: cy.token }));
  expect(await ids(ben)).toEqual(before);
  expect((await campaign()).going_on?.can).toBe(true);
  expect(await ids(cy)).not.toContain(adventure.id);
});

it('10. a missing destination stays off a mapless game’s list until its owner replaces it', async () => {
  await play();
  const missing = await ben.client.rollPlayableAdventure({ town: 'Mist' });
  const request = await body(ben, missing.id);
  expect((await bx().raw('DELETE', '/v1/adventures/' + missing.id)).status).toBe(204);
  const calls = vi.spyOn(bx(), 'raw');
  await post(ben, 'campaign/go-on', request, 409);
  expect((await campaign()).adventures.map((a) => a.listing.id)).not.toContain(missing.id);
  await post(ben, 'campaign/go-on', request, 409);
  expect(calls.mock.calls.filter(([, p]) => p.endsWith(missing.id + '/parsed'))).toHaveLength(1);
  await ben.client.removePlayableAdventure(missing.id);
  const replacement = await ben.client.rollPlayableAdventure({ town: 'Mist' });
  expect((await campaign()).adventures.map((a) => a.listing.id)).toContain(replacement.id);
});

it.each([null, 12])('10. a missing file stays off the list until retry, Retry-After %s', async (delay) => {
  const adventure = await cy.client.rollPlayableAdventure({ town: 'Mist' });
  const path = '/v1/adventures/' + adventure.id + '/parsed';
  const raw = bx().raw.bind(bx());
  let reads = 0;
  const calls = vi.spyOn(bx(), 'raw').mockImplementation(async (method, url, options) => {
    if (url === path && ++reads === 1) {
      const response = problem(404, 'not_found');
      if (delay) response.headers.set('Retry-After', String(delay));
      return response;
    }
    return raw(method, url, options);
  });
  await play([ben, cy], 'sample:alder');
  calls.mockClear();
  const ids = async (user: TestUser) => (await campaign(user)).adventures.map((a) => a.listing.id);
  const before = await ids(ben);
  expect(await ids(cy)).not.toContain(adventure.id);
  await ask(ben, 'sample:vale');
  await answer(cy, 'refuse');
  clock.move((delay ?? 60) * 1000 - 1);
  expect(await ids(ben)).toEqual(before);
  expect(await ids(cy)).not.toContain(adventure.id);
  expect(reads).toBe(1);
  clock.move(1);
  expect(await ids(cy)).toContain(adventure.id);
  expect(await ids(cy)).toContain(adventure.id);
  expect(reads).toBe(2);
  expect(calls.mock.calls.filter(([, p]) => p.endsWith('/parsed') && p !== path)).toEqual([]);
});

it('10. the same parsed map fits when the file omits a default', async () => {
  const sample = JSON.parse(vale(true)) as { payload: { setting: { dawn_hour?: number } } };
  delete sample.payload.setting.dawn_hour;
  await writeFile(join(dir, 'adventures', 'vale.json'), JSON.stringify(sample));
  const calls = vi.spyOn(bx(), 'raw');
  await play([ben], 'sample:alder');
  const source = ctx().game.held(id)?.source?.adventure_id;
  await ask(ben, 'sample:vale');
  const party = db().get('SELECT * FROM campaigns');
  expect(party?.map_adventure_id).toBe(source);
  const files = db().all('SELECT bxapi_id,map_hash FROM campaign_adventures');
  expect(files).toHaveLength(2);
  for (const file of files) {
    const path = '/v1/adventures/' + str(file, 'bxapi_id') + '/parsed';
    expect(calls.mock.calls.filter(([, p]) => p === path)).toHaveLength(1);
  }
  const { payload } = await bx().get<{ payload: { setting: object } }>(
    '/v1/campaigns/' + str(party ?? {}, 'id') + '/document',
  );
  const keys = new Set<string>();
  JSON.stringify(payload.setting, (key, value: unknown) => {
    keys.add(key);
    return value;
  });
  const hash = createHash('sha256')
    .update(JSON.stringify(payload.setting, [...keys].sort()))
    .digest('hex');
  expect(party?.map_hash).toBe(hash);
  for (const file of files) expect(file.map_hash).toBe(hash);
  const state = await campaign();
  const original = state.adventures.find((a) => a.listing.id === 'sample:alder');
  expect(original).toBeDefined();
  expect(original?.fits).not.toBe(false);
  expect(JSON.stringify(ben.received)).not.toContain(hash);
  expect(JSON.stringify(state)).not.toContain('dawn_hour');
});

it('11. two tabs can start only one campaign', async () => {
  await play();
  await win();
  const payload = await body();
  const press = () =>
    server.server.app.inject({
      method: 'POST',
      url: '/api/tables/' + id + '/campaign/go-on',
      headers: { authorization: 'Bearer ' + ben.token },
      payload,
    });
  const replies = await Promise.all([press(), press()]);
  expect(replies.map((r) => r.statusCode).sort()).toEqual([200, 409]);
  expect(replies.find((r) => r.statusCode === 409)?.body).toContain(CHANGED_BEFORE);

  await cleaned();
  expect(db().all('SELECT * FROM campaigns')).toHaveLength(1);
});

it('11. the database refuses a second server with no shared lock', async () => {
  await play();
  await win();
  await ctx().adventures.resolve(id, next);
  const payload = await body();
  const other = await startServer({ dataDir: dir });
  const second = other.server.ctx;
  const resolving = gate<void>(),
    release = gate<void>(),
    saving = gate<void>(),
    finish = gate<void>();
  // Hold every review on the second server until the first server has written its act.
  await second.game.current(id);
  await second.game.locked(id, async () => undefined);
  second.campaigns?.close();
  vi.spyOn(second.game, 'locked').mockImplementationOnce((_table, fn) => fn());
  const resolve = second.adventures.resolve.bind(second.adventures);
  vi.spyOn(second.adventures, 'resolve').mockImplementation(async (...args) => {
    const destination = await resolve(...args);
    resolving.resolve();
    await release.promise;
    return destination;
  });
  const run = vi.spyOn(second.db, 'run');
  intercept('saves', async (send) => {
    saving.resolve();
    await finish.promise;
    return send();
  });
  const press = async (target: TestServer) =>
    target.server.app.inject({
      method: 'POST',
      url: '/api/tables/' + id + '/campaign/go-on',
      headers: { authorization: 'Bearer ' + ben.token },
      payload,
    });
  try {
    const duplicate = press(other);
    expect(await Promise.race([resolving.promise, duplicate.then((r) => r.body)])).toBeUndefined();
    const first = press(server);
    expect(await Promise.race([saving.promise, first.then((r) => r.body)])).toBeUndefined();
    release.resolve();
    expect((await duplicate).statusCode).toBe(409);
    const insert = run.mock.calls.findIndex(([sql]) => sql.includes('INSERT INTO acts'));
    expect(insert).toBeGreaterThanOrEqual(0);
    expect(run.mock.results[insert]?.value).toBe(0);
    finish.resolve();
    expect((await first).statusCode).toBe(200);
    expect(db().all('SELECT * FROM acts')).toHaveLength(1);
    await cleaned();
  } finally {
    release.resolve();
    finish.resolve();
    await other.close({ keepInBxapi: true });
  }
});

it.each(['game_number', 'session_id', 'campaign_id'])(
  '11. the visit is superseded if %s changes before the commit',
  async (field) => {
    await play();
    const old = await ben.client.getGame(id);
    const feed = await ben.client.getFeed(id);
    const replacement = field === 'game_number' ? (old.game_number ?? 0) + 1 : 'another';
    intercept('runs', async (send) => {
      const reply = await send();
      db().run(`UPDATE tables SET ${field}=? WHERE id=?`, replacement, id);
      return reply;
    });
    try {
      const result = await ask(ben, next, 409);
      expect(result.body).toContain(CHANGED_BEFORE);
      expect(row().status).toBe('superseded');
      expect(ctx().tables.row(id)?.[field]).toBe(replacement);
      expect(db().all('SELECT id FROM campaigns')).toEqual([]);
      expect(await ben.client.getFeed(id)).toEqual(feed);
    } finally {
      db().run(
        'UPDATE tables SET game_number=?,session_id=?,campaign_id=NULL WHERE id=?',
        old.game_number ?? 0,
        old.session_id,
        id,
      );
    }
    await cleaned();
  },
);

it('12. cleanup confirms copy deletion before deleting the campaign', async () => {
  await play();
  delayCleanup();
  const held = gate<() => Promise<BxapiRawResponse>>();
  const spy = intercept('campaign', async (send) => {
    held.resolve(send);
    throw lost();
  });
  await ask(ben, next, 503);
  spy.mockRestore();
  const release = await held.promise;
  const raw = bx().raw.bind(bx());
  let late: BxapiRawResponse | undefined;
  let removed = '';
  vi.spyOn(bx(), 'raw').mockImplementation(async (method, path, options) => {
    const reply = await raw(method, path, options);
    if (method === 'DELETE' && path.startsWith('/v1/campaigns/')) {
      removed = path;
      late = await release();
    }
    return reply;
  });
  await cleaned();
  if (late?.status === 201) await raw('DELETE', '/v1/campaigns/' + (late.body as CampaignInfo).id);
  expect(late?.status).toBe(404);
  expect((await bx().raw('GET', removed)).status).toBe(404);
});

function delayCleanup() {
  const cleanup = ctx().campaigns?.cleanup;
  if (!cleanup) throw Error();
  return vi.spyOn(cleanup, 'sweep').mockResolvedValueOnce(undefined);
}
it.each([false, true])(
  '13. the lost first save leaves a job even with no known IDs, interrupted %s',
  async (interrupted) => {
    await play();
    delayCleanup();
    const saved = gate<string>();
    const spy = intercept('saves', async (send) => {
      saved.resolve(((await send()).body as { id: string }).id);
      throw lost();
    });
    await ask(ben, next, 503);
    expect(db().get('SELECT made_json FROM leftovers')).toEqual({ made_json: '{}' });
    const save = await saved.promise;
    const log = vi.spyOn(ctx().log, 'error');
    if (interrupted) {
      const first = spy.mock.calls.find(([m, p]) => m === 'POST' && p.endsWith('/saves'));
      spy.mockRestore();
      const raw = bx().raw.bind(bx());
      const sends = vi
        .spyOn(bx(), 'raw')
        .mockImplementation(async (m, p, o) =>
          p === first?.[1] ? problem(409, 'idempotency_key_interrupted') : raw(m, p, o),
        );
      await sweep();
      expect(db().all('SELECT * FROM leftovers')).toHaveLength(1);
      const time = ctx().config.clock.now();
      vi.spyOn(ctx().config.clock, 'now').mockReturnValue(time + 23 * 3600000);
      await sweep();
      await sweep();
      expect(sends.mock.calls.filter(([, p]) => p === first?.[1])).toHaveLength(1);
      expect(log).toHaveBeenCalledTimes(1);
      expect(log).toHaveBeenCalledWith(
        expect.objectContaining({ table: id, session: row().session_id, possible: 'save' }),
        expect.any(String),
      );
      await ctx().janitor.remove('save', save);
    } else await sweep();
    await gone('saves/' + save);
    expect(db().all('SELECT * FROM leftovers')).toHaveLength(0);
  },
);
it('14. the save goes before the restore is replayed', async () => {
  await play();
  const spy = intercept('restore', async (send) => {
    await send();
    throw lost();
  });
  await ask(ben, next, 503);
  await cleaned();
  const paths = spy.mock.calls.map(([method, path]) => method + ' ' + path);
  const restores = spy.mock.calls.filter(([, p]) => p.endsWith('/restore'));
  expect(restores).toHaveLength(2);
  expect(restores[1]?.[2]?.idempotencyKey).toBe(restores[0]?.[2]?.idempotencyKey);
  expect(paths.findIndex((p) => p.startsWith('DELETE /v1/saves/'))).toBeLessThan(
    paths.findLastIndex((p) => p.endsWith('/restore')),
  );
});
it('15. cleanup spares an unlisted campaign with another name', async () => {
  await play();
  delayCleanup();
  let path = '';
  intercept('campaign', async (send) => {
    const reply = await send();
    path = '/v1/campaigns/' + (reply.body as CampaignInfo).id;
    throw lost();
  });
  await ask(ben, next, 503);
  try {
    expect(db().all('SELECT id FROM campaigns')).toEqual([]);
    await bx().request('PATCH', path, { body: { name: 'Another party' } });
    const log = vi.spyOn(ctx().log, 'error');
    await cleaned();
    expect(await bx().get(path)).toMatchObject({ name: 'Another party' });
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ act: row().id }), expect.any(String));
  } finally {
    await bx().raw('DELETE', path);
  }
});

it.each([
  ['pending', 'copy'],
  ['failed', 'session'],
])('15. cleanup spares a %s act’s %s on both passes', async (status, field) => {
  await play();
  await ask();
  await cleaned();
  const save = await ben.client.createSave(id, 'Town');
  const restored = await bx().post<{ id: string }>('/v1/saves/' + save.id + '/restore', {});
  const campaignId = str(ctx().tables.row(id) ?? {}, 'campaign_id');
  try {
    db().run(
      'UPDATE acts SET status=?,ended_at=NULL,made_json=? WHERE table_id=?',
      status,
      JSON.stringify({ [field]: restored.id }),
      id,
    );
    db().run("UPDATE campaigns SET state='deleting' WHERE id=?", campaignId);
    await sweep();
    await gone('campaigns/' + campaignId);
    expect(await bx().get('/v1/sessions/' + restored.id)).toMatchObject({ id: restored.id });
    expect(db().all('SELECT id FROM campaigns')).toEqual([]);
  } finally {
    db().run("UPDATE acts SET status='done' WHERE table_id=?", id);
    await ctx().janitor.remove('session', restored.id);
  }
});

it('15. a conflict cannot give cleanup another party', async () => {
  await play();
  await ask();
  const kept = str(db().get('SELECT id FROM campaigns') ?? {}, 'id');
  await play();
  delayCleanup();
  const previous = intercept('campaign', async () => {
    throw lost();
  });
  await ask(ben, next, 503);
  previous.mockRestore();
  const log = vi.spyOn(ctx().log, 'error');
  const raw = bx().raw.bind(bx());
  vi.spyOn(bx(), 'raw').mockImplementation(async (m, p, o) =>
    p.endsWith('/campaign')
      ? {
          ...problem(409, 'session_in_campaign'),
          body: { status: 409, code: 'session_in_campaign', campaign_id: kept },
        }
      : raw(m, p, o),
  );
  await sweep();
  expect(log).toHaveBeenCalledWith(expect.objectContaining({ campaign: kept }), expect.any(String));
  expect(await bx().get('/v1/campaigns/' + kept)).toMatchObject({ id: kept });
  await cleaned();
});
it.each([false, true])(
  '16. arrivals have a say and an absent asker withdraws, withdraw %s',
  async (withdraw) => {
    await play([ben, cy, ana]);
    await ana.client.setAway(id, true);
    await ask(cy);
    expect((await campaign(ana)).question).toBeNull();
    await ana.client.setAway(id, false);
    await answer(ben);
    expect((await campaign(cy)).question?.waiting).toEqual(['Ana']);
    expect(db().all('SELECT * FROM acts')).toEqual([]);
    if (withdraw) await cy.client.setAway(id, true);
    else await answer(ana);
    await ctx().game.locked(id, async () => undefined);
    for (const user of [ben, cy, ana]) {
      const state = await campaign(user);
      expect(state.question).toBeNull();
      expect(state.lasting).toBe(!withdraw);
    }
  },
);
it('16. Ben alone gets his new file during Cy’s question and everyone gets fresh lists on refusal', async () => {
  await play([ben, cy, ana]);
  const [mine, other] = await Promise.all([connect(server, ben, id), connect(server, cy, id)]);
  tabs.push(mine, other);
  await ask(cy);
  await answer(ben);
  const latest = (tab: TestConnection) => {
    for (const message of tab.messages.toReversed()) {
      const parsed = CampaignMessage.safeParse(message);
      if (parsed.success) return parsed.data;
    }
    return undefined;
  };
  await waitFor(() => latest(mine)?.campaign.question?.agreed === true);
  const before = latest(mine)?.campaign.question;
  const { adventure } = await ben.client.addPlayableAdventure(JSON.parse(marsh));
  const hasFile = () => latest(mine)?.campaign.adventures.some((a) => a.listing.id === adventure.id);
  await waitFor(() => !!hasFile());
  expect(latest(mine)?.campaign.question).toEqual(before);
  expect(JSON.stringify(other.messages)).not.toContain(adventure.id);
  await writeFile(join(dir, 'adventures', 'extra.json'), marsh);
  await answer(ana, 'refuse');
  await waitFor(() => [mine, other].every((t) => latest(t)?.ended?.reason === 'refused'));
  for (const tab of [mine, other])
    expect(latest(tab)?.campaign.adventures.some((a) => a.listing.id === 'sample:extra')).toBe(true);
  expect(hasFile()).toBe(true);
  expect(JSON.stringify(other.messages)).not.toContain(adventure.id);
  await ask(cy);
  await ben.client.removePlayableAdventure(adventure.id);
  await waitFor(() => hasFile() === false);
  expect(latest(mine)?.campaign.question?.asker).toBe('Cy');
});

it('16. a quiet question makes no requests until something changes', async () => {
  await play([ben, cy, ana], 'sample:alder');
  await cy.client.addPlayableAdventure(JSON.parse(marsh));
  await ask(cy);
  await ctx().game.locked(id, async () => undefined);
  const calls = vi.spyOn(bx(), 'raw');
  for (let i = 0; i < 5; i++) {
    clock.move(1000);
    clock.run();
    await ctx().game.locked(id, async () => undefined);
  }
  expect(calls).not.toHaveBeenCalled();
  await answer(ben);
  await ben.client.createSave(id, 'Town');
  await ctx().game.locked(id, async () => undefined);
  expect(calls.mock.calls.filter(([, p]) => p.endsWith('/parsed') || p.endsWith('/preview'))).toEqual([]);
  calls.mockClear();
  expect((await ben.client.sendCommand(id, { command_type: 'set_out' })).accepted).toBe(true);
  await ctx().game.locked(id, async () => undefined);
  expect(calls.mock.calls.filter(([, p]) => p.endsWith('/parsed'))).toHaveLength(0);
  expect(calls.mock.calls.filter(([, p]) => p.endsWith('/commands/preview'))).toHaveLength(1);
});

it.each(['preview', 'parsed', 'unreachable'])(
  '16. an unanswered read preserves the question and earlier votes, %s',
  async (failure) => {
    await play([ben, cy, ana]);
    const adventure = await cy.client.rollPlayableAdventure({ town: 'Mist' });
    const payload = await body(cy, adventure.id);
    const raw = bx().raw.bind(bx());
    const failRead = () =>
      vi.spyOn(bx(), 'raw').mockImplementation(async (method, path, options) => {
        if (failure === 'unreachable' && (path.endsWith('/parsed') || path.endsWith('/preview')))
          throw lost();
        if (path.endsWith('/' + failure)) return problem(503, 'database_busy');
        return raw(method, path, options);
      });
    const unavailable =
      "The server can't reach the game service. Ask the server host to check that it's running.";
    if (failure !== 'preview') {
      const failed = failRead();
      const result = await post(cy, 'campaign/go-on', payload, failure === 'unreachable' ? 503 : 409);
      failed.mockRestore();
      if (failure === 'unreachable')
        expect(result.json()).toMatchObject({ code: 'bxapi_unavailable', detail: unavailable });
      else
        expect(result.json()).toMatchObject({
          code: 'campaign_busy',
          detail: 'The game is busy with another action.',
        });
      expect((await campaign(cy)).question).toBeNull();
      expect(row()).toEqual({});
      if (failure === 'parsed') return;
    }
    await post(cy, 'campaign/go-on', payload);
    await answer(ben);
    const question = (await campaign(ana)).question;
    if (!question) throw Error('missing question');
    const failed = failRead();
    const change = await ctx().game.command(
      id,
      await ben.client.me(),
      'referee',
      commandFor(server, id, {
        command_type: 'grant_coins',
        character_id: 'character-0001',
        coins: { gp: 1 },
      } as const),
      'req_coins',
    );
    expect(change.accepted).toBe(true);
    await ctx().game.locked(id, async () => undefined);
    expect((await campaign(ana)).question).toEqual(question);
    const result = await post(
      ana,
      'questions/' + question.id + '/answers',
      { answer: 'agree', version: question.version },
      failure === 'unreachable' ? 503 : 409,
    );
    failed.mockRestore();
    if (failure === 'unreachable')
      expect(result.json()).toMatchObject({ code: 'bxapi_unavailable', detail: unavailable });
    else
      expect(result.json()).toMatchObject({
        code: 'campaign_busy',
        detail: 'The game is busy with another action.',
      });
    expect((await campaign(ana)).question).toEqual(question);
    expect((await campaign(ben)).question?.agreed).toBe(true);
    expect((await campaign(cy)).question?.confirmed).toBe(true);
    expect(db().all('SELECT id FROM acts')).toEqual([]);
    await answer(ana);
    expect(row().status).toBe('done');
  },
);

it('16. a failed check leaves new facts for the asker to confirm again', async () => {
  await play([ben, cy]);
  await ask(cy);
  await ben.client.createSave(id, 'Town');
  const request = await body(cy);
  const prior = (await campaign(cy)).question;
  expect(prior?.confirmed).toBe(false);
  const raw = bx().raw.bind(bx());
  const failed = vi.spyOn(bx(), 'raw').mockImplementation(async (method, path, options) => {
    if (path.endsWith('/commands/preview')) return problem(503, 'database_busy');
    return raw(method, path, options);
  });
  await ctx().game.command(
    id,
    await ben.client.me(),
    'referee',
    commandFor(server, id, {
      command_type: 'grant_coins',
      character_id: 'character-0001',
      coins: { gp: 1 },
    } as const),
    'req_coins',
  );
  await ctx().game.locked(id, async () => undefined);
  const result = await post(cy, 'campaign/go-on', request, 409);
  expect(result.json()).toMatchObject({
    code: 'campaign_busy',
    detail: 'The game is busy with another action.',
  });
  expect((await campaign(cy)).question).toEqual(prior);
  expect((await campaign(ben)).question).toBeNull();
  expect(row()).toEqual({});
  failed.mockRestore();
  await post(cy, 'campaign/go-on', request);
  await answer(ben);
  expect(row().status).toBe('done');
});

it('17. a new save voids the answers, including the asker’s', async () => {
  await play([ben, cy, ana]);
  await ask(cy);
  await answer(ben);
  const old = (await campaign(ana)).question;
  await ben.client.createSave(id, 'Town');
  const q = (await campaign(cy)).question;
  expect(q?.confirmed).toBe(false);
  expect(q?.losses).toContainEqual(expect.objectContaining({ code: 'saves' }));
  expect((await campaign(ana)).question).toBeNull();
  await post(ana, 'questions/' + old?.id + '/answers', { version: old?.version, answer: 'agree' }, 409);
  await ask(cy);
  await answer(ana);
  expect((await campaign(cy)).question?.waiting).toEqual(['Ben']);
});
it('18. replacing an unversioned file invalidates the card', async () => {
  await play([ben, cy]);
  const path = join(dir, 'adventures', 'bell.json');
  const file = bell.replace(/"document_version":\s*"[^"]*"/, '"document_version":""');
  await writeFile(path, file);
  await ask(cy);
  const before = (await campaign(ben)).question;
  await writeFile(path, file + '\n');
  await answer(ben, 'agree', 409);
  const after = (await campaign(cy)).question;
  expect(after?.confirmed).toBe(false);
  expect(after?.version).not.toBe(before?.version);
  expect((await campaign(ben)).question).toBeNull();
  expect(db().all('SELECT * FROM acts')).toEqual([]);
});
it('19. a refusal never shares a rolled dungeon', async () => {
  await play([ben, cy, ana]);
  await ana.client.setAway(id, true);
  const dungeon = await cy.client.rollPlayableAdventure({ town: 'Hidden hamlet' });
  const active = await connect(server, ben, id),
    away = await connect(server, ana, id);
  tabs.push(active, away);
  await ask(cy, dungeon.id);
  const q = (await campaign(ben)).question;
  expect(q?.title).toBe(dungeon.name);
  expect(q?.added_by).toBe('Cy');
  expect(q).not.toHaveProperty('adventure');
  // A separate client guesses the ID. The existing 404 echoes the guess.
  const probe = hearing(server, new BxvttClient({ baseUrl: server.url, token: ben.token }));
  await expect(probe.getPlayableAdventure(dungeon.id)).rejects.toMatchObject({
    problem: { code: 'not_found', id: dungeon.id },
  });
  await answer(ben, 'refuse');
  await expect(probe.getPlayableAdventure(dungeon.id)).rejects.toMatchObject({
    problem: { code: 'not_found', id: dungeon.id },
  });
  await waitFor(() =>
    active.messages.some((m) => CampaignMessage.safeParse(m).data?.ended?.reason === 'refused'),
  );
  const received = JSON.stringify([active.messages, ben.received]);
  for (const value of [dungeon.id, dungeon.description, ...dungeon.hooks, 'Hidden hamlet', '"rolled"'])
    if (value) expect(received).not.toContain(value);
  expect(JSON.stringify(away.messages)).not.toContain(dungeon.name);
  expect(db().all('SELECT * FROM acts')).toHaveLength(0);
});
it.each([false, true])(
  '20. removal while saving pins the file until the act ends, refusal %s',
  async (refused) => {
    await play();
    const { adventure } = await ben.client.addPlayableAdventure(JSON.parse(refused ? bad : bell));
    const reached = gate<void>(),
      release = gate<void>();
    intercept('saves', async (send) => {
      const response = await send();
      reached.resolve();
      await release.promise;
      return response;
    });
    const pending = ask(ben, adventure.id, refused ? 422 : 200);
    await reached.promise;
    try {
      await ben.client.removePlayableAdventure(adventure.id);
      await sweep();
      expect((await bx().raw('GET', '/v1/adventures/' + adventure.id)).status).toBe(200);
    } finally {
      release.resolve();
    }
    await pending;
    await sweep();
    if (refused) await gone('adventures/' + adventure.id);
    else expect((await campaign()).visit?.adventure.listing.id).toBe(adventure.id);
  },
);

it('5. bxapi refuses the conversion of a game that ended on the road', async () => {
  await play([ben], 'sample:marsh');
  const { game } = await ben.client.sendCommand(id, { command_type: 'set_out' });
  expect(game.view.expedition_open).toBe(true);
  expect((await campaign()).going_on?.leave.length).toBeGreaterThan(0);
  const leave = await bx().post<{ accepted: boolean }>('/v1/sessions/' + game.session_id + '/commands', {
    command_type: 'leave_adventure',
  });
  expect(leave.accepted).toBe(true);
  const live = await ctx().game.load(id, game.session_id);
  const result = await ask(ben, next, 409);
  expect(result.json()).toMatchObject({ code: 'hand_off_refused' });
  expect(await bx().get('/v1/sessions/' + live.sessionId)).toMatchObject({
    revision: live.revision,
    mode: 'left',
  });
  await cleaned();
});

it.each([
  [21, false],
  [22, true],
] as const)('%i. a lost conversion across a restart, missing map %s', async (_, missing) => {
  await play([ben, cy]);
  const { adventure } = await cy.client.addPlayableAdventure(JSON.parse(marsh));
  const path = '/v1/adventures/' + adventure.id;
  let campaignId = '';
  await ask(cy, adventure.id);
  const q = (await campaign(ben)).question;
  if (!q) throw Error();
  intercept('campaign', async (send) => {
    const reply = await send();
    campaignId = (reply.body as CampaignInfo).id;
    await cy.client.removePlayableAdventure(adventure.id);
    vi.spyOn(db(), 'run').mockImplementation(() => {
      throw Error('stopped');
    });
    return reply;
  });
  await server.server.app.inject({
    method: 'POST',
    url: '/api/tables/' + id + '/questions/' + q.id + '/answers',
    headers: { authorization: 'Bearer ' + ben.token },
    payload: { version: q.version, answer: 'agree' },
  });
  expect(row().status).toBe('pending');
  vi.restoreAllMocks();
  await server.close({ keepInBxapi: true });
  const raw = BxapiClient.prototype.raw;
  const busy = vi.spyOn(BxapiClient.prototype, 'raw').mockImplementation(async function (
    this: BxapiClient,
    m,
    p,
    o,
  ) {
    if (m === 'POST' && p.endsWith('/campaign')) return problem(409, 'session_busy');
    return raw.call(this, m, p, o);
  });
  server = await startServer({ dataDir: dir });
  await sweep();
  expect(row().status).toBe('cancelled');
  expect(db().get('SELECT map_adventure_id FROM leftovers')?.map_adventure_id).toBe(adventure.id);
  expect(await ctx().janitor.remove('adventure', adventure.id)).toBe(false);
  expect((await bx().raw('GET', path)).status).toBe(200);
  if (missing) expect((await bx().raw('DELETE', path)).status).toBe(204);
  busy.mockRestore();
  const spy = vi.spyOn(bx(), 'raw');
  await sweep();
  await cleaned();
  await gone('campaigns/' + campaignId);
  await gone('adventures/' + adventure.id);
  const conversions = spy.mock.calls.filter(([m, p]) => m === 'POST' && p.endsWith('/campaign'));
  expect(conversions).toHaveLength(missing ? 2 : 1);
  if (missing) expect(conversions[1]?.[2]?.body).not.toHaveProperty('map_adventure_id');
});
it('23. agreement alone never shares a file when the conversion fails', async () => {
  await play([ben, cy]);
  const { adventure } = await cy.client.addPlayableAdventure(JSON.parse(bell));
  await ask(cy, adventure.id);
  intercept('campaign', async () => problem(409, 'hand_off_refused'));
  await answer(ben, 'agree', 409);
  expect((await campaign(ben)).adventures.map((a) => a.listing.id)).not.toContain(adventure.id);
  expect((await campaign(cy)).adventures.find((a) => a.listing.id === adventure.id)?.private).toBe(true);
  await expect(ben.client.getPlayableAdventure(adventure.id)).rejects.toMatchObject({
    problem: { code: 'not_found' },
  });
  await cleaned();
});
it('5. a busy save repeats its key and an ended act cannot start again', async () => {
  await play();
  const spy = intercept('saves', async () => {
    const reply = problem(503, 'database_busy');
    reply.headers.set('Retry-After', '0');
    return reply;
  });
  await ask();
  const saves = spy.mock.calls.filter(([m, p]) => m === 'POST' && p.endsWith('/saves'));
  expect(saves).toHaveLength(2);
  expect(saves[0]?.[2]?.idempotencyKey).toBe(saves[1]?.[2]?.idempotencyKey);
  await post(ben, 'acts/' + str(row(), 'id') + '/retry', {
    game_number: (await campaign()).game_number,
    attempt: 0,
  });
  expect(db().all('SELECT * FROM acts')).toHaveLength(1);
  await cleaned();
});
it('8. a failure in the last transaction rolls the feed and game back together', async () => {
  const old = await before();
  const run = db().run.bind(db());
  vi.spyOn(db(), 'run').mockImplementation((sql, ...args) => {
    if (sql.includes('UPDATE acts SET made_json=json_remove')) throw Error('interrupted commit');
    return run(sql, ...args);
  });
  await ask(ben, next, 502);
  expect(row().status).toBe('refused');
  await unchanged(old);
});
it.each(['withdraw', 'lapse'])('19. a private question ends without sharing the file on %s', async (how) => {
  await play([ben, cy]);
  const { adventure } = await cy.client.addPlayableAdventure(JSON.parse(bell));
  const save = await ben.client.createSave(id, 'Town');
  await ask(cy, adventure.id);
  await expect(ben.client.askToRestore(id, save.id)).rejects.toMatchObject({
    problem: { code: 'question_pending', detail: 'Cy already asked to go on.' },
  });
  if (how === 'withdraw') await answer(cy, 'withdraw');
  else {
    const q = (await campaign(ben)).question;
    if (!q) throw Error();
    vi.spyOn(ctx().config.clock, 'now').mockReturnValue(Date.parse(q.ends_at) + 1001);
    await post(ben, 'questions/' + q.id + '/answers', { version: q.version, answer: 'agree' }, 409);
  }
  expect((await campaign(ben)).question).toBeNull();
  expect(JSON.stringify(ben.received)).not.toContain(adventure.id);
  expect(db().all('SELECT 1 FROM acts')).toEqual([]);
});
