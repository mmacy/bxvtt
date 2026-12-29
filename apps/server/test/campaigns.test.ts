import { createHash } from 'node:crypto';
import { BxvttClient } from '@bxvtt/shared/client';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { CampaignTableList, CampaignMessage, TableDetail, type CampaignState } from '@bxvtt/shared/protocol';
import { mapHash } from '../src/campaigns/maps';
import { finish, type Call } from '../src/campaigns/record';
import type { CampaignInfo, Adventure } from '@bxvtt/shared/bxapi';
import { BxapiClient, BxapiUnreachable, type BxapiRawResponse } from '../src/bxapi';
import {
  ORDER_HEADERS,
  hearing,
  commandFor,
  connect,
  createCharacter,
  createTable,
  createGame,
  createUser,
  received,
  startServer,
  waitFor,
  type TestServer,
  type TestUser,
  type TestConnection,
} from './helpers';
import { json, str } from '../src/db';
import { HandClock } from './tabs';
import { CHANGED_BEFORE } from '../src/game-words';

function gate<T>() {
  let resolve: (value: T) => void = () => {
    throw Error();
  };
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
const toll = await readFile(new URL('./fixtures/toll-without-map.adventure.json', import.meta.url), 'utf8');
const bell = await readFile(new URL('../../../adventures/the-drowned-bell.json', import.meta.url), 'utf8');
const marsh = (await readFile(new URL('./fixtures/marsh.adventure.json', import.meta.url), 'utf8')).replace(
  'The Grey Marsh',
  'Elsewhere',
);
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
  town.town.name = 'Millford';
  setting.towns.push({ ...town, id: 'hazel', at: '0504', town: { ...town.town, name: 'Hilltop' } });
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
  const state = (await user.client.getTable(id, { campaign: 'adventures' })).campaign;
  if (!state) throw Error('missing campaign');
  return state;
};
async function post(user: TestUser, path: string, payload: object, status = 200) {
  const r = await server.server.app.inject({
    method: 'POST',
    url: '/api/tables/' + id + '/' + path,
    headers: { ...ORDER_HEADERS, authorization: 'Bearer ' + user.token },
    payload: path.startsWith('questions/')
      ? { game_number: ctx().tables.gameNumber(id), ...payload }
      : payload,
  });
  expect(r.statusCode, r.statusCode === 200 ? '' : r.body).toBe(status);
  if (
    status === 200 &&
    path !== 'campaign/carry-on/preview' &&
    !(path === 'campaign/carry-on' && 'character_ids' in r.json<Record<string, unknown>>())
  )
    TableDetail.parse(r.json());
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
async function win(quest_id = 'open_the_kingsway') {
  const result = await ctx().game.command(
    id,
    await ben.client.me(),
    'referee',
    commandFor(server, id, { command_type: 'complete_quest', quest_id } as const),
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
  for (const act of db().all("SELECT id FROM acts WHERE status IN ('pending','failed')"))
    finish(ctx(), str(act, 'id'), 'cancelled');
  await sweep();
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
it('tells a player to refresh the adventure list after playing another turn', async () => {
  await play();
  const tab = await connect(server, ben, id);
  tabs.push(tab);
  expect((await campaign()).adventures.length).toBeGreaterThan(0);
  tab.messages.length = 0;
  await ben.client.sendCommand(id, { command_type: 'seek_retainers' });
  const { campaign: update } = await received(tab, 'campaign');
  expect(update.adventures_pending).toBe(true);
  expect(update.adventures).toEqual([]);
});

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
  expect(info.open_run).toMatchObject({ key: 'a2', number: 2 });
  expect(conversion.last_run).toMatchObject({ key: 'a1', number: 1, outcome: 'won' });
  expect((await campaign()).adventures.find((a) => a.listing.id === start)).toMatchObject({
    status: 'won',
    starts_over: false,
  });
  expect(await bx().get(root + '/adventures', { limit: 100 })).toMatchObject({
    total: 2,
    items: [{ key: 'a1' }, { key: 'a2' }],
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
  expect((await ben.client.listSaves(id)).items.map((s) => s.id)).toEqual([save.id]);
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
function refused(...codes: string[]) {
  return {
    ...problem(409, 'hand_off_refused'),
    body: {
      status: 409,
      code: 'hand_off_refused',
      detail: 'secret',
      rejections: codes.map((code) => ({ code, params: { id: 'secret', campaign: 'secret' } })),
    },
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
  ['session.start.party_fallen', 0, "That didn't work."],
  ['campaign.ruleset.field_fixed', 0, "That didn't work."],
  ['campaign.party.can_carry_on', 0, "That didn't work."],
  ['session.hand_off.still_playing', 0, "That didn't work."],
] as const)('5. the public refusal for %s with limit %i', async (code, limit, detail) => {
  await play();
  const handOff = [
    'session.start.party_fallen',
    'session.hand_off.still_playing',
    'campaign.party.can_carry_on',
    'campaign.ruleset.field_fixed',
  ].includes(code);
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
  expect((await ask(ben, next, 503)).json()).toMatchObject({ detail: 'The result is unknown.' });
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
    headers: { ...ORDER_HEADERS, authorization: 'Bearer ' + ben.token },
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
    source === start ? ['leaves', 'starts_over'] : ['leaves'],
  );
  await ask(ben, 'sample:vale');
  const game = await ben.client.getGame(id);
  expect(game.mode).toBe('town');
  expect(game.view.town_name).toBe(source === start ? 'Hilltop' : 'Millford');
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
  expect(moved.game.view.town_name).toBe('Hilltop');
  await leave(ana);
  expect((await campaign()).adventures.find((a) => a.listing.id === 'sample:vale')?.losses).toEqual([
    expect.objectContaining({ code: 'leaves', resumes: true }),
  ]);
  intercept('campaign', async () => refused('campaign.game.inconsistent'));
  await ask(ben, 'sample:vale');
  await answer(cy);
  await answer(ana, 'agree', 409);
  const offers = (await campaign()).adventures;
  const waiting = (destination: string) =>
    offers.find((a) => a.listing.id === destination)?.losses.filter((l) => l.code === 'waiting');
  expect(waiting('sample:vale')).toEqual([
    { code: 'waiting', town: 'Millford', characters: ['Cy'] },
    { code: 'waiting', town: 'Hilltop', characters: ['Ana'] },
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
  ctx().campaigns?.maps.forget(missing.id);
  const calls = vi.spyOn(bx(), 'raw');
  await post(ben, 'campaign/go-on', request, 409);
  expect((await campaign()).adventures.map((a) => a.listing.id)).not.toContain(missing.id);
  await post(ben, 'campaign/go-on', request, 409);
  expect(calls.mock.calls.filter(([, p]) => p.endsWith(missing.id + '/parsed'))).toHaveLength(2);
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
  const ids = async (user: TestUser) => (await campaign(user)).adventures.map((a) => a.listing.id);
  const before = await ids(ben);
  calls.mockClear();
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

it('32. the campaign map matches the session and parsed file when a default is omitted', async () => {
  const sample = JSON.parse(vale(false)) as { payload: { setting: { dawn_hour?: number } } };
  delete sample.payload.setting.dawn_hour;
  await writeFile(join(dir, 'adventures', 'alder.json'), JSON.stringify(sample));
  await writeFile(join(dir, 'adventures', 'third.json'), vale(true) + ' ');
  const calls = vi.spyOn(bx(), 'raw');
  await play([ben], 'sample:alder');
  const source = storedId(valeStart);
  expect(calls.mock.calls.filter(([, p]) => p.endsWith(source + '/parsed'))).toHaveLength(0);
  await ask(ben, 'sample:vale');
  const party = db().get('SELECT * FROM campaigns');
  expect(party?.map_adventure_id).toBeNull();
  expect(calls.mock.calls.filter(([, p]) => p === '/v1/campaigns/' + party?.id + '/document')).toHaveLength(
    1,
  );
  expect(choiceOf(await campaign(), 'sample:third')?.listing.id).toBe('sample:third');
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
  const parsed = await bx().get<{ setting: object }>('/v1/adventures/' + source + '/parsed');
  expect(parsed.setting).toEqual(payload.setting);
  const originalFile = await bx().get<{ payload: { setting: object } }>(
    '/v1/adventures/' + source + '/document',
  );
  expect(
    createHash('sha256')
      .update(JSON.stringify(originalFile.payload.setting, [...keys].sort()))
      .digest('hex'),
  ).not.toBe(hash);
  expect(choiceOf(await campaign(), 'sample:third')).not.toHaveProperty('fits');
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
      headers: { ...ORDER_HEADERS, authorization: 'Bearer ' + ben.token },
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
      headers: { ...ORDER_HEADERS, authorization: 'Bearer ' + ben.token },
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
  const copy = '/v1/sessions/' + json<{ copy: string }>(row(), 'made_json').copy;
  const calls = vi.spyOn(bx(), 'raw').mockImplementation(async (method, path, options) => {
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
  expect(calls.mock.calls.slice(0, 4).map(([m, p]) => [m, p])).toEqual([
    ['GET', copy],
    ['POST', copy + '/campaign'],
    ['DELETE', copy],
    ['GET', copy],
  ]);
  expect(calls.mock.calls[1]?.[2]?.body).toEqual(promotion()?.body);
  expect(calls.mock.calls[1]?.[2]?.idempotencyKey).toBeUndefined();
  expect((await bx().raw('GET', removed)).status).toBe(404);
});

function holdCleanup() {
  const cleanup = ctx().campaigns?.cleanup;
  if (!cleanup) throw Error();
  return vi.spyOn(cleanup, 'sweep').mockResolvedValue(undefined);
}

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
          body: { status: 409, code: 'session_in_campaign', campaign_id: kept, relation: 'ended_run' },
        }
      : raw(m, p, o),
  );
  await sweep();
  expect(log).toHaveBeenCalledWith(
    expect.objectContaining({ campaign: kept, relation: 'ended_run' }),
    expect.any(String),
  );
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
  await waitFor(() => latestCampaign(mine)?.campaign.question?.agreed === true);
  const before = latestCampaign(mine)?.campaign.question;
  const { adventure } = await ben.client.addPlayableAdventure(JSON.parse(marsh));
  const hasFile = () => latestCampaign(mine)?.campaign.adventures.some((a) => a.listing.id === adventure.id);
  await waitFor(() => !!hasFile());
  expect(latestCampaign(mine)?.campaign.question).toEqual(before);
  expect(JSON.stringify(other.messages)).not.toContain(adventure.id);
  await writeFile(join(dir, 'adventures', 'extra.json'), marsh);
  await answer(ana, 'refuse');
  await waitFor(() => [mine, other].every((t) => latestCampaign(t)?.ended?.reason === 'refused'));
  for (const tab of [mine, other])
    expect(latestCampaign(tab)?.campaign.adventures.some((a) => a.listing.id === 'sample:extra')).toBe(true);
  expect(hasFile()).toBe(true);
  expect(JSON.stringify(other.messages)).not.toContain(adventure.id);
  await ask(cy);
  await ben.client.removePlayableAdventure(adventure.id);
  await waitFor(() => hasFile() === false);
  expect(latestCampaign(mine)?.campaign.question?.asker).toBe('Cy');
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
      ctx().campaigns?.maps.forget(adventure.id);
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
    const { adventure } = await ben.client.addPlayableAdventure(JSON.parse(bell));
    const reached = gate<void>(),
      release = gate<void>();
    const raw = bx().raw.bind(bx());
    vi.spyOn(bx(), 'raw').mockImplementation(async (method, path, o) => {
      if (method === 'POST' && o?.idempotencyKey && refused && path.endsWith('/adventures'))
        return problem(422, 'content_invalid');
      const response = await raw(method, path, o);
      if (method === 'POST' && path.endsWith('/saves')) {
        reached.resolve();
        await release.promise;
      }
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

it('5. the road blocks a party-only conversion even after a game ends', async () => {
  await play([ben], 'sample:marsh');
  const { game } = await ben.client.sendCommand(id, { command_type: 'set_out' });
  expect(game.view.expedition_open).toBe(true);
  expect((await campaign()).going_on?.leave).toEqual([]);
  expect((await campaign()).adventures.find((a) => a.listing.id === next)?.leave).toEqual([
    "The expedition isn't over.",
  ]);
  const leave = await bx().post<{ accepted: boolean }>('/v1/sessions/' + game.session_id + '/commands', {
    command_type: 'leave_adventure',
  });
  expect(leave.accepted).toBe(true);
  const live = await ctx().game.load(id, game.session_id);
  const result = await ask(ben, next, 409);
  expect(result.json()).toMatchObject({ code: 'campaign_refused', detail: "The expedition isn't over." });
  expect(row()).toEqual({});
  expect(await bx().get('/v1/sessions/' + live.sessionId)).toMatchObject({
    revision: live.revision,
    mode: 'left',
  });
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
    const reply = missing ? problem(503, 'database_busy') : await send();
    if (!missing) campaignId = (reply.body as CampaignInfo).id;
    await cy.client.removePlayableAdventure(adventure.id);
    vi.spyOn(db(), 'run').mockImplementation(() => {
      throw Error('stopped');
    });
    if (missing) throw lost();
    return reply;
  });
  await server.server.app.inject({
    method: 'POST',
    url: '/api/tables/' + id + '/questions/' + q.id + '/answers',
    headers: { ...ORDER_HEADERS, authorization: 'Bearer ' + ben.token },
    payload: { game_number: ctx().tables.gameNumber(id), version: q.version, answer: 'agree' },
  });
  expect(row().status).toBe('pending');
  vi.restoreAllMocks();
  const copy = json<{ copy: string }>(row(), 'made_json').copy;
  await server.close({ keepInBxapi: true });
  const raw = BxapiClient.prototype.raw;
  const busy = vi.spyOn(BxapiClient.prototype, 'raw').mockImplementation(async function (
    this: BxapiClient,
    m,
    p,
    o,
  ) {
    if (m === 'GET' && p === '/v1/sessions/' + copy) return problem(409, 'session_busy');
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
  if (!missing) await gone('campaigns/' + campaignId);
  await gone('adventures/' + adventure.id);
  const conversions = spy.mock.calls.filter(([m, p]) => m === 'POST' && p.endsWith('/campaign'));
  expect(conversions).toHaveLength(missing ? 2 : 0);
  expect(spy.mock.calls[0]?.slice(0, 2)).toEqual(['GET', '/v1/sessions/' + copy]);
  if (missing) {
    const name = str(row(), 'id') + ' ' + ctx().tables.detail(id, 'player').name;
    expect(conversions[0]?.[2]?.body).toEqual({ name, keep: 'party', map_adventure_id: adventure.id });
    expect(conversions[1]?.[2]?.body).toEqual({ name, keep: 'party' });
    expect(spy.mock.calls.some(([m, p]) => m === 'DELETE' && p.startsWith('/v1/campaigns/'))).toBe(true);
  }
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

const barrow = 'builtin-barrow';
const valeStart = 'sample:alder';
const valeNext = 'sample:vale';
const elsewhere = 'sample:marsh';
const road = "The expedition isn't over.";
const choiceOf = (state: CampaignState, adventure: string) =>
  state.adventures.find((a) => a.listing.id === adventure);
const storedId = (sample: string) =>
  str(
    db().get('SELECT adventure_id FROM samples WHERE file_name=?', sample.slice(7) + '.json') ?? {},
    'adventure_id',
  );
const actCalls = () => json<Call[]>(row(), 'calls_json');
const promotion = () => actCalls().findLast((c) => c.kind === 'convert');
const watchBoth = async () => {
  const pair = await Promise.all([connect(server, ben, id), connect(server, cy, id)]);
  tabs.push(...pair);
  return pair;
};
const latestCampaign = (tab: TestConnection) => {
  for (const message of tab.messages.toReversed()) {
    const result = CampaignMessage.safeParse(message);
    if (result.success) return result.data;
  }
};

it.each([
  [next, barrow, 'adventure'],
  [valeStart, valeNext, 'adventure'],
  [valeStart, elsewhere, 'party'],
  [valeStart, barrow, 'party'],
  [next, valeNext, 'party'],
] as const)('25. the complete conversion from %s to %s keeps the %s', async (source, dest, keep) => {
  await play([ben], source);
  const title = ctx().tables.detail(id, 'player').name;
  const spy = vi.spyOn(bx(), 'raw');
  await ask(ben, dest);
  const map = dest === barrow || keep === 'adventure' ? null : storedId(dest);
  const sent = spy.mock.calls.filter(([m, p]) => m === 'POST' && p.endsWith('/campaign'));
  expect(sent).toHaveLength(1);
  expect(sent[0]?.[2]?.body).toStrictEqual({
    name: row().id + ' ' + title,
    keep,
    ...(keep === 'adventure' ? { key: 'a1' } : map ? { map_adventure_id: map } : {}),
  });
  expect(json(row(), 'subject_json')).toMatchObject({ keep, map_adventure_id: map });
  expect(spy.mock.calls.filter(([, p]) => p.endsWith('/document'))).toHaveLength(
    keep === 'adventure' ? 1 : 0,
  );
  await cleaned();
});

it('26 and 30, Stage 2.31. the Bell stays won with its story and marks after the copy goes', async () => {
  await play([ben], next);
  const note = 'Ben heard the bell.';
  const journal = await ctx().game.command(
    id,
    await ben.client.me(),
    'referee',
    commandFor(server, id, { command_type: 'add_journal_entry', text: note } as const),
    'req_journal',
  );
  expect(journal.accepted).toBe(true);
  const mark = { dungeon_id: 'priory', level_number: 1, edge: '2,19:north', mark: 'locked' };
  db().run(
    "UPDATE tables SET game_json=json_set(game_json,'$.door_marks',json(?)) WHERE id=?",
    JSON.stringify([mark]),
    id,
  );
  await win('silence_the_bell');
  const old = await ben.client.getFeed(id);
  expect(
    choiceOf(await campaign(), barrow)?.losses.filter((l) => !['saves', 'autosaves'].includes(l.code)),
  ).toEqual([]);
  await ask(ben, barrow);
  await cleaned();
  expect(choiceOf(await campaign(), next)).toMatchObject({
    status: 'won',
    starts_over: false,
    journal: true,
  });
  const file = db().get('SELECT * FROM campaign_adventures WHERE adventure_id=?', next) ?? {};
  expect(file).toMatchObject({ key: 'a1', state: 'opened', starts_over: 0 });
  expect(json(file, 'journal_json')).toContainEqual(expect.objectContaining({ text: note }));
  expect(json(file, 'door_marks_json')).toEqual([mark]);
  const root = '/v1/campaigns/' + str(file, 'campaign_id');
  const info = await bx().get<CampaignInfo>(root);
  expect(await bx().get(root + '/adventures')).toMatchObject({
    total: 2,
    items: [{ key: 'a1' }, { key: 'a2' }],
  });
  expect(info.open_run).toMatchObject({ number: 2, key: 'a2' });
  const copy = info.last_run?.session_id;
  expect(info.last_run).toMatchObject({ number: 1, key: 'a1', outcome: 'won' });
  expect(db().all('SELECT * FROM campaign_visits ORDER BY run')).toMatchObject([
    { run: 1, key: 'a1', entry_json: null, closing_session: copy, outcome: 'won' },
    { run: 2, key: 'a2', entry_json: expect.any(String) },
  ]);
  expect(copy).toBe(json<{ copy: string }>(row(), 'made_json').copy);
  await gone('sessions/' + copy);
  const first = (await ben.client.getFeed(id, { limit: 1 })).entries[0];
  expect((await ben.client.getFeed(id, { before: first?.seq })).entries).toEqual(old.entries);
  await ask(ben, next);
  expect(actCalls().some((c) => c.kind === 'add')).toBe(false);
  expect(actCalls().find((c) => c.kind === 'open')?.body?.key).toBe('a1');
  expect(actCalls().find((c) => c.kind === 'resume')?.result).toBe('answered');
  expect((await ben.client.getGame(id)).view.journal).toContainEqual(expect.objectContaining({ text: note }));
  expect(ctx().tables.game(id)?.record.door_marks).toEqual([mark]);
  expect(await bx().get(root + '/adventures')).toMatchObject({ total: 2 });
});

it('27. the party starts afresh on another map', async () => {
  await play([ben], valeStart);
  const offer = choiceOf(await campaign(), elsewhere);
  expect(offer?.losses).toEqual([
    { code: 'leaves', adventure: expect.any(String), resumes: false },
    { code: 'starts_over', adventure: expect.any(String), cause: 'other_map' },
    { code: 'chart' },
    { code: 'place', next: true },
  ]);
  await ask(ben, elsewhere);
  expect(choiceOf(await campaign(), valeStart)).toMatchObject({
    fits: false,
    cause: 'other_map',
    starts_over: true,
  });
  expect(db().get('SELECT key FROM campaign_adventures WHERE adventure_id=?', elsewhere)?.key).toBe('a1');
  expect(db().get('SELECT map_hash FROM campaigns')?.map_hash).toBe(
    db().get('SELECT map_hash FROM campaign_adventures WHERE key=?', 'a1')?.map_hash,
  );
});

it.each([false, true])('28. a blocked choice goes back to Cy, only choice %s', async (only) => {
  await play([ben, cy], valeStart);
  if (only) {
    const list = ctx().adventures.serverListingsWithHashes.bind(ctx().adventures);
    vi.spyOn(ctx().adventures, 'serverListingsWithHashes').mockImplementation(async () =>
      (await list()).filter((a) => [valeStart, elsewhere].includes(a.listing.id)),
    );
  }
  await ask(cy, elsewhere);
  const card = (await campaign()).question;
  if (!card) throw Error('no vote');
  const calls = vi.spyOn(bx(), 'raw');
  const { game } = await ben.client.sendCommand(id, { command_type: 'set_out' });
  expect(game.mode).toBe('traveling');
  await ctx().game.locked(id, async () => undefined);
  const state = await campaign(cy);
  expect(state.going_on).toMatchObject({ can: !only, leave: [] });
  expect(choiceOf(state, elsewhere)?.leave).toEqual([road]);
  expect(state.question).toMatchObject({ confirmed: false, adventure: elsewhere });
  expect((await campaign()).question).toBeNull();
  await post(ben, 'questions/' + card.id + '/answers', { version: card.version, answer: 'agree' }, 409);
  expect((await ask(cy, elsewhere, 409)).json()).toMatchObject({ detail: road });
  if (!only) expect((await ask(cy, valeNext, 409)).json()).toMatchObject({ code: 'question_pending' });
  await answer(cy, 'withdraw');
  expect((await ask(cy, elsewhere, 409)).json()).toMatchObject({ detail: road });
  expect(calls.mock.calls.filter(([m, p]) => m === 'POST' && p.endsWith('/saves'))).toEqual([]);
  expect(row()).toEqual({});
  if (only) return;
  expect(choiceOf(state, valeNext)).not.toHaveProperty('leave');
  await ask(cy, valeNext);
  await answer(ben);
  const arrived = await ben.client.getGame(id);
  expect(arrived.mode).toBe('traveling');
  expect(arrived.view.travel?.at).toEqual(game.view.travel?.at);
  await cleaned();
});

it.each([
  [29, false],
  [37, true],
] as const)('%i. cleanup finds the campaign on the copy, renamed %s', async (_, rename) => {
  await play();
  const { adventure } = await ben.client.addPlayableAdventure(JSON.parse(marsh));
  const hold = holdCleanup();
  let made = '';
  const spy = intercept('campaign', async (send) => {
    made = ((await send()).body as CampaignInfo).id;
    throw lost();
  });
  await ask(ben, adventure.id, 503);
  spy.mockRestore();
  const copy = json<{ copy: string }>(row(), 'made_json').copy;
  const path = '/v1/sessions/' + copy;
  const root = '/v1/campaigns/' + made;
  await ben.client.removePlayableAdventure(adventure.id);
  expect(await bx().get(path)).toMatchObject({ promoted_to: made });
  if (rename) await bx().request('PATCH', root, { body: { name: 'Another party' } });
  hold.mockRestore();
  const calls = vi.spyOn(bx(), 'raw');
  await cleaned();
  expect(calls.mock.calls[0]?.slice(0, 2)).toEqual(['GET', path]);
  expect(
    calls.mock.calls.filter(
      ([m, p]) => (m === 'POST' && p.endsWith('/campaign')) || (m === 'GET' && p === root),
    ),
  ).toEqual([]);
  await gone('campaigns/' + made);
  await gone('sessions/' + copy);
  await gone('adventures/' + adventure.id);
});

it.each([
  'campaign.game.inconsistent',
  'campaign.game.earlier_runs',
  'campaign.game.in_campaign',
  'session.start.setting_invalid',
])('31. %s needs fresh agreement for the party alone', async (code) => {
  await play([ben, cy], valeStart);
  const pair = await watchBoth();
  const old = await ben.client.getGame(id);
  const first = await body(cy, valeNext);
  await post(cy, 'campaign/go-on', first);
  const vote = (await campaign()).question;
  const spy = intercept('campaign', async () => refused(code));
  const response = await answer(ben, 'agree', 409);
  const detail = 'The party would lose its progress in ' + old.view.adventure_name + '.';
  expect(response.json()).toMatchObject({ detail });
  expect(response.body).not.toContain('secret');
  await waitFor(() => pair.every((t) => latestCampaign(t)?.ended?.detail === detail));
  const changedOffer = (state: CampaignState) => choiceOf(state, valeNext);
  for (const tab of pair) {
    const message = latestCampaign(tab);
    if (!message) throw Error('missing state');
    expect(changedOffer(message.campaign)?.losses.map((l) => l.code)).toEqual([
      'leaves',
      'starts_over',
      'chart',
      'place',
    ]);
    expect(changedOffer(message.campaign)?.version).not.toBe(first.version);
  }
  expect(spy.mock.calls.filter(([, p]) => p.endsWith('/preview'))).toHaveLength(1);
  expect(ctx().tables.game(id)?.record.conversion).toMatchObject({ session: old.session_id, refusal: code });
  expect(await ben.client.getGame(id)).toEqual(old);
  await post(ben, 'questions/' + vote?.id + '/answers', { version: vote?.version, answer: 'agree' }, 409);
  await ask(cy, valeNext);
  expect((await campaign()).question?.losses).toEqual(changedOffer(await campaign(cy))?.losses);
  expect(spy.mock.calls.filter(([, p]) => p.endsWith('/campaign'))).toHaveLength(1);
  await answer(ben);
  expect(promotion()?.body).toStrictEqual({
    name: row().id + ' ' + old.view.adventure_name,
    keep: 'party',
    map_adventure_id: storedId(valeNext),
  });
  await cleaned();
});

function conflict(reason: string) {
  return {
    ...problem(409, 'campaign_conflict'),
    body: { status: 409, code: 'campaign_conflict', detail: 'secret', reason },
  };
}

it('32. a different map in the campaign corrects both offers at the same revision', async () => {
  await play([ben, cy], valeStart);
  const pair = await watchBoth();
  const old = await ben.client.getGame(id);
  const first = await body(cy, valeNext);
  const { setting } = await bx().get<Adventure>('/v1/adventures/' + storedId(elsewhere) + '/parsed');
  const expected = mapHash({ setting });
  if (!expected) throw Error('missing map');
  const raw = bx().raw.bind(bx());
  await ask(cy, valeNext);
  const log = vi.spyOn(ctx().log, 'error');
  let recorded = false;
  vi.spyOn(bx(), 'raw').mockImplementation(async (m, p, o) => {
    if (p.endsWith('/document')) {
      recorded =
        p === '/v1/campaigns/' + json<{ campaign: string }>(row(), 'made_json').campaign + '/document';
      return { status: 200, headers: new Headers(), body: { payload: { setting } } };
    }
    if (p.endsWith('/adventures') && m === 'POST') return conflict('other_map');
    return raw(m, p, o);
  });
  expect((await answer(ben, 'agree', 409)).json()).toMatchObject({
    detail: 'This adventure is on another map.',
  });
  expect(recorded).toBe(true);
  expect(log).toHaveBeenCalledWith(
    expect.objectContaining({ table: id }),
    'campaign map differs from the game',
  );
  await waitFor(() => pair.every((t) => latestCampaign(t)?.ended?.reason === 'failed'));
  for (const tab of pair) {
    const message = latestCampaign(tab);
    if (!message) throw Error('missing offer');
    const choice = choiceOf(message.campaign, valeNext);
    expect(choice?.version).not.toBe(first.version);
    expect(choice?.losses.map((l) => l.code)).toEqual(['leaves', 'starts_over', 'chart', 'place']);
    expect(JSON.stringify(tab.messages)).not.toContain(expected);
  }
  expect(ctx().tables.game(id)?.record.conversion).toEqual({ session: old.session_id, map: expected });
  expect(await ben.client.getGame(id)).toEqual(old);
  await cleaned();
});

it.each([
  ['campaign', 1],
  ['campaign', 100],
  ['adventures', 100],
] as const)('33. %s skips %i short names with distinct recorded calls', async (step, count) => {
  await play();
  const raw = bx().raw.bind(bx());
  const keys: string[] = [];
  const requests: unknown[] = [];
  vi.spyOn(bx(), 'raw').mockImplementation(async (m, p, o) => {
    if (m === 'POST' && p.endsWith('/' + step) && o?.idempotencyKey) {
      keys.push(o.idempotencyKey);
      requests.push(o.body);
      if (keys.length <= count)
        return step === 'campaign' ? refused('session.hand_off.key_in_use') : conflict('key_taken');
    }
    return raw(m, p, o);
  });
  await ask();
  const first = step === 'campaign' ? count + 1 : 1;
  const calls = actCalls().filter((c) => c.kind === (step === 'campaign' ? 'convert' : 'add'));
  expect(new Set(keys).size).toBe(count + 1);
  expect(calls.map((c) => c.key)).toEqual(keys);
  expect(calls.map((c) => c.body)).toEqual(requests);
  expect(calls.map((c) => c.body?.key)).toEqual(
    Array.from({ length: count + 1 }, (_, i) => 'a' + (i + (step === 'campaign' ? 1 : 2))),
  );
  expect(db().get('SELECT key,state FROM campaign_adventures WHERE adventure_id=?', start)).toEqual({
    key: 'a' + first,
    state: 'opened',
  });
  expect(db().get('SELECT key FROM campaign_adventures WHERE adventure_id=?', next)?.key).toBe(
    'a' + (count + 2),
  );
  expect(db().get('SELECT next_key FROM campaigns')?.next_key).toBe(count + 3);
  await cleaned();
  if (step === 'campaign' && count === 1) {
    await ask(ben, start);
    expect(actCalls().some((c) => c.kind === 'add')).toBe(false);
    expect(actCalls().find((c) => c.kind === 'open')?.body?.key).toBe('a2');
  }
});

it('33. a 201 with another short name cannot commit a visit', async () => {
  const old = await before();
  intercept('campaign', async (send) => {
    const result = await send();
    const info = result.body as CampaignInfo;
    return { ...result, body: { ...info, last_run: { ...info.last_run, key: 'a99' } } };
  });
  await ask(ben, next, 409);
  await unchanged(old);
});

it('34. a mapless game offers the final lines before the first press', async () => {
  await play([ben, cy], next);
  const state = await campaign(cy);
  const vale = choiceOf(state, valeNext);
  expect(vale?.losses.map((l) => l.code)).toContain('starts_over');
  expect(choiceOf(state, barrow)?.losses.map((l) => l.code)).toEqual(['leaves']);
  await post(cy, 'campaign/go-on', {
    game_number: state.game_number,
    adventure: valeNext,
    version: vale?.version,
  });
  expect((await campaign()).question).toMatchObject({ version: vale?.version, losses: vale?.losses });
});

it.each([
  [503, 'database_busy'],
  [409, 'session_busy'],
  [500, 'internal_error'],
] as const)('35. both verification reads give the busy reason for %i', async (status, code) => {
  for (const suffix of ['/document', '']) {
    await play([ben], next);
    const old = await ben.client.getGame(id);
    const raw = bx().raw.bind(bx());
    let made = '';
    vi.spyOn(bx(), 'raw').mockImplementation(async (m, p, o) => {
      if (
        m === 'GET' &&
        /^\/v1\/campaigns\/[^/]+$/.test(p.slice(0, p.length - suffix.length)) &&
        p.endsWith(suffix)
      ) {
        made = json<{ campaign: string }>(row(), 'made_json').campaign;
        return problem(status, code);
      }
      return raw(m, p, o);
    });
    expect((await ask(ben, barrow, 409)).json()).toMatchObject({
      code: 'campaign_busy',
      detail: 'The game is busy with another action.',
    });
    vi.restoreAllMocks();
    expect(made).toBeTruthy();
    expect(json(row(), 'made_json')).toMatchObject({ campaign: made });
    expect(await ben.client.getGame(id)).toEqual(old);
    await cleaned();
  }
});

it.each(['in_progress', 'last_429', 'only_429'])(
  '36. a busy conversion preserves the unresolved key, %s',
  async (variant) => {
    await play();
    const hold = holdCleanup();
    const raw = bx().raw.bind(bx());
    let made = '';
    let sends = 0;
    const spy = vi.spyOn(bx(), 'raw').mockImplementation(async (m, p, o) => {
      if (m === 'POST' && p.endsWith('/campaign') && o?.idempotencyKey) {
        sends++;
        if (sends === 1 && variant !== 'only_429') made = ((await raw(m, p, o)).body as CampaignInfo).id;
        const limited = variant === 'only_429' || (sends === 4 && variant === 'last_429');
        const busy = limited ? problem(429, 'rate_limited') : problem(409, 'idempotency_key_in_progress');
        busy.headers.set('Retry-After', '0.001');
        return busy;
      }
      return raw(m, p, o);
    });
    expect((await ask(ben, next, 409)).json()).toMatchObject({
      detail: 'The game is busy with another action.',
    });
    expect(sends).toBe(4);
    expect(promotion()?.result).toBe(variant === 'only_429' ? 'refused' : 'sent');
    const leftover = db().get('SELECT * FROM leftovers') ?? {};
    expect(json(leftover, 'calls_json')).toContainEqual(promotion());
    const copy = json<{ copy: string }>(leftover, 'made_json').copy;
    hold.mockRestore();
    spy.mockClear();
    await cleaned();
    if (made) {
      expect(spy.mock.calls[0]?.slice(0, 2)).toEqual(['GET', '/v1/sessions/' + copy]);
      await gone('campaigns/' + made);
    }
    await gone('sessions/' + copy);
  },
);

it('38. a late conversion lands between the read and the repeat', async () => {
  await play();
  const hold = holdCleanup();
  const held = gate<() => Promise<BxapiRawResponse>>();
  const spy = intercept('campaign', async (send) => {
    held.resolve(send);
    throw lost();
  });
  await ask(ben, next, 503);
  spy.mockRestore();
  const send = await held.promise;
  const copy = json<{ copy: string }>(row(), 'made_json').copy;
  const path = '/v1/sessions/' + copy;
  const raw = bx().raw.bind(bx());
  let made = '';
  let conflictBody: unknown;
  const calls = vi.spyOn(bx(), 'raw').mockImplementation(async (m, p, o) => {
    const result = await raw(m, p, o);
    if (m === 'GET' && p === path && result.status === 200 && !made) {
      expect(result.body).toMatchObject({ promoted_to: null });
      made = ((await send()).body as CampaignInfo).id;
    }
    if (m === 'POST' && p === path + '/campaign') conflictBody = result.body;
    return result;
  });
  hold.mockRestore();
  try {
    await cleaned();
    expect(made).toBeTruthy();
    expect(conflictBody).toMatchObject({
      code: 'session_in_campaign',
      relation: 'promoted',
      campaign_id: made,
    });
    expect(
      calls.mock.calls
        .filter(([m]) => m === 'DELETE')
        .map(([, p]) => p)
        .slice(0, 2),
    ).toEqual([path, '/v1/campaigns/' + made]);
    await gone('campaigns/' + made);
  } finally {
    if (made) await raw('DELETE', '/v1/campaigns/' + made);
  }
});

it.each([
  [422, 'party_invalid'],
  [422, 'validation_error'],
  [409, 'version_unsupported'],
] as const)('39. the sweep finishes after %i %s', async (status, code) => {
  await play();
  const hold = holdCleanup();
  const spy = intercept('campaign', async () => {
    throw lost();
  });
  await ask(ben, next, 503);
  spy.mockRestore();
  const log = vi.spyOn(ctx().log, 'error');
  const repeat = interceptRepeat(problem(status, code));
  hold.mockRestore();
  await cleaned();
  expect(log).toHaveBeenCalledWith(expect.objectContaining({ act: row().id, code }), expect.any(String));
  await sweep();
  expect(repeat.mock.calls.filter(([m, p]) => m === 'POST' && p.endsWith('/campaign'))).toHaveLength(1);
});
function interceptRepeat(result: BxapiRawResponse) {
  const raw = bx().raw.bind(bx());
  return vi
    .spyOn(bx(), 'raw')
    .mockImplementation(async (m, p, o) => (m === 'POST' && p.endsWith('/campaign') ? result : raw(m, p, o)));
}

it.each([
  [['session.start.expedition_open'], road],
  [['session.hand_off.key_fixed', 'session.start.expedition_open', 'session.start.setting_invalid'], road],
  [['session.hand_off.key_fixed'], "That didn't work."],
  [['unknown'], "That didn't work."],
] as const)('40. a refused party shows the first public reason from %j', async (codes, detail) => {
  await play();
  intercept('campaign', async () => ({
    ...problem(422, 'party_invalid'),
    body: {
      status: 422,
      code: 'party_invalid',
      detail: 'secret',
      rejections: codes.map((code) => ({ code })),
    },
  }));
  const result = await ask(ben, valeNext, 409);
  expect(promotion()?.body?.keep).toBe('party');
  expect(result.json()).toMatchObject({ detail });
  expect(result.body).not.toContain('secret');
  await cleaned();
});

it('41. the map file disappears between the question and the answer', async () => {
  await play([ben, cy]);
  const { adventure } = await cy.client.addPlayableAdventure(JSON.parse(vale(true)));
  const tab = await connect(server, cy, id);
  tabs.push(tab);
  await ask(cy, adventure.id);
  const path = '/v1/adventures/' + adventure.id;
  expect((await bx().raw('DELETE', path)).status).toBe(204);
  const hold = holdCleanup();
  const spy = vi.spyOn(bx(), 'raw');
  const reply = await answer(ben, 'agree', 409);
  expect(reply.json()).toMatchObject({ detail: CHANGED_BEFORE });
  await waitFor(() => latestCampaign(tab)?.ended?.detail === CHANGED_BEFORE);
  const copy = json<{ copy: string }>(row(), 'made_json').copy;
  expect(await bx().get('/v1/sessions/' + copy)).toMatchObject({ promoted_to: null });
  expect(choiceOf(await campaign(cy), adventure.id)).toBeUndefined();
  expect(spy.mock.calls.filter(([, p]) => p.endsWith('/campaign'))).toHaveLength(1);
  expect(spy.mock.calls.filter(([, p]) => p === path + '/parsed')).toHaveLength(1);
  hold.mockRestore();
  await cleaned();
});

it.each([
  [507, 'storage_full', null],
  [422, 'content_invalid', 12],
  [503, 'database_busy', 3],
] as const)('10. a refused sample waits after %i %s across games', async (status, code, seconds) => {
  await play();
  const file = join(dir, 'adventures', 'retry.json');
  const text = vale(true) + '   ';
  await writeFile(file, text);
  const raw = bx().raw.bind(bx());
  let uploads = 0;
  vi.spyOn(bx(), 'raw').mockImplementation(async (m, p, o) => {
    if (m === 'POST' && p === '/v1/adventures' && o?.rawBody === text && ++uploads === 1) {
      const response = problem(status, code);
      if (seconds) response.headers.set('Retry-After', String(seconds));
      return response;
    }
    return raw(m, p, o);
  });
  const retry = 'sample:retry';
  expect(choiceOf(await campaign(), retry)).toBeUndefined();
  expect(choiceOf(await campaign(), next)).toBeDefined();
  await ben.client.sendCommand(id, { command_type: 'seek_retainers' });
  await play([ben, cy]);
  clock.move((seconds ?? 60) * 1000 - 1);
  expect(choiceOf(await campaign(cy), retry)).toBeUndefined();
  expect(uploads).toBe(1);
  clock.move(1);
  expect(choiceOf(await campaign(cy), retry)).toBeDefined();
  expect(choiceOf(await campaign(), retry)).toBeDefined();
  expect(uploads).toBe(2);
});

it.each(['request', 'replacement'])('10. a %s bypasses the wait for a refused sample', async (how) => {
  await play();
  const file = join(dir, 'adventures', 'retry.json');
  const text = vale(true) + '   ';
  await writeFile(file, text);
  const raw = bx().raw.bind(bx());
  let uploads = 0;
  vi.spyOn(bx(), 'raw').mockImplementation(async (m, p, o) => {
    if (m === 'POST' && p === '/v1/adventures' && o?.rawBody?.startsWith(text) && ++uploads === 1)
      return problem(507, 'storage_full');
    return raw(m, p, o);
  });
  const adventure = 'sample:retry';
  const state = await campaign();
  expect(choiceOf(state, adventure)).toBeUndefined();
  if (how === 'replacement') await writeFile(file, vale(true) + '    ');
  else await post(ben, 'campaign/go-on', { game_number: state.game_number, adventure, version: 'stale' });
  expect(choiceOf(await campaign(), adventure)).toBeDefined();
  expect(uploads).toBe(2);
});

it.each([next, valeNext])(
  '24. a reserved name takes priority for %s and never triggers a fallback',
  async (dest) => {
    await play();
    const title = (await ben.client.getGame(id)).view.adventure_name;
    intercept('campaign', async () =>
      refused('session.hand_off.key_in_use', 'campaign.game.earlier_runs', 'session.hand_off.reserved_id'),
    );
    const response = await ask(ben, dest, 409);
    expect(response.json()).toMatchObject({
      detail: "The party can't go on from this older game of " + title + '.',
    });
    expect(response.body).not.toContain('secret');
    expect(ctx().tables.game(id)?.record.conversion).toBeUndefined();
    expect(actCalls().filter((c) => c.kind === 'convert')).toHaveLength(1);
    await cleaned();
  },
);

it('24. an unexpected link goes only to the log', async () => {
  await play();
  const log = vi.spyOn(ctx().log, 'error');
  const link = { relation: 'opening_only', campaign_id: 'private-party' };
  intercept('campaign', async () => ({
    ...problem(409, 'session_in_campaign'),
    body: { code: 'session_in_campaign', status: 409, detail: 'secret', ...link },
  }));
  const result = await ask(ben, next, 409);
  expect(result.json()).toMatchObject({ detail: "That didn't work." });
  expect(result.body).not.toMatch(/private-party|opening_only|secret/);
  expect(log).toHaveBeenCalledWith(expect.objectContaining(link), expect.any(String));
  await cleaned();
});

it.each([
  ['no_map', 'This party has no map.'],
  ['adventures_full', "The party's adventure list is full."],
  [
    'document_full',
    "The party's record is too large. Ask the server host to raise the game service's document size limit.",
  ],
  ['state_invalid', "The game can't record this visit."],
] as const)('24. the question ends with the public cause for %s', async (reason, detail) => {
  await play();
  const tab = await connect(server, ben, id);
  tabs.push(tab);
  intercept(reason === 'state_invalid' ? 'runs' : 'adventures', async () => conflict(reason));
  expect((await ask(ben, next, 409)).json()).toMatchObject({ detail, reason });
  await waitFor(() => latestCampaign(tab)?.ended?.detail === detail);
  await cleaned();
});

it('28. a refusal disables every choice on the road until a restore', async () => {
  await play([ben], valeStart);
  const save = await ben.client.createSave(id, 'Town');
  intercept('campaign', async () => refused('campaign.game.inconsistent'));
  await ask(ben, valeNext, 409);
  await ben.client.sendCommand(id, { command_type: 'set_out' });
  const state = await campaign();
  expect(state.going_on).toMatchObject({ can: false, leave: [road] });
  expect(state.adventures.every((a) => a.leave?.[0] === road)).toBe(true);
  expect((await ask(ben, valeNext, 409)).json()).toMatchObject({ detail: road });
  await ben.client.askToRestore(id, save.id);
  const restored = await campaign();
  expect(restored.going_on).toMatchObject({ can: true, leave: [] });
  expect(choiceOf(restored, valeNext)?.losses).toContainEqual(
    expect.objectContaining({ code: 'leaves', resumes: true }),
  );
});

it('28. exploration blocks even a destination on the same map', async () => {
  await play([ben], next);
  expect(
    (await ben.client.sendCommand(id, { command_type: 'enter_dungeon', dungeon_id: 'priory' })).accepted,
  ).toBe(true);
  expect((await campaign()).going_on?.leave).toEqual(['The party is exploring a dungeon.']);
  expect((await ask(ben, barrow, 409)).json()).toMatchObject({ detail: 'The party is exploring a dungeon.' });
  expect(row()).toEqual({});
});

it('12. the add forgets a missing destination on the same map', async () => {
  await play([ben, cy]);
  const file = await cy.client.rollPlayableAdventure({ town: 'Hidden hamlet' });
  await ask(cy, file.id);
  await bx().request('DELETE', '/v1/adventures/' + file.id);
  expect((await answer(ben, 'agree', 409)).json()).toMatchObject({ code: 'revision_conflict' });
  expect(choiceOf(await campaign(cy), file.id)).toBeUndefined();
  await cleaned();
});
it.each([
  [507, 'storage_full', 'bxapi_storage_full'],
  [422, 'content_invalid', 'content_invalid'],
] as const)('10. a stale request gets the sample upload refusal for %i', async (status, code, expected) => {
  await play();
  const state = await campaign();
  await writeFile(join(dir, 'adventures', 'retry.json'), vale(true) + '   ');
  const raw = bx().raw.bind(bx());
  vi.spyOn(bx(), 'raw').mockImplementation(async (m, p, o) =>
    m === 'POST' && p === '/v1/adventures' ? problem(status, code) : raw(m, p, o),
  );
  const reply = await post(
    ben,
    'campaign/go-on',
    { game_number: state.game_number, adventure: 'sample:retry', version: 'old' },
    status,
  );
  expect(reply.json()).toMatchObject({ code: expected });
  expect(reply.body).not.toContain('private reason');
  expect(row()).toEqual({});
});

async function later(users = [ben]) {
  await play(users);
  await ask();
  for (const user of users.slice(1)) await answer(user);
  expect((await campaign()).lasting).toBe(true);
}
function fault(
  step: string,
  work: (
    send: () => Promise<BxapiRawResponse>,
    options?: Parameters<BxapiClient['raw']>[2],
  ) => Promise<BxapiRawResponse>,
) {
  const raw = bx().raw.bind(bx());
  return vi.spyOn(bx(), 'raw').mockImplementation(async (m, p, o) => {
    const send = () => raw(m, p, o);
    return m === 'POST' && p.endsWith('/' + step) ? work(send, o) : send();
  });
}
async function retry(user = ben, status = 200) {
  const { act, game_number } = await campaign(user);
  if (!act) throw Error('missing act');
  return post(user, 'acts/' + act.id + '/retry', { game_number, attempt: act.attempt }, status);
}
it('Stage 2.2. both members go on after winning the second adventure', async () => {
  await later([ben, cy]);
  await win('silence_the_bell');
  const previous = await ben.client.getGame(id);
  await ask(ben, barrow);
  await answer(cy);
  const visit = await ben.client.getGame(id);
  expect(visit.view.party.map((m) => m.name)).toEqual(previous.view.party.map((m) => m.name));
  expect(visit.seats.map((s) => s.user_id)).toEqual([ben.id, cy.id]);
  expect(
    db().all(
      "SELECT * FROM feed WHERE data_json->>'code'='game_started' AND data_json->>'params'->>'session_id'=?",
      visit.session_id,
    ),
  ).toHaveLength(1);
  expect(db().all('SELECT * FROM saves WHERE session_id=?', visit.session_id)).toEqual([]);
});
async function fillAutosaves() {
  const { game } = ctx();
  await game.locked(id, async () => {
    const live = await game.require(id);
    for (let n = 0; n < 10; n++) await game.saves.createLocked(live, null, 'Before ' + n, true);
  });
  expect(game.saves.list(id).filter((s) => s.autosave)).toHaveLength(10);
}
it.each(['adventures', 'commands', 'close'])(
  'Stage 2.3. a refused %s leaves the game in play',
  async (step) => {
    await later();
    await ben.client.createSave(id, 'Before');
    await fillAutosaves();
    const before = async () => [
      await ben.client.getGame(id),
      db().all('SELECT * FROM saves'),
      db().all('SELECT * FROM feed'),
    ];
    const old = await before();
    fault(step, async () =>
      step === 'commands'
        ? {
            status: 200,
            headers: new Headers(),
            body: { accepted: false, rejections: [{ code: 'session.command.wrong_mode' }] },
          }
        : problem(409, 'campaign_conflict'),
    );
    await ask(ben, barrow, 409);
    expect(await before()).toEqual(old);
    expect(row().status).toBe('refused');
  },
);
it('tells the other browser the visit ended when the next adventure cannot open', async () => {
  await later([ben, cy]);
  const player = await connect(server, ben, id);
  tabs.push(player);
  await ask(ben, barrow);
  fault('runs', async () => problem(507, 'storage_full'));
  await answer(cy, 'agree', 507);
  await received(player, 'table', (message) => message.table.phase === 'between');
  await received(player, 'game', (message) => message.game === null);
});
it('Stage 2.5. a busy repeat cannot settle an unanswered close', async () => {
  await later();
  let sends = 0;
  const close = fault('close', async () => {
    if (!sends++) throw lost();
    const b = problem(409, 'campaign_busy');
    b.headers.set('Retry-After', '0.001');
    return b;
  });
  await ask(ben, barrow, 409);
  expect((await campaign()).act?.status).toBe('failed');
  expect(sends).toBe(5);
  close.mockRestore();
  await retry();
  expect(row().status).toBe('done');
});
it('Stage 2.6. an open that has since closed never installs its old session', async () => {
  await later();
  const open = fault('runs', async (send) => {
    await send();
    throw lost();
  });
  await ask(ben, barrow, 409);
  open.mockRestore();
  const root = '/v1/campaigns/' + String(row().campaign_id);
  const info = await bx().get<CampaignInfo>(root);
  await failRecovery();
  await bx().request('POST', root + '/runs/' + info.open_run?.number + '/abandon');
  await retry(ben, 409);
  expect(row().status).toBe('superseded');
  expect(ctx().tables.phase(id)).toBe('between');
});
it('Stage 2.12. a restore closes with a copy after the original session goes', async () => {
  await later();
  const save = await ben.client.createSave(id, 'Here');
  await ben.client.askToRestore(id, save.id);
  await gone('sessions/' + save.session_id);
  await ask(ben, barrow);
  const calls = json<Call[]>(row(), 'calls_json');
  expect(calls.find((c) => c.kind === 'close')?.body?.session_id).toBe(
    (calls.find((c) => c.kind === 'restore')?.answer as { id: string }).id,
  );
  expect(row().status).toBe('done');
});
it('Stage 2.28. a missing campaign releases the game and preserves its link', async () => {
  await later();
  const old = ctx().tables.game(id)?.sessionId ?? '';
  const link = ctx().tables.row(id)?.campaign_id;
  await bx().request('DELETE', '/v1/campaigns/' + link);
  expect((await campaign()).lasting).toBe(false);
  expect(ctx().tables.row(id)).toMatchObject({ campaign_id: null, run: null });
  expect(db().get('SELECT * FROM table_sessions WHERE session_id=?', old)).toMatchObject({
    campaign_id: link,
    run: 2,
  });
  await ask(ben, barrow);
  expect(row().status).toBe('done');
});
it('Stage 2.31. the first adventure resumes without a second add', async () => {
  await later();
  await ask(ben, start);
  const calls = json<Call[]>(row(), 'calls_json');
  expect(calls.some((c) => c.kind === 'add')).toBe(false);
  expect(calls.find((c) => c.kind === 'open')?.body?.key).toBe('a1');
  expect(calls.find((c) => c.kind === 'resume')?.result).toBe('answered');
  expect((await ben.client.getGame(id)).mode).toBe('town');
});
async function refereeGame(adventure_id = start) {
  id = (await createTable(ben, [cy])).id;
  await cy.client.addToRoster(id, (await createCharacter(cy, 'Wren')).id);
  await ben.client.startGame(id, { adventure_id, seed: 5 });
}
async function stop() {
  const state = await campaign();
  return post(ben, 'campaign/go-on', { game_number: state.game_number, version: state.going_on?.version });
}
async function visitFile(file = next) {
  return post(ben, 'campaign/visits', await body(ben, file));
}
async function undo() {
  const state = await campaign();
  return post(ben, 'campaign/undo', { game_number: state.game_number, version: state.visit?.version });
}
async function rawOrder(
  method: 'PUT' | 'DELETE' | 'PATCH' | 'POST',
  path: string,
  payload: object,
  user = ben,
) {
  return server.server.app.inject({
    method,
    url: '/api/tables/' + id + path,
    headers: { ...ORDER_HEADERS, authorization: 'Bearer ' + user.token },
    payload,
  });
}
async function damage(character_id: string) {
  const result = await ctx().game.command(
    id,
    await ben.client.me(),
    'referee',
    commandFor(server, id, { command_type: 'damage_member', character_id, amount: 1000 } as const),
    'hit_' + character_id,
  );
  expect(result.accepted).toBe(true);
  return result.game;
}
async function fallOnVale(immediate = false) {
  id = (await createGame(ben, valeStart)).id;
  if (immediate)
    await ben.client.updateTable(id, { settings: { ruleset: { xp_award_timing: 'immediate' } } });
  for (const name of ['Ben', 'Pim'])
    await ben.client.addToRoster(id, (await createCharacter(ben, name, 'fighter', 11, id)).id);
  await ben.client.startGame(id, { adventure_id: valeStart, seed: 5 });
  expect(
    (await ben.client.sendCommand(id, { command_type: 'leave_behind', character_id: 'character-0002' }))
      .accepted,
  ).toBe(true);
  expect((await ben.client.sendCommand(id, { command_type: 'set_out' })).accepted).toBe(true);
  const game = await damage('character-0001');
  expect(game.view.party_fallen).toBe(true);
  expect(game.ended).toBe(true);
  return { game_number: game.game_number, revision: game.revision, character_ids: ['character-0002'] };
}
type Selection = {
  revision: number;
  character_ids: string[];
  losses: { code: string }[];
  version: string;
  rejections: string[];
};
async function preview(order: object) {
  return (await post(ben, 'campaign/carry-on/preview', order)).json<Selection>();
}
async function carry(order: object) {
  const choice = await preview(order);
  expect(choice.rejections).toEqual([]);
  return post(ben, 'campaign/carry-on', { ...order, version: choice.version });
}
it.each([false, true])(
  'Stage 2.1. the roster stays closed between adventures, referee %s',
  async (referee) => {
    if (referee) {
      await refereeGame();
      await stop();
    } else {
      await carry(await fallOnVale());
    }
    const table = await ben.client.getTable(id);
    expect(table.phase).toBe('between');
    if (!referee)
      expect(
        CampaignTableList.parse(await ben.client.listTables()).items.find((t) => t.id === id)?.card
          ?.adventure_id,
      ).toBeNull();
    const r = table.roster[0];
    if (!r) throw Error();
    const requests = [
      ['POST', '/game', { game_number: table.game_number, adventure_id: start }],
      ['POST', '/again', {}],
      ['POST', '/roster', { character_id: r.character_id }],
      ['DELETE', '/roster/' + r.id, {}],
      ['PUT', '/roster', { entry_ids: table.roster.map((e) => e.id) }],
      ['PUT', '/roster/' + r.id + '/name', { name: 'Gina' }],
      ['PUT', '/roster/' + r.id + '/player', { user_id: ben.id }],
      ['POST', '/roster/roll', {}],
      ['POST', '/roster/roll-again', {}],
    ] as const;
    for (const [method, path, data] of requests) {
      const reply = await rawOrder(method, path, data);
      expect([403, 404, 409], path + reply.body).toContain(reply.statusCode);
    }
    await expect((referee ? cy : ben).client.deleteCharacter(r.character_id)).rejects.toMatchObject({
      problem: { code: 'game_active' },
    });
    if (!referee)
      expect(
        (await rawOrder('PATCH', '', { settings: { ruleset: { xp_award_timing: 'immediate' } } })).statusCode,
      ).toBe(409);
    const target = await body(ben, referee ? next : valeNext);
    id = referee ? (await createTable(ben, [cy])).id : (await createGame(ben, start)).id;
    await post(ben, 'campaign/visits', { ...target, game_number: ctx().tables.gameNumber(id) }, 409);
  },
);
it('Stage 2.8. Home learns who can carry on without anyone asking', async () => {
  const raw = vi.spyOn(bx(), 'raw');
  await fallOnVale();
  expect((await ben.client.listTables()).items.find((t) => t.id === id)?.carry_on).toBe('ready');
  expect(raw.mock.calls.filter(([m, p]) => m === 'POST' && /\/(close|campaign)$/.test(p))).toEqual([]);
});
it.each([false, true])(
  'Stage 2.9. Pim carries on in Millford with immediate awards %s',
  async (immediate) => {
    const order = await fallOnVale(immediate);
    const old = await ben.client.getGame(id);
    const selection = await preview(order);
    expect(selection.losses.map((l) => l.code).filter((c) => c !== 'autosaves')).toEqual(
      immediate ? ['goods'] : ['goods', 'award'],
    );
    const hold = gate<void>(),
      reached = gate<void>();
    fault('campaign', async (send, o) => {
      expect(o?.body).toMatchObject({ keep: 'adventure' });
      const result = await send();
      reached.resolve();
      await hold.promise;
      return result;
    });
    const pending = post(ben, 'campaign/carry-on', { ...order, version: selection.version });
    await reached.promise;
    try {
      expect(ctx().tables.game(id)?.sessionId).toBe(old.session_id);
      expect((await bx().get<{ revision: number }>('/v1/sessions/' + old.session_id)).revision).toBe(
        old.revision,
      );
    } finally {
      hold.resolve();
    }
    await pending;
    const state = await campaign();
    expect(state.last?.outcome).toBe('fallen');
    expect(state.party?.members.map((m) => m.name)).toEqual(['Pim']);
    expect(state.map?.town_name).toBe('Millford');
    expect(state.map?.at).toBeTruthy();
    expect(state.adventures.find((a) => a.listing.id === valeStart)?.starts_over).toBe(false);
    expect(db().get('SELECT * FROM campaign_adventures')).toMatchObject({ key: 'a1', state: 'opened' });
    const info = await bx().get<CampaignInfo>('/v1/campaigns/' + ctx().tables.row(id)?.campaign_id);
    expect(info.over).toBe(false);
    await visitFile(valeNext);
    expect(ctx().tables.row(id)?.run).toBe(2);
  },
);
it('Stage 2.11. a timed out lookup stays unknown until the next load', async () => {
  const spy = fault('commands/preview', async (send, o) => {
    if ((o?.body as { command_type: string }).command_type === 'carry_on') throw lost();
    return send();
  });
  await fallOnVale();
  expect((await ben.client.listTables()).items.find((t) => t.id === id)?.carry_on).toBe('unknown');
  spy.mockRestore();
  expect((await ben.client.getTable(id)).campaign?.carry_on?.status).toBe('ready');
});
it('Stage 2.14. return saves once and the roster can restore the visit', async () => {
  await refereeGame();
  await stop();
  await visitFile();
  const before = await ben.client.getGame(id);
  const refuse = fault('saves', async () => problem(507, 'storage_full'));
  await expect(ben.client.endGame(id)).rejects.toBeDefined();
  expect(await ben.client.getGame(id)).toEqual(before);
  refuse.mockRestore();
  const results = await Promise.allSettled(
    [1, 2].map(() => ben.client.orderIn(before.game_number, () => ben.client.endGame(id))),
  );
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(ctx().tables.phase(id)).toBe('lobby');
  const saves = ctx().game.saves.list(id);
  expect(saves).toHaveLength(1);
  const save = saves[0];
  if (!save) throw Error();
  expect(save.lobby_return).toBe(true);
  await ben.client.restoreSave(id, save.id);
  expect((await campaign()).lasting).toBe(true);
});
async function leavePartyInAutosave() {
  await refereeGame();
  await stop();
  await visitFile();
  const party = campaignPath();
  await ben.client.getGame(id);
  const entered = await ben.client.sendCommand(id, { command_type: 'enter_dungeon', dungeon_id: 'priory' });
  expect(entered.accepted).toBe(true);
  await ben.client.endGame(id);
  const saves = (await ben.client.listSaves(id)).items;
  const lobby = saves.find((save) => save.lobby_return);
  const autosave = saves.find((save) => save.autosave);
  if (!lobby || !autosave) throw Error('Missing save of the priory');
  expect(lobby.last_for_visit).toBe(false);
  await ben.client.deleteSave(id, lobby.id);
  await ben.client.getTable(id);
  await ben.client.startGame(id, { adventure_id: start, seed: 5 });
  return { party, autosave, location: entered.game.view.location };
}

async function restoreParty(saved: Awaited<ReturnType<typeof leavePartyInAutosave>>) {
  await sweep();
  const saves = (await ben.client.listSaves(id)).items;
  expect(saves.find((s) => s.id === saved.autosave.id)?.last_for_visit).toBe(true);
  await ben.client.getGame(id);
  await ben.client.endGame(id);
  await ben.client.restoreSave(id, saved.autosave.id);
  expect(campaignPath()).toBe(saved.party);
  expect((await ben.client.getGame(id)).view.location).toEqual(saved.location);
}

it("keeps the first party's last save after ten newer autosaves", async () => {
  const saved = await leavePartyInAutosave();
  for (let trip = 0; trip < 5; trip++) {
    expect(
      (await ben.client.sendCommand(id, { command_type: 'enter_dungeon', dungeon_id: 'bridge' })).accepted,
    ).toBe(true);
    expect((await ben.client.sendCommand(id, { command_type: 'travel_to_town' })).accepted).toBe(true);
  }
  expect((await ben.client.listSaves(id)).items.filter((s) => s.current && s.autosave)).toHaveLength(10);
  await restoreParty(saved);
});

it("keeps the first party's last save when the next party goes on", async () => {
  const saved = await leavePartyInAutosave();
  await stop();
  await visitFile(barrow);
  expect((await campaign()).lasting).toBe(true);
  await restoreParty(saved);
});

it("restores the first party's autosave when only the second party goes on", async () => {
  await refereeGame(next);
  const entered = await ben.client.sendCommand(id, { command_type: 'enter_dungeon', dungeon_id: 'priory' });
  expect(entered.accepted).toBe(true);
  await ben.client.endGame(id);
  const saves = (await ben.client.listSaves(id)).items;
  expect(saves).toMatchObject([{ autosave: true }]);
  const [save] = saves;
  if (!save) throw Error('Missing save of the priory');

  const [wren] = (await ben.client.getTable(id)).roster;
  if (!wren) throw Error('Missing Wren');
  await cy.client.removeFromRoster(id, wren.id);
  await cy.client.addToRoster(id, (await createCharacter(cy, 'Pim')).id);
  await ben.client.startGame(id, { adventure_id: barrow, seed: 5 });
  await stop();
  const saveIds = async () => (await ben.client.listSaves(id)).items.map((s) => s.id);
  expect(await saveIds()).toEqual([save.id]);

  for (const endVisit of [stop, undo]) {
    await visitFile(start);
    await ben.client.getGame(id);
    expect(
      (await ben.client.sendCommand(id, { command_type: 'enter_dungeon', dungeon_id: 'bridge' })).accepted,
    ).toBe(true);
    expect((await ben.client.sendCommand(id, { command_type: 'travel_to_town' })).accepted).toBe(true);
    expect(await saveIds()).toHaveLength(3);
    await endVisit();
    expect(await saveIds()).toEqual([save.id]);
  }

  const { game_number } = await campaign();
  expect((await rawOrder('DELETE', '/campaign', { game_number })).statusCode).toBe(200);
  await sweep();
  await ben.client.getTable(id);
  await ben.client.restoreSave(id, save.id);
  const restored = await ben.client.getGame(id);
  expect(restored.view.party).toEqual(entered.game.view.party);
  expect(restored.view.location).toEqual(entered.game.view.location);
});

it("warns when deleting the other party's last save during a visit", async () => {
  await refereeGame();
  await stop();
  await visitFile();
  const first = campaignPath();
  await ben.client.getGame(id);
  await ben.client.endGame(id);

  await ben.client.getTable(id);
  await ben.client.startGame(id, { adventure_id: start, seed: 5 });
  await stop();
  await visitFile(barrow);
  const second = campaignPath();
  const playing = await ben.client.getGame(id);
  await ben.client.createSave(id, 'In the barrow');
  const saves = (await ben.client.listSaves(id)).items;
  const other = saves.find((save) => save.lobby_return);
  if (!other) throw Error('Missing save from the return to the lobby');
  expect(other).toMatchObject({ current: false, last_for_visit: true });
  expect(saves.find((save) => save.current)?.last_for_visit).toBe(false);

  await ben.client.deleteSave(id, other.id);
  await sweep();
  expect((await bx().raw('GET', first)).status).toBe(404);
  expect((await bx().get<CampaignInfo>(second)).open_run).not.toBeNull();
  expect((await ben.client.getGame(id)).session_id).toBe(playing.session_id);
});
it('Stage 2.16. an independent restored game survives removal of its source', async () => {
  await play();
  const save = await ben.client.createSave(id, 'Old');
  await ask();
  const payload = { game_number: ctx().tables.gameNumber(id), request_id: 'one' };
  const begin = () => rawOrder('POST', '/saves/' + save.id + '/new-game', payload);
  const response = await begin();
  expect(response.statusCode, response.body).toBe(201);
  const target = response.json<{ id: string }>().id;
  expect((await begin()).json()).toMatchObject({ id: target });
  await ben.client.deleteTable(id);
  id = target;
  expect((await ben.client.getGame(id)).seats[0]?.user_id).toBe(ben.id);
  expect(db().get('SELECT character_id FROM seats WHERE table_id=?', id)?.character_id).toBeNull();
  await ask();
  expect((await campaign()).lasting).toBe(true);
});
it('Stage 2.22. a failed restore commit leaves no save or session', async () => {
  await later();
  await fillAutosaves();
  const save = await ben.client.createSave(id, 'Here');
  const old = () => [db().all('SELECT * FROM saves'), db().all('SELECT * FROM feed'), ctx().tables.game(id)];
  const before = old();
  const set = vi.spyOn(ctx().tables, 'setGame').mockImplementationOnce(() => {
    throw Error('commit failed');
  });
  await expect(ben.client.askToRestore(id, save.id)).rejects.toBeDefined();
  set.mockRestore();
  expect(old()).toEqual(before);
  const made = json<{ save: string; copy: string }>(row(), 'made_json');
  expect(made.save).toBeTruthy();
  await sweep();
  await gone('saves/' + made.save);
  await gone('sessions/' + made.copy);
});
it('Stage 2.33. a referee leaves the Vale on the road and the next visit starts there', async () => {
  await refereeGame(valeStart);
  const { game } = await ben.client.sendCommand(id, { command_type: 'set_out' });
  expect(game.mode).toBe('traveling');
  await stop();
  const state = await campaign();
  expect(state.map?.at).toBeTruthy();
  expect(json<Call[]>(row(), 'calls_json').find((c) => c.kind === 'convert')?.body?.keep).toBe('adventure');
  await visitFile(valeNext);
  const visit = await ben.client.getGame(id);
  expect(visit.mode).toBe('traveling');
  expect(visit.view.travel?.at).toEqual(state.map?.at);
});

function campaignPath() {
  return '/v1/campaigns/' + String(ctx().tables.row(id)?.campaign_id);
}
async function newFrom(save: string) {
  const result = await rawOrder('POST', '/saves/' + save + '/new-game', {
    game_number: ctx().tables.gameNumber(id),
    request_id: 'new_' + save,
  });
  expect(result.statusCode, result.body).toBe(201);
  return result.json<{ id: string }>().id;
}
async function loseClose() {
  await later([ben, cy]);
  let sends = 0;
  const spy = fault('close', async (send) => {
    const reply = await send();
    if (++sends <= 2) throw lost();
    return reply;
  });
  await ask(ben, barrow);
  await answer(cy, 'agree', 409);
  for (const u of [ben, cy]) expect(ctx().tables.detailFor(id, u.id).campaign?.act?.status).toBe('pending');
  const state = await campaign();
  expect(state.act?.status).toBe('failed');
  expect((await campaign(cy)).act).toEqual(state.act);
  expect(sends).toBe(2);
  return { spy, sends: () => sends, state };
}
it('Stage 2.4. one recovery and one simultaneous retry for a lost close', async () => {
  const { sends, state } = await loseClose();
  const code = (await ben.client.getTable(id)).invite_code;
  await ana.client.joinTable(code ?? '');
  await retry(ana, 403);
  const send = () =>
    rawOrder('POST', '/acts/' + state.act?.id + '/retry', {
      game_number: state.game_number,
      attempt: state.act?.attempt,
    });
  const results = await Promise.all([send(), send()]);
  expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
  expect(sends()).toBe(3);
  expect(row().status).toBe('done');
});
it.each(['move', 'rejoin'])('Stage 2.4. retry rights expire on %s', async (kind) => {
  await loseClose();
  const code = (await ben.client.getTable(id)).invite_code;
  if (kind === 'move') {
    db().run('UPDATE seats SET user_id=NULL WHERE table_id=? AND user_id=?', id, ben.id);
    ctx().places.move(id, ben.id, ana.id, cy.id);
    await retry(ana, 403);
  } else {
    await ben.client.leaveTable(id);
    await ben.client.joinTable(code ?? '');
    await retry(ben, 403);
  }
  await retry(cy);
});
it('Stage 2.7. restart after an open with an unreadable game still allows undo', async () => {
  await refereeGame();
  await stop();
  const set = vi.spyOn(ctx().tables, 'setGame').mockImplementationOnce(() => {
    throw Error('stop before commit');
  });
  await post(ben, 'campaign/visits', await body(ben), 409);
  set.mockRestore();
  const session = json<{ session: string }>(row(), 'made_json').session;
  const entry = json<{ entry: { party: string[]; clock_rounds: number } }>(row(), 'subject_json').entry;
  await restart();
  const raw = bx().raw.bind(bx());
  vi.spyOn(bx(), 'raw').mockImplementation(async (m, p, o) =>
    m === 'GET' && p.startsWith('/v1/sessions/' + session)
      ? problem(500, 'session_unreadable')
      : raw(m, p, o),
  );
  const state = await campaign();
  expect(state.visit).toMatchObject({
    may_undo: true,
    entry: { party: ['Wren'], clock_rounds: entry.clock_rounds },
  });
  expect((await ben.client.getTable(id)).game?.unreadable).toBe(true);
  expect(db().get('SELECT user_id FROM seats WHERE session_id=?', session)?.user_id).toBe(cy.id);
  expect(state.act).toBeNull();
  await undo();
  expect(ctx().tables.phase(id)).toBe('between');
});
it('Stage 2.20. a held open arrives after the replacement visit was undone', async () => {
  await refereeGame();
  await stop();
  const held: Array<() => Promise<BxapiRawResponse>> = [];
  const keys: string[] = [];
  fault('runs', async (send, o) => {
    keys.push(o?.idempotencyKey ?? '');
    if (!held.length) {
      held.push(send);
      throw lost();
    }
    if (keys.length === 2) return problem(409, 'idempotency_key_interrupted');
    return send();
  });
  await post(ben, 'campaign/visits', await body(ben), 409);
  expect((await campaign()).act?.status).toBe('failed');
  await retry();
  expect(keys).toHaveLength(3);
  expect(keys[0]).toEqual(keys[1]);
  expect(keys[0]).not.toEqual(keys[2]);
  await undo();
  expect((await held[0]?.())?.status).toBe(409);
  expect((await bx().get<CampaignInfo>(campaignPath())).open_run).toBeNull();
});
it('Stage 2.21. the next entry survives a restart before the open reaches bxapi', async () => {
  await later();
  const dbRun = db().run.bind(db());
  let stopped = false;
  const stop = vi.spyOn(db(), 'run').mockImplementation((sql, ...params) => {
    if (stopped) throw Error('stopped');
    const result = dbRun(sql, ...params);
    if (sql.startsWith('UPDATE acts SET subject_json') && params.includes(7)) stopped = true;
    return result;
  });
  const spy = vi.spyOn(bx(), 'raw');
  await rawOrder('POST', '/campaign/go-on', await body(ben, barrow));
  stop.mockRestore();
  expect(spy.mock.calls.filter(([m, p]) => m === 'POST' && p.endsWith('/runs'))).toEqual([]);
  expect(row()).toMatchObject({ status: 'pending', step: 7 });
  expect(actCalls().find((c) => c.kind === 'open')?.result).toBe('unsent');
  const saved = json<{ entry: { party: string[]; clock_rounds: number }; number: number }>(
    row(),
    'subject_json',
  );
  expect(saved).toMatchObject({ entry: { party: ['Ben'], clock_rounds: expect.any(Number) }, number: 3 });
  await restart();
  const reject = fault('runs', async () => {
    throw lost();
  });
  expect((await campaign()).act?.status).toBe('failed');
  reject.mockRestore();
  await retry();
  expect((await campaign()).visit?.entry).toMatchObject({
    party: saved.entry.party,
    clock_rounds: saved.entry.clock_rounds,
  });
  await loseSession();
  await undo();
  expect(ctx().tables.phase(id)).toBe('between');
});
async function loseSession() {
  await bx().request('DELETE', '/v1/sessions/' + ctx().tables.game(id)?.sessionId);
  ctx().game.release(id);
  await ben.client.getGame(id).catch(() => null);
}
it('Stage 2.15. a new party can wait out an outage and delete two pages of sessions', async () => {
  await refereeGame();
  await stop();
  await visitFile();
  const save = await ben.client.createSave(id, 'Here');
  const root = campaignPath();
  await stop();
  for (let i = 0; i < 60; i++) await bx().post('/v1/saves/' + save.id + '/restore', {});
  const list = () =>
    bx().get<{ total: number }>('/v1/sessions', { campaign_id: root.split('/').at(-1) ?? '' });
  expect((await list()).total).toBe(60);
  const outage = vi.spyOn(bx(), 'raw').mockImplementation(async () => {
    throw lost();
  });
  expect(
    (await rawOrder('DELETE', '/campaign', { game_number: ctx().tables.gameNumber(id) })).statusCode,
  ).toBe(200);
  expect(ctx().tables.phase(id)).toBe('lobby');
  await expect(ben.client.restoreSave(id, save.id)).rejects.toMatchObject({
    problem: { code: 'campaign_busy' },
  });
  outage.mockRestore();
  await sweep();
  expect((await list()).total).toBe(0);
  await gone(root.slice(4));
}, 60000);
it('Stage 2.28. the missing campaign stays on the table between adventures', async () => {
  await refereeGame();
  await stop();
  const old = ctx().tables.row(id)?.campaign_id;
  await bx().request('DELETE', campaignPath());
  expect(await campaign()).toMatchObject({ lasting: true, unavailable: true });
  expect(ctx().tables.row(id)?.campaign_id).toBe(old);
});
it('Stage 2.32. the link alone makes the party leave the chart and place', async () => {
  await play([ben], valeStart);
  await ask(ben, valeNext);
  const save = await ben.client.createSave(id, 'Here');
  await ask(ben, valeStart);
  const target = await newFrom(save.id);
  await ben.client.deleteTable(id);
  await sweep();
  id = target;
  const offer = choiceOf(await campaign(), valeStart);
  expect(offer?.losses.map((l) => l.code)).toEqual(expect.arrayContaining(['starts_over', 'chart', 'place']));
  await ask(ben, valeStart);
  expect(promotion()?.body).toMatchObject({
    keep: 'party',
    map_adventure_id: db().get("SELECT adventure_id FROM samples WHERE file_name='alder.json'")?.adventure_id,
  });
});
it.each([true, false])('Stage 2.34. a departure on the road with a session link %s', async (link) => {
  await play([ben], valeStart);
  const { game } = await ben.client.sendCommand(id, { command_type: 'set_out' });
  await bx().post('/v1/sessions/' + game.session_id + '/commands', { command_type: 'leave_adventure' });
  const live = await ctx().game.load(id, game.session_id);
  if (!live.source) throw Error();
  if (link) live.source.campaign = { id: 'gone', run: 1 };
  expect(live.mode).toBe('left');
  const state = await campaign();
  if (link) {
    expect(state.adventures.every((a) => a.leave?.includes(road))).toBe(true);
    expect(state.going_on?.can).toBe(false);
    const spy = vi.spyOn(bx(), 'raw');
    await ask(ben, valeNext, 409);
    expect(spy.mock.calls.some(([m, p]) => m === 'POST' && p.endsWith('/saves'))).toBe(false);
  } else {
    expect(choiceOf(state, valeNext)?.leave).toBeUndefined();
    await ask(ben, valeNext);
    expect((await ben.client.getGame(id)).mode).toBe('traveling');
  }
});

async function named(names: string[], adventure = valeStart, owner = ben) {
  id = (await createGame(owner, adventure)).id;
  for (const name of names)
    await owner.client.addToRoster(id, (await createCharacter(owner, name, 'fighter', 11, id)).id);
  await owner.client.startGame(id, { adventure_id: adventure, seed: 5 });
}
async function waitInTown(...ids: string[]) {
  for (const character_id of ids)
    expect((await ben.client.sendCommand(id, { command_type: 'leave_behind', character_id })).accepted).toBe(
      true,
    );
}
const firstPC = 'character-0001',
  secondPC = 'character-0002',
  thirdPC = 'character-0003';
async function fall() {
  expect((await ben.client.sendCommand(id, { command_type: 'set_out' })).accepted).toBe(true);
  const game = await damage(firstPC);
  expect(game.ended).toBe(true);
  return { game_number: game.game_number, revision: game.revision, character_ids: [secondPC] };
}
it('Stage 2.10. Dagny waits for Wren and can carry on with her', async () => {
  await named(['Ben', 'Wren', 'Dagny']);
  const result = await ctx().game.command(
    id,
    await ben.client.me(),
    'referee',
    commandFor(server, id, {
      command_type: 'set_retainer',
      member_id: thirdPC,
      employer_id: secondPC,
    } as const),
    'terms',
  );
  expect(result.accepted).toBe(true);
  await damage(thirdPC);
  await waitInTown(thirdPC, secondPC);
  const order = await fall();
  expect((await campaign()).carry_on?.groups.flatMap((g) => g.candidates)).toContainEqual({
    id: thirdPC,
    name: 'Dagny',
    starter: false,
  });
  expect((await preview({ ...order, character_ids: [thirdPC] })).rejections).not.toEqual([]);
  expect((await preview({ ...order, character_ids: [secondPC, thirdPC] })).rejections).toEqual([]);
});
it('Stage 2.13. undo puts Pim back in town with the same player when bxapi loses the game', async () => {
  await named(['Ben', 'Pim']);
  await waitInTown(secondPC);
  await ask(ben, valeNext);
  const game = await ben.client.getGame(id);
  expect(
    (await ben.client.sendCommand(id, { command_type: 'rejoin', character_id: secondPC })).accepted,
  ).toBe(true);
  await loseSession();
  expect((await campaign()).visit).toMatchObject({
    entry: { party: ['Ben'], clock_rounds: game.view.clock_rounds },
    may_undo: true,
  });
  await undo();
  expect((await campaign()).waiting).toContainEqual(
    expect.objectContaining({ name: 'Pim', town: 'Millford', user_id: ben.id }),
  );
});
it('Stage 2.17. start again plays a removed adventure', async () => {
  const file = await ben.client.rollPlayableAdventure({ town: 'Old village' });
  await play();
  await ask(ben, file.id);
  await ben.client.removePlayableAdventure(file.id);
  await damage(firstPC);
  const target = await ben.client.startAgain(id);
  expect(target.adventure_id).toBe(file.id);
  await ben.client.rollParty(target.id);
  await ben.client.startGame(target.id, { adventure_id: file.id, seed: 5 });
  expect((await ben.client.getGame(target.id)).view.party.length).toBeGreaterThan(0);
});
it('Stage 2.18. a second loss starts a game of the second adventure', async () => {
  await play();
  const save = await ben.client.createSave(id, 'Early');
  await damage(firstPC);
  const first = await ben.client.startAgain(id);
  await ben.client.askToRestore(id, save.id);
  await ask();
  await damage(firstPC);
  const second = await ben.client.startAgain(id);
  expect(second.id).not.toBe(first.id);
  expect(second.adventure_id).toBe(next);
});
async function apartGames() {
  await named(['Ben', 'Pim']);
  await waitInTown(secondPC);
  await ask(ben, valeNext);
  const save = await ben.client.createSave(id, 'Here');
  await ask(ben, valeStart);
  return { source: id, root: campaignPath(), target: await newFrom(save.id) };
}
it.each([true, false])(
  'Stage 2.19. releasing both generations at the same revisions, second save after the fall %s',
  async (fallen) => {
    const { source, root, target } = await apartGames();
    id = target;
    const standing = await ben.client.createSave(id, 'Still standing');
    const order = await fall();
    const spy = vi.spyOn(bx(), 'raw');
    await post(ben, 'campaign/carry-on', { ...order, version: 'stale' }, 409);
    expect(spy.mock.calls.some(([m, p]) => m === 'POST' && p.endsWith('/saves'))).toBe(false);
    expect((await ben.client.listTables()).items.find((t) => t.id === id)?.carry_on).toBe('nobody');
    const other = await newFrom(fallen ? (await ben.client.createSave(id, 'Fallen')).id : standing.id);
    id = other;
    const before = await ben.client.getGame(id);
    await post(
      ben,
      'campaign/go-on',
      { adventure: valeStart, game_number: before.game_number, version: 'stale' },
      409,
    );
    await ben.client.deleteTable(source);
    await sweep();
    await gone(root.slice(4));
    expect(await bx().get('/v1/sessions', { campaign_id: root.split('/').at(-1) ?? '' })).toMatchObject({
      total: 2,
    });
    expect((await ben.client.getGame(id)).revision).toBe(before.revision);
    const released = await campaign();
    if (fallen) {
      expect(before.view.party_fallen).toBe(true);
      expect(released.going_on).toBeNull();
      expect(released.carry_on?.status).toBe('ready');
    } else expect(released.going_on?.can).toBe(true);
    spy.mockRestore();
    const replies: number[] = [];
    fault('campaign', async (send) => {
      const result = await send();
      replies.push(result.status);
      return result;
    });
    if (fallen) await carry({ ...order, game_number: before.game_number, revision: before.revision });
    else await ask(ben, valeStart);
    id = target;
    expect((await campaign()).carry_on?.status).toBe('ready');
    await carry(order);
    expect(replies).toEqual([201, 201]);
  },
);
it('Stage 2.28. losing the source frees its descendants without changing their games', async () => {
  const { source, root, target } = await apartGames();
  await bx().request('DELETE', root);
  expect((await campaign()).lasting).toBe(false);
  expect(ctx().tables.row(target)?.apart_from).toBeNull();
  id = target;
  expect((await campaign()).going_on?.can).toBe(true);
  id = source;
  await ask(ben, valeNext);
  expect(row().status).toBe('done');
});
it.each([false, true])('Stage 2.25. visit one after a linked game, lost open %s', async (lostOpen) => {
  const { target } = await apartGames();
  await ben.client.deleteTable(id);
  await sweep();
  id = target;
  await carry(await fall());
  expect(promotion()?.body?.keep).toBe('party');
  expect((await bx().get<CampaignInfo>(campaignPath())).last_run).toBeNull();
  if (lostOpen) {
    const late = fault('runs', async (send) => {
      await send();
      throw lost();
    });
    await post(ben, 'campaign/visits', await body(ben, valeStart), 409);
    late.mockRestore();
    await failRecovery();
    await retry();
  } else await visitFile(valeStart);
  expect(json(row(), 'subject_json')).toMatchObject({ number: 1 });
  expect(await bx().get(campaignPath())).toMatchObject({ open_run: { number: 1 }, run_count: 1 });
});
async function failRecovery() {
  const root = campaignPath();
  const raw = bx().raw.bind(bx());
  const failed = vi
    .spyOn(bx(), 'raw')
    .mockImplementation(async (m, p, o) =>
      m === 'GET' && p === root ? problem(500, 'unknown') : raw(m, p, o),
    );
  expect((await campaign()).act?.status).toBe('failed');
  failed.mockRestore();
}
it.each([false, true])(
  'Stage 2.27. each ordered selection has its own version, lasting %s',
  async (lasting) => {
    await named(['Ben', 'Edda', 'Pim']);
    await ask(ben, valeNext);
    if (!lasting) {
      await bx().request('DELETE', campaignPath());
      await campaign();
    }
    await waitInTown(secondPC, thirdPC);
    const order = await fall();
    const choice = await preview(order);
    const other = await preview({ ...order, character_ids: lasting ? [thirdPC] : [secondPC, thirdPC] });
    const line = { code: 'waiting', characters: ['Pim'], town: 'Millford' };
    if (lasting) expect(other.losses).toEqual(choice.losses);
    else expect(choice.losses).toContainEqual(line);
    expect(other.losses.some((l) => l.code === 'waiting')).toBe(false);
    expect(choice.version).not.toBe(other.version);
    expect((await post(ben, 'campaign/carry-on', { ...order, version: other.version })).json()).toEqual(
      choice,
    );
    expect((await campaign()).question).toBeNull();
    await cy.client.joinTable((await ben.client.getTable(id)).invite_code ?? '');
    await post(ben, 'campaign/carry-on', { ...order, version: choice.version });
    expect((await campaign(cy)).question?.losses).toEqual(choice.losses);
    await answer(cy);
    expect((await campaign()).party?.members.map((m) => m.name)).toEqual(['Edda']);
  },
);

it.each(['close', 'restore', 'adventures', 'campaign'])(
  'Stage 2.23. ownership after a failed %s',
  async (step) => {
    if (step === 'campaign') await play([ben, cy]);
    else await later([ben, cy]);
    const file = await cy.client.rollPlayableAdventure({ town: 'Cy town' });
    await ask(cy, file.id);
    fault(step, async () => problem(409, 'campaign_conflict'));
    await answer(ben, 'agree', 409);
    if (step === 'close') {
      for (const u of [ben, cy])
        expect(choiceOf(await campaign(u), file.id)).toMatchObject({
          added_by: { name: 'Cy' },
          private: false,
        });
    } else {
      expect(choiceOf(await campaign(), file.id)).toBeUndefined();
      expect(choiceOf(await campaign(cy), file.id)?.private).toBe(true);
    }
  },
);
it.each([false, true])(
  'Stage 2.23 and 29. a lost add and a delayed read, interrupted %s',
  async (interrupt) => {
    await later([ben, cy]);
    const file = await cy.client.rollPlayableAdventure({ town: 'The grove' });
    const before = Number(db().get('SELECT next_key FROM campaigns')?.next_key);
    const key = 'a' + before;
    const reserved = () =>
      db().get('SELECT key,state FROM campaign_adventures WHERE adventure_id=?', file.id);
    const keys: string[] = [];
    const path = campaignPath() + '/adventures';
    const raw = bx().raw.bind(bx());
    const beforeAdd = await raw('GET', path);
    const replies: number[] = [];
    let hide = true;
    vi.spyOn(bx(), 'raw').mockImplementation(async (method, url, options) => {
      if (url !== path) return raw(method, url, options);
      if (method === 'GET' && hide) return beforeAdd;
      if (method !== 'POST') return raw(method, url, options);
      keys.push(options?.idempotencyKey ?? '');
      if (interrupt && keys.length === 2) return problem(409, 'idempotency_key_interrupted');
      const result = await raw(method, url, options);
      replies.push(result.status);
      if (keys.length === 1) throw lost();
      return result;
    });
    await ask(cy, file.id);
    await answer(ben, 'agree', 503);
    expect(reserved()).toEqual({ state: 'reserved', key });
    expect(choiceOf(await campaign(), file.id)).toBeUndefined();
    const reply = await ask(cy, file.id, interrupt ? 409 : 200);
    if (interrupt) {
      expect(reply.json()).toMatchObject({ code: 'campaign_busy' });
      expect(reserved()).toEqual({ state: 'reserved', key });
      await ask(cy, barrow);
      await answer(cy, 'withdraw');
    }
    expect(keys).toHaveLength(2);
    expect(keys[0]).toEqual(keys[1]);
    hide = false;
    expect(replies).toEqual(interrupt ? [201] : [201, 201]);
    if (interrupt) await ask(cy, file.id);
    expect(reserved()).toEqual({ state: 'added', key });
    expect(choiceOf(await campaign(), file.id)?.added_by?.name).toBe('Cy');
    expect(db().get('SELECT next_key FROM campaigns')?.next_key).toBe(before + 1);
    const list = await bx().get<{ items: { key: string }[] }>(campaignPath() + '/adventures');
    expect(list.items.filter((item) => item.key === key)).toHaveLength(1);
    if (!(await campaign()).question) await ask(cy, file.id);
    await answer(ben);
    expect(keys).toHaveLength(2);
    expect((await campaign()).visit?.adventure.listing.id).toBe(file.id);
  },
);
it.each([false, true])('Stage 2.24 and 26. Cy’s adventure stays on Ben’s list, linked %s', async (linked) => {
  const file = (await cy.client.addPlayableAdventure(JSON.parse(vale(false)))).adventure;
  await named(['Ben', 'Pim'], file.id, cy);
  await ben.client.joinTable((await cy.client.getTable(id)).invite_code ?? '');
  if (linked) {
    await ask(cy, valeNext);
    await answer(ben);
    await ask(cy, file.id);
    await answer(ben);
    await bx().request('DELETE', campaignPath());
    await campaign();
  }
  await ctx().game.command(
    id,
    await ben.client.me(),
    'referee',
    commandFor(server, id, { command_type: 'add_journal_entry', text: 'Old town' } as const),
    'note',
  );
  expect(
    (await cy.client.sendCommand(id, { command_type: 'leave_behind', character_id: secondPC })).accepted,
  ).toBe(true);
  expect((await cy.client.sendCommand(id, { command_type: 'set_out' })).accepted).toBe(true);
  const game = await damage(firstPC);
  await carry({ game_number: game.game_number, revision: game.revision, character_ids: [secondPC] });
  await answer(cy);
  expect(choiceOf(await campaign(), file.id)).toMatchObject({ private: false, starts_over: linked });
  if (!linked) return;
  const refusal = fault('adventures', async () => problem(422, 'content_invalid'));
  await post(cy, 'campaign/visits', await body(cy, file.id));
  await answer(ben, 'agree', 422);
  refusal.mockRestore();
  for (const u of [ben, cy]) expect(choiceOf(await campaign(u), file.id)?.journal).toBe(true);
  const journal = await server.server.app.inject({
    method: 'GET',
    url: '/api/tables/' + id + '/campaign/adventures/' + file.id + '/journal',
    headers: { authorization: 'Bearer ' + ben.token },
  });
  expect(journal.json()).toMatchObject({ journal: [{ text: 'Old town' }] });
  expect(
    db().get(
      'SELECT key,state FROM campaign_adventures WHERE campaign_id=? AND adventure_id=?',
      ctx().tables.row(id)?.campaign_id ?? null,
      file.id,
    ),
  ).toEqual({ key: null, state: null });
  await post(cy, 'campaign/visits', await body(cy, file.id));
  await answer(ben);
  expect((await campaign()).visit?.adventure.listing.id).toBe(file.id);
});

it('Stage 2.30. the referee can publish a file, change the rules and give a seat', async () => {
  await refereeGame();
  await stop();
  const game_number = ctx().tables.gameNumber(id);
  const file = '/campaign/adventures/' + next;
  const update = async (path: string, data: object, method: 'PUT' | 'PATCH' = 'PUT') => {
    const result = await rawOrder(method, path, { game_number, ...data });
    expect(result.statusCode, result.body).toBe(200);
  };
  await update(file, { published: false });
  expect(choiceOf(await campaign(cy), next)).toBeUndefined();
  expect(choiceOf(await campaign(), next)?.published).toBe(false);
  const spy = vi.spyOn(bx(), 'raw');
  await update(file, { published: true });
  expect(choiceOf(await campaign(cy), next)?.published).toBeUndefined();
  expect(choiceOf(await campaign(cy), next)).toBeDefined();
  await update('', { settings: { ruleset: { xp_award_timing: 'immediate' } } }, 'PATCH');
  for (const [, , o] of spy.mock.calls.filter(([m]) => m === 'PATCH'))
    expect(o?.body).toMatchObject({ expected_revision: expect.any(Number) });
  const info = await bx().get<CampaignInfo>(campaignPath());
  expect(info.ruleset.xp_award_timing).toBe('on_return');
  await update('/campaign/seats/' + firstPC, { user_id: null });
  expect((await campaign()).party?.members[0]?.user_id).toBeNull();
  await update('/campaign/seats/' + firstPC, { user_id: cy.id });
  await visitFile();
  expect((await cy.client.getGame(id)).seats[0]?.user_id).toBe(cy.id);
});
