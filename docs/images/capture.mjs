#!/usr/bin/env node
// Regenerates the screenshots in docs/images.
//
// Usage, from the repository root, with bxapi running and the client built (`npm run build`):
//
//   node docs/images/capture.mjs
//
// The script starts a temporary bxvtt server and plays all four included adventures
// in headless Chromium. It writes one WebP per screen, stops its server and removes the games and temporary data.
//
// The browsers send only the commands that a screenshot shows, such as the town purchase. Every other game command,
// declaration, and fight goes through the HTTP API in a fixed order, so the session's dice come out the same on
// every run and each screenshot shows the same moment. The script fails when a page isn't in the mode its
// screenshot needs, so a stray fight can't end up in a screenshot of exploring. If you change a command before a
// screenshot, check every image after it.
//
// No picture shows an invite link or a return link. The personal adventure is the Reed Landing test fixture.
//
// Settings (environment variables):
//
// - BXAPI_URL: where bxapi listens. Default: http://127.0.0.1:8651
// - BXVTT_CAPTURE_PORT: the port of the temporary bxvtt server. Default: 8670
// - CAPTURE_ONLY: a comma-separated list of file names (without the extension) to keep. The script still plays
//   the whole game, but it writes only those files.
// - CAPTURE_PARTS selects games by name, separated by commas. The default runs all of them.
//   In The Drowned Bell, `alone` and `friends` play without a referee. With a referee, `game` fights by range,
//   `grid` fights on a grid and `company` hires retainers and takes on a companion.
//   In The Toll at Crookback Bridge, `kingsway` follows the road to the bridge, `journey` shows the referee's
//   tools, `flight` follows a pursuit and `exit` shows how to leave the field.
//   The campaign parts are `campaign` for the Bell and the barrow, `question` for a friend's adventure,
//   `survivors` for the end screen, the Kingsway and Home, and `referee` for the lobby between adventures.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { purgeBxapi } from '../../scripts/purge-bxapi.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = dirname(fileURLToPath(import.meta.url));
const bxapiUrl = process.env.BXAPI_URL ?? 'http://127.0.0.1:8651';
const port = process.env.BXVTT_CAPTURE_PORT ?? '8670';
const base = `http://127.0.0.1:${port}`;
const only = process.env.CAPTURE_ONLY?.split(',').map((name) => name.trim());
const viewport = { width: 1440, height: 900 };
const LISTED_ADVENTURES = [
  'The Barrow of the Forgotten King',
  'The Drowned Bell',
  'The Second Ram',
  'The Toll at Crookback Bridge',
];

// A fixed session seed makes the dice repeat when the same commands run in the same order.
const SESSION_SEED = 1981;
/** The rules of a battle without a map and by side initiative, which a new game doesn't have. */
const WITHOUT_A_MAP = { combat_mode: 'abstract', individual_initiative: false };
// The grid table's seed opens its fight with the goblins 30 feet away, and in round 1 Mazpar, Clarence, and Flarg act
// before any goblin does.
const GRID_SEED = 7;
// The third table's seed, under which both of the town's people for hire take their offers.
const COMPANY_SEED = 7;
// Seeds for the games with no referee: the party that the server rolls, the dice of a game that meets the goblins on
// even terms, and the dice of a game whose party falls to them.
const PARTY_SEED = 41;
const EVEN_SEED = 7;
const LOSS_SEED = 5;
const TOLL = 'sample:the-toll-bridge';
// The bandits surprise the party at the Gibbet before the wolves join the fight.
const GIBBET_SEED = 30;
const TABLE_NAME = 'Thursday at the Drowned Bell';

const dataDir = mkdtempSync(join(tmpdir(), 'bxvtt-capture-'));
let server = null;
let browser = null;

/** The requests that act on a table's game. Each one names the game by its number. */
const ORDER = /^\/tables\/([^/]+)\/(game(\/.*)?|order-questions)$/;

/** Calls the bxvtt HTTP API as one user. */
function client(token = null) {
  const call = async (method, path, given) => {
    const table = method === 'GET' ? undefined : ORDER.exec(path)?.[1];
    const body =
      table === undefined
        ? given
        : { ...given, game_number: (await call('GET', `/tables/${table}`)).game_number };
    const response = await fetch(`${base}/api${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        'x-bxvtt-protocol': '1',
        ...(token === null ? {} : { authorization: `Bearer ${token}` }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`${method} ${path} answered ${response.status}: ${text}`);
    return text === '' ? null : JSON.parse(text);
  };
  return call;
}

async function startServer() {
  const health = await fetch(new URL('/health', bxapiUrl)).catch(() => null);
  if (health === null || !health.ok) {
    throw new Error(`bxapi does not answer at ${bxapiUrl}. Start it, or set BXAPI_URL.`);
  }
  if (
    !existsSync(join(root, 'apps', 'server', 'dist', 'main.js')) ||
    !existsSync(join(root, 'apps', 'web', 'dist'))
  ) {
    throw new Error('bxvtt is not built. Run `npm run build` first.');
  }
  const env = { ...process.env };
  delete env.BXVTT_HOST_KEY;
  server = spawn(
    process.execPath,
    ['--disable-warning=ExperimentalWarning', join(root, 'apps', 'server', 'dist', 'main.js')],
    {
      cwd: root,
      stdio: 'ignore',
      env: {
        ...env,
        BXVTT_PORT: port,
        BXVTT_DATA_DIR: dataDir,
        BXAPI_URL: bxapiUrl,
        BXVTT_RELAX_LIMITS: 'true',
        BXVTT_ALLOW_CHARACTER_SEEDS: 'true',
        BXVTT_ALLOW_GAME_SEEDS: 'true',
        BXVTT_LOG_LEVEL: 'silent',
      },
    },
  );
  console.log(`The capture server is process ${server.pid} on port ${port}.`);
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const response = await fetch(`${base}/api/health`).catch(() => null);
    if (response?.ok) return;
    await sleep(200);
  }
  throw new Error(`The capture server did not start on port ${port}.`);
}

/** Creates a user and returns the user, the token, and an API caller. */
async function newPerson(name) {
  const { user, token } = await client()('POST', '/users', { name });
  return { name, user, token, call: client(token) };
}

/** Opens a browser context that is already signed in as a person. */
async function newPage(person, { seedRolls, phone = false } = {}) {
  const context = await browser.newContext({
    viewport: phone ? { width: 390, height: 844 } : viewport,
    deviceScaleFactor: phone ? 2 : 1,
    storageState: {
      cookies: [],
      origins: [
        {
          origin: base,
          localStorage: [
            { name: 'bxvtt.identity', value: JSON.stringify({ token: person.token, user: person.user }) },
          ],
        },
      ],
    },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  if (seedRolls !== undefined) {
    await page.route('**/api/tables/*/ability-rolls', async (route) => {
      const request = route.request();
      if (request.method() !== 'POST') return route.continue();
      const body = JSON.parse(request.postData() ?? '{}');
      return route.continue({ postData: JSON.stringify({ ...body, seed: seedRolls }) });
    });
  }
  return page;
}

/** Converts a PNG to WebP in the browser, so the script needs no image library. */
async function toWebp(png) {
  const page = await browser.newPage();
  try {
    const encoded = await page.evaluate(async (data) => {
      const blob = await (await fetch(`data:image/png;base64,${data}`)).blob();
      const bitmap = await createImageBitmap(blob);
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      canvas.getContext('2d').drawImage(bitmap, 0, 0);
      const out = await canvas.convertToBlob({ type: 'image/webp', quality: 0.92 });
      const bytes = new Uint8Array(await out.arrayBuffer());
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000)
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(binary);
    }, png.toString('base64'));
    return Buffer.from(encoded, 'base64');
  } finally {
    await page.close();
  }
}

/** Closes every toast on a page. A dialog makes the page behind it inert, so this runs before one opens. */
async function dismissToasts(page) {
  for (const button of await page.getByRole('button', { name: 'Close notification' }).all()) {
    await button.click().catch(() => {});
  }
}

/**
 * Closes the cards that open at the top of the stage on their own: a journal note, such as an adventure's landing
 * text, and a level card. They cover the map or the battle board, and no screenshot is about them.
 */
async function closeStageCards(page) {
  const cards = page.getByRole('region', { name: /^(Journal entr(y|ies)|Level gained)$/ });
  for (let tries = 0; tries < 5 && (await cards.count()) > 0; tries += 1) {
    await cards
      .first()
      .getByRole('button', { name: 'Close', exact: true })
      .click({ timeout: 2000 })
      .catch(() => {});
    await sleep(500);
  }
}

/** Takes focus off whatever has it, so that no focus ring shows after a dialog closes or a page moves focus. */
const blur = (page) => page.evaluate(() => document.activeElement?.blur());

/** Scrolls the story to its last entry when a button over it offers that. An open dialog leaves the story as it is. */
async function showNewest(page) {
  if ((await page.getByRole('dialog').count()) > 0) return;
  const button = page.getByRole('button', { name: 'Newest' });
  if ((await button.count()) === 0) return;
  await button
    .first()
    .click({ timeout: 2000 })
    .catch(() => {});
}

/** Hides the text of every field with an invite link or a return link, and throws when one shows anywhere else. */
async function hideLinks(page) {
  await page.evaluate(() => {
    for (const field of document.querySelectorAll('input, textarea'))
      if (/\/(join|return)\//.test(field.value)) field.style.color = 'transparent';
  });
  const shown = await page.evaluate(() => /\/(join|return)\/\S/.test(document.body.innerText));
  if (shown) throw new Error('The page shows an invite link or a return link outside a field.');
}

/**
 * Closes stage cards and toasts, scrolls the story to its end, moves the pointer away, waits for animation, hides links,
 * and writes one screenshot. Links are hidden last, so one that appears during the wait can't get into the picture.
 */
async function snap(page, name, { settle = 700 } = {}) {
  await closeStageCards(page);
  await dismissToasts(page);
  await showNewest(page);
  await page.mouse.move(2, 2);
  await sleep(settle);
  await hideLinks(page);
  if (only !== undefined && !only.includes(name)) return;
  const png = await page.screenshot({ type: 'png' });
  const webp = await toWebp(png);
  writeFileSync(join(outDir, `${name}.webp`), webp);
  console.log(`${name}.webp  ${Math.round(webp.length / 1024)} KiB`);
}

/** Calls the bxvtt API as one person at the capture's table. */
function at(person, tableId) {
  const game = () => person.call('GET', `/tables/${tableId}/game`);
  return {
    game,
    /** Sends one game command and returns the result. Throws when bxapi refuses it, unless `refusable`. */
    async send(command, { refusable = false } = {}) {
      const { revision } = await game();
      const result = await person.call('POST', `/tables/${tableId}/game/commands`, {
        command,
        expected_revision: revision,
      });
      if (!result.accepted && !refusable) {
        throw new Error(`bxapi refused ${command.command_type}: ${JSON.stringify(result.rejections)}`);
      }
      return result;
    },
    declare: (memberId, declaration) =>
      person.call('PUT', `/tables/${tableId}/game/declarations/${memberId}`, { declaration }),
    /** Stores what a member declares for the next round of a battle on a grid. */
    declareTactical: (memberId, declaration) =>
      person.call('PUT', `/tables/${tableId}/game/tactical/declarations/${memberId}`, { declaration }),
  };
}

/** Waits until a condition on the game holds, polling as one person. */
async function waitForGame(api, test, what, timeout = 30_000) {
  const started = Date.now();
  for (;;) {
    const game = await api.game();
    if (test(game)) return game;
    if (Date.now() - started > timeout) throw new Error(`Timed out waiting for ${what}.`);
    await sleep(250);
  }
}

/** The party member ID of a character, by name. */
function memberId(game, name) {
  const seat = game.seats.find((candidate) => candidate.name === name);
  if (seat === undefined) throw new Error(`Nobody named ${name} is in the party.`);
  return seat.member_id;
}

/** The first monster group still standing in the battle. */
function firstGroup(game) {
  return game.view.encounter?.groups.find((group) => !group.fled && group.count > 0);
}

/**
 * Plays battle rounds through the API until the battle ends: each declarer closes in on the first group still
 * standing, or attacks it once within 5 feet. Each player declares for their own characters, so the server
 * resolves each round by itself. Waits `pause` milliseconds after each round so the pages can play it back.
 * `opening` returns declarations by member ID that replace those for the first round. One that won't work
 * becomes a hold.
 */
async function fightOut(apis, { pause = 0, maxRounds = 20, opening = () => ({}) } = {}) {
  let game = await apis.ruth.game();
  for (let round = 0; round < maxRounds && game.mode === 'battle'; round += 1) {
    const group = firstGroup(game);
    if (group === undefined) break;
    const before = game.revision;
    const chosen = round === 0 ? opening(game) : {};
    const declarers = game.view.encounter.declarers;
    // The chosen declarations go last, so the round resolves only after any that won't work become holds.
    const order = [...declarers.filter((id) => !(id in chosen)), ...declarers.filter((id) => id in chosen)];
    for (const id of order) {
      const owner = game.seats.find((seat) => seat.member_id === id)?.user_id;
      const api = apis.byUser.get(owner) ?? apis.ruth;
      const distance = group.member_distance_feet?.[id] ?? group.distance_feet;
      const state = await api.declare(
        id,
        chosen[id] ??
          (distance > 5
            ? { action: 'move', move: 'close', target_group_id: group.id }
            : { action: 'attack', target_group_id: group.id }),
      );
      if (id in chosen && state?.refusals?.some((refusal) => refusal.member_id === id)) {
        console.log(`The opening action for ${id} won't work, so that member holds.`);
        await api.declare(id, { action: 'hold' });
      }
    }
    game = await waitForGame(apis.ruth, (next) => next.revision > before, 'the round to resolve');
    if (pause > 0) await sleep(pause);
  }
  if (game.mode === 'battle') throw new Error('The battle did not end.');
  if (game.mode !== 'exploring') throw new Error(`The battle ended in ${game.mode}, not exploring.`);
  return game;
}

/** Closes the aftermath card on a page, if it is open, once its playback has finished. */
async function closeAftermath(page) {
  const close = page.getByRole('button', { name: 'Close', exact: true });
  await close
    .first()
    .waitFor({ timeout: 30_000 })
    .catch(() => {});
  await page
    .getByRole('button', { name: 'Skip' })
    .click({ timeout: 1000 })
    .catch(() => {});
  await close
    .first()
    .click({ timeout: 5000 })
    .catch(() => {});
  await sleep(600);
}

/**
 * Ends a page's playback of a battle's last round with Skip playback, so the page leaves the battle. A round of
 * playback starts paused, and the page stays in the battle until its playback ends.
 */
async function skipPlayback(page) {
  const skip = page.getByRole('button', { name: /^Skip playback/ });
  for (let tries = 0; tries < 30; tries += 1) {
    if (await page.getByRole('banner').getByText('Exploring', { exact: true }).first().isVisible()) return;
    if (await skip.first().isVisible())
      await skip
        .first()
        .click()
        .catch(() => {});
    await sleep(1000);
  }
}

/** Fails the capture when a page doesn't show the mode a screenshot needs. */
async function expectMode(page, mode) {
  await page.getByRole('banner').getByText(mode, { exact: true }).first().waitFor({ timeout: 30_000 });
}

/**
 * Creates a character from an ability roll at a table, with its hit points and gold rolled before the purchases, as
 * the wizard makes one, and adds it to the table's roster.
 */
async function createCharacter(tableId, person, spec) {
  const starting = {
    class_id: spec.classId,
    ...(spec.spells === undefined ? {} : { starting_spell_ids: spec.spells }),
  };
  const roll = await person.call('POST', `/tables/${tableId}/ability-rolls`, { seed: spec.seed });
  await person.call('POST', `/ability-rolls/${roll.id}/hit-points`, starting);
  await person.call('POST', `/ability-rolls/${roll.id}/gold`, starting);
  const character = await person.call('POST', '/characters', {
    name: spec.name,
    class_id: spec.classId,
    alignment: 'lawful',
    ability_roll_id: roll.id,
    purchases: spec.buy.map((item_id) => ({ item_id })),
    equip_item_ids: spec.equip,
    ...(spec.spells === undefined ? {} : { starting_spell_ids: spec.spells }),
  });
  await person.call('POST', `/tables/${tableId}/roster`, { character_id: character.id });
  return character;
}

/**
 * Makes a game with no referee: the friends join, the server rolls the party, and each friend gets
 * the character at their place in the marching order, after the starter's. The game has a new game's rules unless
 * `ruleset` changes some. Returns its table ID, a function that begins the adventure, and the starter's API.
 */
async function newGame(starter, friends, seed, ruleset, adventure_id = 'sample:the-drowned-bell') {
  const table = await starter.call('POST', '/tables', {
    kind: 'no_referee',
    adventure_id,
  });
  if (ruleset !== undefined) await starter.call('PATCH', `/tables/${table.id}`, { settings: { ruleset } });
  for (const friend of friends) await friend.call('POST', '/join', { invite_code: table.invite_code });
  const { roster } = await starter.call('POST', `/tables/${table.id}/roster/roll`, {
    seed: PARTY_SEED,
    size: 4,
  });
  for (const [index, friend] of friends.entries()) {
    await starter.call('PUT', `/tables/${table.id}/roster/${roster[index + 1].id}/player`, {
      user_id: friend.user.id,
    });
  }
  const begin = () => starter.call('POST', `/tables/${table.id}/game`, { adventure_id, seed });
  return { tableId: table.id, begin, api: at(starter, table.id) };
}

/** Takes the party into the priory and lights the first torch that someone carries. */
async function enterThePriory(api) {
  const { game } = await api.send({ command_type: 'enter_dungeon', dungeon_id: 'priory' });
  const holder = game.view.party.find((member) => JSON.stringify(member.inventory).includes('"torch"'));
  if (holder === undefined) throw new Error('Nobody has a torch.');
  await api.send({
    command_type: 'light_source',
    character_id: holder.id,
    item_id: 'torch',
    until_lit: true,
  });
}

/** Walks north from the stair until the party meets the goblins in the guardroom. */
async function meetTheGoblins(api) {
  let game = await api.game();
  for (let step = 0; step < 4 && game.mode === 'exploring'; step += 1) {
    game = (await api.send({ command_type: 'move_party', direction: 'north' })).game;
  }
  if (game.mode !== 'encounter') throw new Error(`The party met no one in the guardroom (${game.mode}).`);
  return game;
}

/** Opens a game, and waits for the play screen. */
async function openPlay(page, tableId) {
  await page.goto(`${base}/tables/${tableId}`);
  await page.getByRole('button', { name: /^(Game|Table) menu$/ }).waitFor();
}

/** Plays a battle on a grid in which the party only ends its turns, and returns the game after the battle. */
async function standStill(person, { tableId, api }) {
  let game = await api.game();
  for (let turn = 0; turn < 200 && game.mode === 'tactical'; turn += 1) {
    if (game.view.encounter.tactical.round_open) {
      await api.send({ command_type: 'end_tactical_turn' });
    } else {
      await person.call('POST', `/tables/${tableId}/game/tactical/round`, {
        expected_revision: game.revision,
      });
    }
    game = await api.game();
  }
  return game;
}

/** The way into a game with no referee, and a game that one person plays. */
async function playAlone() {
  // A visitor has no profile. The window is tall enough for all of the page.
  const visitor = await (await browser.newContext({ viewport, deviceScaleFactor: 1 })).newPage();
  visitor.setDefaultTimeout(15_000);
  await visitor.goto(base);
  for (const title of LISTED_ADVENTURES) await visitor.getByRole('link', { name: title }).waitFor();
  const { items: covers } = await client()('GET', '/adventures');
  if (covers.length !== LISTED_ADVENTURES.length)
    throw new Error(
      `The first page lists ${covers.length} adventures, expected ${LISTED_ADVENTURES.length}.`,
    );
  await wholePage(visitor, 'first-page');
  await visitor.getByRole('link', { name: 'The Drowned Bell' }).click();
  await visitor.getByRole('button', { name: 'Play' }).waitFor();
  await snap(visitor, 'adventure');

  // The party explores the first rooms, then meets the goblins.
  const ana = await newPerson('Ana');
  const { tableId, begin, api } = await newGame(ana, [], EVEN_SEED);
  await begin();

  // The rest card in town, before the party sets out.
  const page = await newPage(ana);
  await openPlay(page, tableId);
  await page.locator('[data-rest-open]').click();
  await page.getByRole('region', { name: 'Rest', exact: true }).waitFor();
  await sleep(1500);
  await snap(page, 'rest');
  await page.keyboard.press('Escape');

  await enterThePriory(api);
  await api.send({ command_type: 'move_party', direction: 'north' });
  await expectMode(page, 'Exploring');
  await sleep(1500);
  await snap(page, 'play-alone');

  const phone = await newPage(ana, { phone: true });
  await openPlay(phone, tableId);
  // The room's panel scrolls on a phone, so it is folded to show the map.
  await phone.getByRole('button', { name: 'Collapse', exact: true }).first().click();
  await sleep(1500);
  await snap(phone, 'phone');

  await meetTheGoblins(api);
  await page.getByRole('region', { name: 'Encounter' }).getByRole('button', { name: 'Fight' }).waitFor();
  await sleep(1500);
  await snap(page, 'encounter');

  // Another party falls to the goblins, so the game ends.
  const lost = await newGame(ana, [], LOSS_SEED);
  await lost.begin();
  await enterThePriory(lost.api);
  await meetTheGoblins(lost.api);
  await lost.api.send({ command_type: 'engage_battle' });
  const game = await standStill(ana, lost);
  if (game.mode !== 'game_over') throw new Error(`The party didn't fall (${game.mode}).`);
  await openPlay(page, lost.tableId);
  await page.getByRole('button', { name: 'Start again' }).waitFor();
  await blur(page);
  await sleep(1500);
  await snap(page, 'end-of-game');
}

/**
 * A game that three friends play with no referee: the party page and the priory. A second game of theirs fights without
 * a map, for the picture of a battle that waits for a friend.
 */
async function playWithFriends() {
  const ana = await newPerson('Ana');
  const ben = await newPerson('Ben');
  const cy = await newPerson('Cy');
  const { tableId, begin, api } = await newGame(ana, [ben, cy], EVEN_SEED);
  const pages = [];
  for (const person of [ana, ben, cy]) {
    const page = await newPage(person);
    await page.goto(`${base}/tables/${tableId}`);
    await page.getByRole('heading', { level: 1, name: 'The party' }).waitFor();
    pages.push(page);
  }
  const [anaPage] = pages;
  await sleep(1200);
  await anaPage.setViewportSize({ width: viewport.width, height: 800 });
  await snap(anaPage, 'party');
  await anaPage.setViewportSize(viewport);

  await begin();
  await enterThePriory(api);
  for (const page of pages) await expectMode(page, 'Exploring');
  await ben.call('POST', `/tables/${tableId}/feed`, { text: 'I have the lantern oil. North?' });
  await at(ben, tableId).send({ command_type: 'move_party', direction: 'north' });
  await sleep(1500);
  await anaPage.getByRole('button', { name: 'Friends', exact: true }).click();
  await anaPage.getByRole('dialog', { name: 'Friends' }).waitFor();
  await snap(anaPage, 'friends');
  await anaPage.keyboard.press('Escape');
  await blur(anaPage);

  // Ben asks Ana for a search by a character that Ana plays.
  const asked = (await api.game()).seats.find((seat) => seat.user_id === ana.user.id);
  const { question } = await ben.call('POST', `/tables/${tableId}/order-questions`, {
    command: { command_type: 'search', character_id: asked.member_id, kind: 'secret_doors' },
  });
  await anaPage.getByRole('button', { name: /^Not now/ }).waitFor();
  await sleep(600);
  await snap(anaPage, 'question');
  await ben.call('POST', `/tables/${tableId}/order-questions/${question.id}/answer`, { answer: 'withdraw' });

  // Ana and Cy have declared, and the round waits for Ben. The rules can't change once a game begins, so this is
  // another game.
  const ranks = await newGame(ana, [ben, cy], EVEN_SEED, WITHOUT_A_MAP);
  const { tableId: ranksId, api: ranksApi } = ranks;
  await ranks.begin();
  await enterThePriory(ranksApi);
  await meetTheGoblins(ranksApi);
  await ranksApi.send({ command_type: 'engage_battle' });
  await openPlay(anaPage, ranksId);
  const game = await ranksApi.game();
  const goblins = firstGroup(game);
  for (const { member_id: id, user_id: player } of game.seats) {
    const person = [ana, cy].find((candidate) => candidate.user.id === player);
    if (person === undefined) continue;
    await at(person, ranksId).declare(id, { action: 'move', move: 'close', target_group_id: goblins.id });
  }
  await anaPage
    .getByText(/^Waiting for Ben/)
    .first()
    .waitFor();
  await sleep(1200);
  await blur(anaPage);
  await snap(anaPage, 'battle-friends');
}

async function playTheGame() {
  // The table and its people.
  const ruth = await newPerson('Ruth');
  const sam = await newPerson('Sam');
  const priya = await newPerson('Priya');
  const theo = await newPerson('Theo');
  const table = await ruth.call('POST', '/tables', { name: TABLE_NAME });
  const tableId = table.id;
  for (const player of [sam, priya, theo])
    await player.call('POST', '/join', { invite_code: table.invite_code });

  const create = (person, spec) => createCharacter(tableId, person, spec);
  // Every character starts with rations, and Flarg with a tinder box to light the torches, so the top bar's light
  // and food badges show real totals.
  await create(sam, {
    name: 'Flarg',
    classId: 'fighter',
    seed: 109,
    buy: ['chainmail', 'shield', 'sword', 'torch', 'tinder_box', 'rations_standard'],
    equip: ['chainmail', 'shield', 'sword'],
  });
  await create(sam, {
    name: 'Tinks',
    classId: 'thief',
    seed: 19,
    buy: ['leather', 'sword', 'thieves_tools', 'torch', 'rations_standard'],
    equip: ['leather', 'sword'],
  });
  await create(priya, {
    name: 'Clarence',
    classId: 'cleric',
    seed: 63,
    buy: ['chainmail', 'shield', 'mace', 'holy_symbol', 'rations_standard'],
    equip: ['chainmail', 'shield', 'mace'],
  });

  // Theo makes Mazpar in the wizard. The ability dice animate, so the shot waits until they land.
  const theoPage = await newPage(theo, { seedRolls: 9 });
  await theoPage.goto(`${base}/tables/${tableId}`);
  await theoPage
    .getByRole('region', { name: 'Your other characters' })
    .getByRole('button', { name: 'Create a character' })
    .click();
  const wizard = theoPage.getByRole('dialog', { name: 'Create a character' });
  const next = async () => {
    await wizard
      .getByRole('contentinfo')
      .getByRole('button', { name: /^(Continue|Skip)$/ })
      .click();
    await sleep(900);
  };
  await wizard.getByRole('button', { name: 'Roll ability scores' }).click();
  await wizard.getByRole('region', { name: 'Classes', exact: true }).waitFor();
  await sleep(4500);
  await snap(theoPage, 'wizard-roll');
  await next();
  await wizard.getByRole('button', { name: 'Magic-User', exact: true }).click();
  await next();
  await next();
  await wizard.getByRole('radio', { name: 'Lawful' }).click();
  await wizard.getByRole('checkbox', { name: 'Elvish' }).click();
  await wizard.getByRole('checkbox', { name: 'Hobgoblin' }).click();
  await wizard.getByRole('button', { name: /^Sleep/ }).click();
  await next();
  await wizard.getByRole('button', { name: 'Roll hit points' }).click();
  await wizard.getByText(/You start with \d+ hit points?\./).waitFor();
  await wizard.getByRole('button', { name: 'Roll starting gold' }).click();
  await wizard.getByText(/You start with \d+ gold pieces?/).waitFor();
  await sleep(2500);
  await snap(theoPage, 'wizard-rolls');
  await next();
  await wizard.getByRole('button', { name: /^Add Dagger/ }).click();
  await wizard.getByRole('button', { name: /^Add Torches/ }).click();
  await wizard.getByRole('button', { name: /^Add Backpack/ }).click();
  // Each click scrolls its row into view. The shot starts at the top, where the column headings are.
  await wizard.evaluate((dialog) => {
    for (const element of dialog.querySelectorAll('*')) {
      if (element.scrollTop > 0) element.scrollTop = 0;
    }
  });
  await snap(theoPage, 'wizard-outfit');
  await next();
  // The player names the character on the review step, and the wizard closes once the server stores it.
  await wizard.getByRole('textbox', { name: 'Name' }).fill('Mazpar');
  await wizard.getByRole('button', { name: 'Create character' }).click();
  await wizard.waitFor({ state: 'detached', timeout: 30_000 });

  // The lobby, seen by the referee, with every player online.
  const samPage = await newPage(sam);
  const priyaPage = await newPage(priya);
  await samPage.goto(`${base}/tables/${tableId}`);
  await priyaPage.goto(`${base}/tables/${tableId}`);
  const ruthPage = await newPage(ruth);
  await ruthPage.goto(`${base}/tables/${tableId}`);
  await ruthPage.getByRole('button', { name: 'Start game' }).waitFor();
  await sleep(1200);
  // Include the adventure cards below the settings, with both map badges.
  await ruthPage.setViewportSize({ width: viewport.width, height: 2800 });
  const adventure = ruthPage
    .locator('section')
    .filter({
      has: ruthPage.getByRole('heading', { name: 'Adventure', exact: true }),
    })
    .last();
  await adventure.getByText('Map', { exact: true }).nth(1).waitFor();
  const panel = await adventure.boundingBox();
  if (panel === null) throw new Error('The lobby has no Adventure panel.');
  await ruthPage.setViewportSize({
    width: viewport.width,
    height: Math.ceil(panel.y + panel.height) + 12,
  });
  await sleep(500);
  await snap(ruthPage, 'lobby');
  await ruth.call('PATCH', `/tables/${tableId}`, { settings: { ruleset: WITHOUT_A_MAP } });
  await ruthPage.setViewportSize(viewport);

  // Ruth starts the game from the lobby, with everyone online.
  await ruth.call('POST', `/tables/${tableId}/game`, {
    adventure_id: 'sample:the-drowned-bell',
    seed: SESSION_SEED,
  });
  await samPage.getByRole('button', { name: "Buy at Ostler's store" }).waitFor();
  await sleep(1500);

  // From here on, every game command that no screenshot shows goes through the API in a fixed order, so the
  // session's dice repeat from run to run.
  const apis = {
    ruth: at(ruth, tableId),
    sam: at(sam, tableId),
    priya: at(priya, tableId),
    theo: at(theo, tableId),
  };
  apis.byUser = new Map([
    [sam.user.id, apis.sam],
    [priya.user.id, apis.priya],
    [theo.user.id, apis.theo],
  ]);
  const start = await apis.ruth.game();
  const ids = Object.fromEntries(
    ['Flarg', 'Tinks', 'Clarence', 'Mazpar'].map((name) => [name, memberId(start, name)]),
  );

  // Mazpar, made in the wizard, buys his rations in town.
  await apis.theo.send({
    command_type: 'purchase_equipment',
    character_id: ids.Mazpar,
    item_ids: ['rations_standard'],
  });

  // The town square, with its Town services and the bar with Set out, before anyone opens a page.
  await sleep(800);
  await samPage.setViewportSize({ width: viewport.width, height: 1280 });
  await snap(samPage, 'town-square');
  await samPage.setViewportSize(viewport);

  // Town: Sam shops for Tinks.
  await samPage.getByRole('button', { name: "Buy at Ostler's store" }).click();
  await samPage
    .getByRole('button', { name: /^Tinks\b.*gp/ })
    .first()
    .click();
  await samPage.getByRole('button', { name: /^Add Tinder box/ }).click();
  await samPage.getByRole('button', { name: /^Add Rations \(standard/ }).click();
  await samPage.getByRole('button', { name: /^Add Rope/ }).click();
  await samPage.getByRole('button', { name: /^Add Oil/ }).click();
  await samPage.getByRole('button', { name: /^Add Battle axe/ }).scrollIntoViewIfNeeded();
  await sleep(500);
  await snap(samPage, 'town');
  await samPage.getByRole('button', { name: /^Buy for Tinks/ }).click();
  await sleep(1500);

  // The party rests a night in town. Theo opens the prepare dialog on Mazpar's Spells tab, and the API sends
  // the same choice, so Mazpar memorizes sleep.
  await apis.sam.send({ command_type: 'rest', kind: 'night' });
  await dismissToasts(theoPage);
  await theoPage
    .getByRole('list', { name: 'Marching order' })
    .getByRole('button', { name: 'Mazpar', exact: true })
    .click();
  const theoSheet = theoPage.getByRole('dialog').last();
  await theoSheet.getByRole('tab', { name: 'Spells' }).click();
  await theoSheet.getByRole('button', { name: 'Prepare spells' }).first().click();
  const prepare = theoPage.getByRole('dialog', { name: "Prepare Mazpar's spells" });
  await prepare.getByRole('heading', { name: '1st-level spells' }).waitFor();
  await sleep(900);
  await snap(theoPage, 'spells-prepare');
  await prepare.getByRole('button', { name: 'Cancel' }).click();
  await theoPage.keyboard.press('Escape');
  await sleep(500);
  await apis.theo.send({
    command_type: 'prepare_spells',
    character_id: ids.Mazpar,
    selections: [{ spell_id: 'sleep' }],
  });

  // Set out, light a torch, and walk north into the guardroom, where two goblins wait.
  await apis.sam.send({ command_type: 'enter_dungeon', dungeon_id: 'priory' });
  // A torch can fail to catch, so Tinks strikes until one burns.
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const result = await apis.sam.send(
      { command_type: 'light_source', character_id: ids.Tinks, item_id: 'torch' },
      { refusable: true },
    );
    if (result.game.view.effects.some((effect) => effect.kind === 'light')) break;
  }
  let game = await apis.sam.game();
  for (let step = 0; step < 4 && game.mode === 'exploring'; step += 1) {
    game = (await apis.sam.send({ command_type: 'move_party', direction: 'north' })).game;
  }
  if (game.mode !== 'encounter') throw new Error(`The party met no one in the guardroom (${game.mode}).`);
  await apis.sam.send({ command_type: 'engage_battle' });

  // The battle board, as Sam sees it: Flarg and Tinks close in, so the track marks where they will stand, and
  // Clarence's attack can't reach the goblins 30 feet away, so his row says it won't work and the round waits.
  const theoPlay = theoPage;
  await theoPlay.goto(`${base}/tables/${tableId}`);
  for (const page of [samPage, priyaPage, theoPlay]) {
    await page
      .getByRole('button', { name: /^Actions\b/ })
      .first()
      .waitFor();
  }
  game = await apis.ruth.game();
  const goblins = firstGroup(game);
  if (goblins === undefined) throw new Error('The battle has no monsters.');
  await apis.sam.declare(ids.Flarg, { action: 'move', move: 'close', target_group_id: goblins.id });
  await apis.sam.declare(ids.Tinks, { action: 'move', move: 'close', target_group_id: goblins.id });
  await apis.priya.declare(ids.Clarence, { action: 'attack', target_group_id: goblins.id });
  await samPage
    .getByText(/too far to attack in melee/)
    .first()
    .waitFor();
  await sleep(1200);
  await snap(samPage, 'battle');

  // Clarence closes in instead, Mazpar holds, and the round resolves. Then the party fights it out.
  await apis.priya.declare(ids.Clarence, { action: 'move', move: 'close', target_group_id: goblins.id });
  await apis.theo.declare(ids.Mazpar, { action: 'hold' });
  await waitForGame(apis.ruth, (next) => next.revision > game.revision, 'the first round to resolve');
  await sleep(4000);
  await fightOut(apis, { pause: 1500 });
  await skipPlayback(samPage);
  await expectMode(samPage, 'Exploring');
  await closeAftermath(samPage);

  // Sam picks up what the goblins dropped, from the room's list.
  const scene = samPage.locator('[data-room]');
  const pickUp = scene.getByRole('button', { name: 'Pick up dropped goods' });
  if ((await pickUp.count()) > 0) {
    await pickUp.click();
    await sleep(1500);
  }

  // The table talks.
  const say = async (person, text) => {
    await person.call('POST', `/tables/${tableId}/feed`, { text });
    await sleep(250);
  };
  await say(sam, 'Torch is lit. Flarg goes first, shield up.');
  await say(priya, 'Clarence stays behind Tinks. I have the holy symbol ready if anything cold shows up.');
  await say(theo, 'Mazpar has sleep memorized and a dagger for anything that gets close.');
  await say(ruth, 'The corridor is wet underfoot. Somewhere below you, a bell tolls once.');
  await say(sam, '/roll 1d20 Tinks listens at the door');
  await sleep(600);
  await sleep(1200);
  await samPage
    .getByRole('button', { name: 'Newest' })
    .click({ timeout: 2000 })
    .catch(() => {});
  await sleep(800);
  await snap(samPage, 'feed');
  await samPage.getByRole('tab', { name: 'Party' }).click();

  // The warden's cell. Ruth places the party in the dorter, north of the cell's stuck door, as the referee's
  // Place the party tool does. Flarg forces the door, and the party steps south into Gashnak and two goblins.
  await apis.ruth.send({
    command_type: 'place_party',
    location: {
      kind: 'dungeon',
      dungeon_id: 'priory',
      level_number: 1,
      position: [26, 15],
      facing: 'south',
    },
  });
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const result = await apis.sam.send(
      { command_type: 'force_door', direction: 'south', character_id: ids.Flarg },
      { refusable: true },
    );
    const level = result.game.view.explored.find((candidate) => candidate.level_number === 1);
    if (level?.edges['26,16:north']?.door_open === true) break;
  }
  game = (await apis.sam.send({ command_type: 'move_party', direction: 'south' })).game;
  if (game.mode !== 'encounter') throw new Error(`The party met no one in the warden's cell (${game.mode}).`);
  await apis.sam.send({ command_type: 'engage_battle' });
  await samPage
    .getByRole('button', { name: /^Actions\b/ })
    .first()
    .waitFor();
  // Mazpar opens with sleep on the largest group.
  await fightOut(apis, {
    pause: 1500,
    opening: (battle) => {
      const groups = battle.view.encounter.groups.filter((group) => !group.fled && group.count > 0);
      const largest = groups.reduce((most, group) => (group.count > most.count ? group : most), groups[0]);
      return {
        [ids.Mazpar]: {
          action: 'cast',
          spell_id: 'sleep',
          spell_mode: 'hd_budget',
          target_group_id: largest.id,
        },
      };
    },
  });
  await skipPlayback(samPage);
  await expectMode(samPage, 'Exploring');
  game = await apis.sam.game();
  const fallen = game.view.party.filter((member) => member.current_hp <= 0).map((member) => member.name);
  if (fallen.length > 0) throw new Error(`${fallen.join(' and ')} fell in the warden's cell.`);

  await closeAftermath(samPage);

  // The map while exploring, with the chest in the list of the room.
  await scene.getByText(/A heavy hasp holds the lid shut/).waitFor();
  await expectMode(samPage, 'Exploring');
  await sleep(600);
  await snap(samPage, 'explore');

  // The character sheet.
  await samPage
    .getByRole('list', { name: 'Marching order' })
    .getByRole('button', { name: 'Tinks', exact: true })
    .click();
  await samPage.getByRole('dialog').last().waitFor();
  await sleep(900);
  await snap(samPage, 'sheet');
  await samPage.keyboard.press('Escape');
  await sleep(500);

  // The rules compendium.
  await samPage.locator('h1').first().click();
  await samPage.keyboard.press('b');
  const search = samPage.getByRole('combobox', { name: 'Search the rules' });
  await search.fill('sleep');
  await sleep(600);
  await search.press('Enter');
  await sleep(1000);
  await snap(samPage, 'compendium');
  await samPage.keyboard.press('Escape');
  await samPage.keyboard.press('Escape');

  // The referee panel.
  await ruthPage.reload();
  await expectMode(ruthPage, 'Exploring');
  await ruthPage.getByRole('tab', { name: 'Referee', exact: true }).click();
  await ruthPage.getByRole('tab', { name: 'Quick actions' }).click();
  // The reload shows the aftermath card of the warden's cell battle over the map, so close it first.
  await closeAftermath(ruthPage);
  await sleep(1200);
  await snap(ruthPage, 'referee');
}

/**
 * What the board says about the square under the cursor, such as "Goblin 1, 5 squares north of Flarg." The text sits
 * in a live region for a screen reader.
 */
function cursorSays(page) {
  return page.getByText(/^(Floor|Wall|Door|Goblin \d+|Flarg|Tinks|Clarence|Mazpar)[,']/);
}

/** Moves the board's cursor with an arrow key until its square matches `text`. */
async function cursorUntil(page, key, text) {
  await page.getByRole('application', { name: /^Battle board/ }).focus();
  for (let step = 0; step < 16; step += 1) {
    const before = await cursorSays(page).allInnerTexts();
    if (before.some((line) => text.test(line))) return;
    await page.keyboard.press(key);
    for (let wait = 0; wait < 40; wait += 1) {
      const after = await cursorSays(page).allInnerTexts();
      if (after.join('|') !== before.join('|')) break;
      await sleep(50);
    }
  }
  const last = await cursorSays(page).allInnerTexts();
  throw new Error(`The cursor never reached a square that says ${text}. It says ${JSON.stringify(last)}.`);
}

/**
 * Plays a second table that fights on a grid. Two goblins wait 30 feet up the priory's corridor, and a third waits
 * farther off, in the dark, where the party can't see it. The script stops in round 1 of the battle, and each
 * screenshot shows that moment from one person's seat.
 */
async function playTheGrid() {
  const ruth = await newPerson('Ruth');
  const sam = await newPerson('Sam');
  const priya = await newPerson('Priya');
  const theo = await newPerson('Theo');
  const table = await ruth.call('POST', '/tables', { name: 'Friday at the Drowned Bell' });
  const tableId = table.id;
  for (const player of [sam, priya, theo])
    await player.call('POST', '/join', { invite_code: table.invite_code });
  const create = (person, spec) => createCharacter(tableId, person, spec);
  await create(sam, {
    name: 'Flarg',
    classId: 'fighter',
    seed: 109,
    buy: ['chainmail', 'shield', 'sword', 'torch', 'tinder_box', 'rations_standard'],
    equip: ['chainmail', 'shield', 'sword'],
  });
  await create(sam, {
    name: 'Tinks',
    classId: 'thief',
    seed: 19,
    buy: ['leather', 'sword', 'thieves_tools', 'torch', 'rations_standard'],
    equip: ['leather', 'sword'],
  });
  await create(priya, {
    name: 'Clarence',
    classId: 'cleric',
    seed: 63,
    buy: ['chainmail', 'shield', 'mace', 'holy_symbol', 'rations_standard'],
    equip: ['chainmail', 'shield', 'mace'],
  });
  await create(theo, {
    name: 'Mazpar',
    classId: 'magic_user',
    seed: 19,
    buy: ['dagger', 'torch', 'rations_standard'],
    equip: ['dagger'],
    spells: ['sleep'],
  });

  await ruth.call('POST', `/tables/${tableId}/game`, {
    adventure_id: 'sample:the-drowned-bell',
    seed: GRID_SEED,
  });
  const apis = {
    ruth: at(ruth, tableId),
    sam: at(sam, tableId),
    priya: at(priya, tableId),
    theo: at(theo, tableId),
  };
  const start = await apis.ruth.game();
  const ids = Object.fromEntries(
    ['Flarg', 'Tinks', 'Clarence', 'Mazpar'].map((name) => [name, memberId(start, name)]),
  );

  // The party rests a night in town, and Mazpar memorizes sleep, so his row at the declare step has a choice.
  await apis.sam.send({ command_type: 'rest', kind: 'night' });
  await apis.theo.send({
    command_type: 'prepare_spells',
    character_id: ids.Mazpar,
    selections: [{ spell_id: 'sleep' }],
  });

  // The party sets out, lights a torch, and meets two goblins up the corridor. A wand of fire balls is in
  // Mazpar's pack, so the area aim has something to aim.
  await apis.sam.send({ command_type: 'enter_dungeon', dungeon_id: 'priory' });
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const result = await apis.sam.send(
      { command_type: 'light_source', character_id: ids.Flarg, item_id: 'torch' },
      { refusable: true },
    );
    if (result.game.view.effects.some((effect) => effect.kind === 'light')) break;
  }
  await apis.ruth.send({
    command_type: 'grant_item',
    character_id: ids.Mazpar,
    item_id: 'wand_of_fire_balls',
  });
  // The party knows what the wand does, so using it starts an aim.
  const wand = (await apis.ruth.game()).view.party
    .find((member) => member.name === 'Mazpar')
    .inventory.items.find((item) => item.instance_type === 'magic_item');
  await apis.ruth.send({
    command_type: 'identify_item',
    character_id: ids.Mazpar,
    item_id: wand.instance_id,
  });
  await apis.ruth.send({
    command_type: 'place_party',
    location: { kind: 'dungeon', dungeon_id: 'priory', level_number: 1, position: [8, 12], facing: 'north' },
  });
  let game = (
    await apis.ruth.send({
      command_type: 'spawn_monsters',
      template_id: 'goblin',
      count_fixed: 2,
      distance_feet: 30,
    })
  ).game;
  if (game.mode !== 'encounter') throw new Error(`The party met no one up the corridor (${game.mode}).`);
  await apis.sam.send({ command_type: 'engage_battle' });
  game = await apis.ruth.game();
  if (game.mode !== 'tactical') throw new Error(`The battle opened in ${game.mode}, not on a grid.`);

  const samPage = await newPage(sam);
  const theoPage = await newPage(theo);
  const ruthPage = await newPage(ruth);
  for (const page of [samPage, theoPage, ruthPage]) await page.goto(`${base}/tables/${tableId}`);
  for (const page of [samPage, theoPage, ruthPage]) {
    await page.getByRole('heading', { name: /^Declare round 1/ }).waitFor();
  }

  // The declare step. Flarg guards against a gaze, Tinks hasn't chosen, and Mazpar's player hasn't decided.
  await apis.sam.declareTactical(ids.Flarg, { gaze_defense: 'avert_eyes' });
  await samPage.getByRole('button', { name: 'Guard against a gaze' }).first().click();
  await samPage.getByRole('combobox', { name: 'Guard against a gaze, Flarg' }).waitFor();
  await snap(samPage, 'grid-declare');

  // Another goblin comes down the corridor from the dark, farther than the torch shines. It joins the field when
  // the round starts.
  await apis.ruth.send({
    command_type: 'spawn_monsters',
    template_id: 'goblin',
    count_fixed: 1,
    distance_feet: 60,
  });

  // Mazpar declares nothing, and Sam starts the round.
  await apis.theo.declareTactical(ids.Mazpar, {});
  await samPage.getByRole('button', { name: 'Start round 1' }).click();
  await samPage.getByRole('heading', { name: 'Round 1', exact: true }).waitFor();
  await samPage.getByRole('list', { name: 'Turn order, round 1' }).waitFor();

  // Mazpar acts first and aims the wand. The cursor goes up the corridor until the fire ball catches every goblin,
  // then one square east, onto bare floor, so that no name shows over a goblin.
  await theoPage.getByRole('button', { name: /^Use / }).click();
  await theoPage.getByRole('heading', { name: /^Aim / }).waitFor();
  const catchesAll = /Catches Goblin 1, Goblin 2, and Goblin 3\./;
  await cursorUntil(theoPage, 'ArrowUp', catchesAll);
  await theoPage.keyboard.press('ArrowRight');
  await cursorSays(theoPage)
    .filter({ hasText: /^Floor/ })
    .first()
    .waitFor({ state: 'attached' });
  await theoPage.getByText(catchesAll).first().waitFor();
  await sleep(800);
  await snap(theoPage, 'grid-area');
  await theoPage.getByRole('button', { name: /^Cancel/ }).click();

  // Mazpar and Clarence end their turns, and Flarg's begins.
  await apis.theo.send({ command_type: 'end_tactical_turn', character_id: ids.Mazpar });
  await apis.priya.send({ command_type: 'end_tactical_turn', character_id: ids.Clarence });
  await samPage.getByRole('button', { name: "End Flarg's turn" }).waitFor();
  // Following the fight zooms in at the first turn, which cuts off the end of the corridor.
  await samPage.getByRole('button', { name: 'Show the whole battlefield' }).click();
  await sleep(1500);
  await snap(samPage, 'grid-battle');

  // The referee's lens shows a hit point bar over every goblin.
  await ruthPage.getByRole('button', { name: "End Flarg's turn" }).waitFor();
  await sleep(1200);
  await snap(ruthPage, 'grid-lens');

  // On a phone, the board fills the screen, and the sheet sits at its short height with the acting character.
  const phonePage = await newPage(sam, { phone: true });
  await phonePage.goto(`${base}/tables/${tableId}`);
  await phonePage.getByRole('region', { name: 'Battle' }).waitFor();
  // Following the fight zooms in too far for a phone to hold every goblin.
  await phonePage.getByRole('button', { name: 'Show the whole battlefield' }).click();
  await sleep(1200);
  await snap(phonePage, 'grid-phone');
}

/**
 * Plays a third table with retainers and a companion. Flarg and Clarence each hire one of Hollin Ferry's people, the
 * party brings the chapel's candlesticks home, and the Retainers page shows what it owes. Then the party pays, takes
 * Osric Penn along, and meets the goblins in the guardroom.
 */
async function playTheCompany() {
  const ruth = await newPerson('Ruth');
  const sam = await newPerson('Sam');
  const priya = await newPerson('Priya');
  const theo = await newPerson('Theo');
  const table = await ruth.call('POST', '/tables', { name: 'Saturday at the Drowned Bell' });
  const tableId = table.id;
  await ruth.call('PATCH', `/tables/${tableId}`, { settings: { ruleset: WITHOUT_A_MAP } });
  for (const player of [sam, priya, theo])
    await player.call('POST', '/join', { invite_code: table.invite_code });

  const create = (person, spec) => createCharacter(tableId, person, spec);
  await create(sam, {
    name: 'Flarg',
    classId: 'fighter',
    seed: 109,
    buy: ['chainmail', 'shield', 'sword', 'torch', 'tinder_box', 'rations_standard'],
    equip: ['chainmail', 'shield', 'sword'],
  });
  await create(priya, {
    name: 'Clarence',
    classId: 'cleric',
    seed: 63,
    buy: ['chainmail', 'shield', 'mace', 'holy_symbol', 'rations_standard'],
    equip: ['chainmail', 'shield', 'mace'],
  });
  await create(theo, {
    name: 'Mazpar',
    classId: 'magic_user',
    seed: 19,
    buy: ['dagger', 'torch', 'rations_standard'],
    equip: ['dagger'],
    spells: ['sleep'],
  });

  await ruth.call('POST', `/tables/${tableId}/game`, {
    adventure_id: 'sample:the-drowned-bell',
    seed: COMPANY_SEED,
  });
  const apis = {
    ruth: at(ruth, tableId),
    sam: at(sam, tableId),
    priya: at(priya, tableId),
    theo: at(theo, tableId),
  };
  const start = await apis.ruth.game();
  const ids = Object.fromEntries(
    ['Flarg', 'Clarence', 'Mazpar'].map((name) => [name, memberId(start, name)]),
  );

  // The first search turns up the town's two people, and each takes a full share of treasure.
  const found = (await apis.ruth.send({ command_type: 'seek_retainers' })).game.view.town_applicants;
  const hire = async (employer, name) => {
    const person = found.find((candidate) => candidate.name === name);
    if (person === undefined) throw new Error(`${name} isn't for hire.`);
    const { game } = await apis.ruth.send({
      command_type: 'offer_retainer',
      character_id: ids[employer],
      applicant_id: person.id,
      // More than they ask for, so they're glad to take it.
      wage_cp_per_day: person.wage_cp_per_day,
      treasure_share_pct: 100,
    });
    const member = game.view.party.find((candidate) => candidate.name === name);
    if (member === undefined) throw new Error(`${name} didn't take ${employer}'s offer.`);
    return member.id;
  };
  const bram = await hire('Flarg', 'Bram Stott');
  await hire('Clarence', 'Nell Tarrow');

  // A short delve: the chapel's altar holds two silver candlesticks. Back in town, the party looks again, so people
  // are for hire while the retainers wait to be paid.
  const place = (position, facing) =>
    apis.ruth.send({
      command_type: 'place_party',
      location: { kind: 'dungeon', dungeon_id: 'priory', level_number: 1, position, facing },
    });
  await apis.sam.send({ command_type: 'enter_dungeon', dungeon_id: 'priory' });
  const chapel = (await place([17, 12], 'east')).game;
  const altar = chapel.view.explored
    .flatMap((level) => level.features)
    .find((feature) => feature.kind === 'treasure_cache' && feature.area_id === 'chapel');
  if (altar === undefined) throw new Error("The priory's chapel has no treasure.");
  await apis.sam.send({ command_type: 'take_treasure', feature_id: altar.id });
  await place([14, 23], 'north');
  await apis.sam.send({ command_type: 'travel_to_town' });
  await apis.ruth.send({ command_type: 'seek_retainers' });

  const samPage = await newPage(sam);
  const priyaPage = await newPage(priya);
  const theoPage = await newPage(theo);
  const ruthPage = await newPage(ruth);
  for (const page of [priyaPage, theoPage, ruthPage, samPage]) await page.goto(`${base}/tables/${tableId}`);
  await samPage.getByRole('button', { name: "Buy at Ostler's store" }).waitFor();
  await samPage.keyboard.press('h');
  await samPage.getByRole('heading', { name: 'Settle up' }).waitFor();
  await samPage.getByRole('button', { name: 'Make an offer' }).first().waitFor();
  // The page is taller than the other screens, with the settlement above the people for hire.
  await samPage.setViewportSize({ width: viewport.width, height: 1100 });
  await sleep(1500);
  await snap(samPage, 'retainers');
  await samPage.setViewportSize(viewport);

  // The party pays, and the referee frees Osric Penn to go back to the priory with it.
  await apis.sam.send({ command_type: 'settle_retainers', bonuses: [] });
  await apis.sam.send({ command_type: 'enter_dungeon', dungeon_id: 'priory' });
  await apis.ruth.send({ command_type: 'join_party', character_ref: 'osric-penn' });
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const result = await apis.sam.send(
      { command_type: 'light_source', character_id: ids.Flarg, item_id: 'torch' },
      { refusable: true },
    );
    if (result.game.view.effects.some((effect) => effect.kind === 'light')) break;
  }
  let game = await apis.sam.game();
  for (let step = 0; step < 4 && game.mode === 'exploring'; step += 1) {
    game = (await apis.sam.send({ command_type: 'move_party', direction: 'north' })).game;
  }
  if (game.mode !== 'encounter') throw new Error(`The party met no one in the guardroom (${game.mode}).`);
  await apis.sam.send({ command_type: 'engage_battle' });
  await samPage
    .getByRole('button', { name: /^Actions\b/ })
    .first()
    .waitFor();

  // Round 1, as Sam sees it: Flarg and his retainer close in, and the rest of the table hasn't declared.
  const goblins = firstGroup(await apis.ruth.game());
  if (goblins === undefined) throw new Error('The battle has no monsters.');
  for (const id of [ids.Flarg, bram]) {
    await apis.sam.declare(id, { action: 'move', move: 'close', target_group_id: goblins.id });
  }
  await samPage.getByText('Waiting for the referee').first().waitFor();
  await samPage.getByText('2 of 6 declared').waitFor();
  // A little taller than the other screens, so the board shows all six rows without scrolling.
  await samPage.setViewportSize({ width: viewport.width, height: 960 });
  await sleep(1200);
  await snap(samPage, 'battle-retainers');
}

/** The third march on the Kingsway starts the ambush at the Gibbet. */
async function gibbet(api) {
  for (const direction of ['southeast', 'northeast', 'southeast']) {
    await api.send({ command_type: 'travel', direction });
  }
  const game = await api.game();
  if (game.mode !== 'battle' || game.view.travel.at !== '0403') throw new Error('No ambush at the Gibbet.');
  return game.view.encounter;
}

/** Ana fights on the road, then plays again to escape the ambush and reach the bridge. */
async function playKingsway() {
  const ana = await newPerson('Ana');
  const page = await newPage(ana);
  await page.goto(base);
  await page.getByRole('link', { name: 'The Toll at Crookback Bridge' }).click();
  await page.getByRole('button', { name: 'Play', exact: true }).waitFor();
  await snap(page, 'kingsway');

  const { tableId, api, begin } = await newGame(ana, [], GIBBET_SEED, undefined, TOLL);
  await begin();
  await openPlay(page, tableId);
  await page.getByRole('button', { name: 'Hear the miller out', exact: true }).waitFor();
  await snap(page, 'town-map');
  await api.send({ command_type: 'set_out' });
  await page
    .locator('[data-hex-block]')
    .getByText(/Wethercote/)
    .first()
    .waitFor();
  await page.keyboard.press('3');
  await page
    .locator('[data-march-line]')
    .getByText(/along the Kingsway/)
    .waitFor();
  await snap(page, 'march');

  await page.keyboard.press('b');
  const book = page.getByRole('dialog', { name: 'Rules reference' });
  await book.getByRole('tab', { name: 'Rules', exact: true }).click();
  const wilderness = book.getByRole('region', { name: 'Wilderness' });
  await wilderness.getByText('Forest', { exact: true }).waitFor();
  await wilderness.evaluate((section) => section.scrollIntoView({ block: 'center' }));
  await snap(page, 'wilderness-rules');
  await page.keyboard.press('Escape');

  const encounter = await gibbet(api);
  const [leader, second, ...others] = encounter.declarers;
  const target_group_id = encounter.groups[0].id;
  await api.declare(leader, { action: 'move', move: 'close', target_group_id });
  await api.declare(second, { action: 'attack', target_group_id });
  await page.getByText('Too far', { exact: true }).first().waitFor();
  await page
    .getByText(/^Advance to /)
    .first()
    .waitFor();
  await snap(page, 'range-hex');

  // Reopen the game after the round to show the whole field without the playback.
  await page.goto('about:blank');
  for (const member of [second, ...others]) await api.declare(member, { action: 'hold' });
  const field = await api.game();
  if (field.mode !== 'tactical' || !field.view.encounter.groups[1].approaching)
    throw new Error('The wolves are no longer approaching.');
  await openPlay(page, tableId);
  await page.getByRole('application', { name: /^Battlefield/ }).waitFor();
  await page
    .getByText(/Approaching/)
    .first()
    .waitFor();
  const whole = page.getByRole('button', { name: 'Show the whole battlefield' });
  await whole.waitFor();
  await sleep(800);
  if ((await whole.getAttribute('aria-pressed')) !== 'true') await whole.click();
  await snap(page, 'battlefield');

  const trip = await newGame(ana, [], GIBBET_SEED, WITHOUT_A_MAP, TOLL);
  await trip.begin();
  await trip.api.send({ command_type: 'set_out' });
  const ambush = await gibbet(trip.api);
  for (const member of ambush.declarers) await trip.api.declare(member, { action: 'move', move: 'retreat' });
  const { game } = await trip.api.send({ command_type: 'travel', direction: 'northeast', forced: true });
  if (game.view.travel.at !== '0503' || !game.view.travel.day.rest_owed)
    throw new Error('The forced march missed the bridge.');
  await openPlay(page, trip.tableId);
  await page.getByText('Rest owed', { exact: true }).first().waitFor();
  await page.locator('[data-rest-open]').click();
  await page.getByRole('radio', { name: /^Full day/ }).click();
  await snap(page, 'camp');
  const phone = await newPage(ana, { phone: true });
  await openPlay(phone, trip.tableId);
  await phone.locator('[data-hex-place] h2 button').click();
  await phone.getByRole('button', { name: 'Enter Crookback Bridge' }).waitFor();
  await snap(phone, 'hex-phone');
}

/** Sam plays Wren while Ruth referees on the Kingsway. */
async function onTheRoad(seed) {
  const ruth = await newPerson('Ruth');
  const sam = await newPerson('Sam');
  const table = await ruth.call('POST', '/tables', { name: 'On the Kingsway' });
  await sam.call('POST', '/join', { invite_code: table.invite_code });
  await createCharacter(table.id, sam, {
    name: 'Wren',
    classId: 'fighter',
    seed: 11,
    buy: ['leather', 'sword', 'rations_standard'],
    equip: ['leather', 'sword'],
  });
  await ruth.call('POST', `/tables/${table.id}/game`, { adventure_id: TOLL, seed });
  const api = at(ruth, table.id);
  await api.send({ command_type: 'set_out' });
  return { api, ruth, sam, tableId: table.id };
}

async function refereeKingsway() {
  const { api, ruth, tableId } = await onTheRoad(13);
  const page = await newPage(ruth);
  await page.route('**/generate/wandering-encounter', (route) =>
    route.continue({
      postData: JSON.stringify({ ...route.request().postDataJSON(), seed: 1 }),
    }),
  );
  await openPlay(page, tableId);
  await page.getByRole('tab', { name: 'Referee', exact: true }).click();
  await page.getByRole('tab', { name: 'Generators' }).click();
  await page.getByRole('button', { name: 'Open march planner' }).click();
  const planner = page.getByRole('dialog', { name: 'March planner' });
  await planner.getByRole('combobox', { name: 'Terrain' }).click();
  await page.getByRole('option', { name: 'Forest', exact: true }).click();
  await planner.getByRole('spinbutton', { name: "Slowest member's rate" }).fill('60');
  await planner.getByRole('spinbutton', { name: 'Marching for' }).fill('4');
  await planner.getByRole('button', { name: 'Calculate' }).click();
  await planner.getByText(/6 hours to leave the hex/).waitFor();
  await snap(page, 'march-planner');
  await planner.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Open wandering monsters' }).click();
  const wandering = page.getByRole('dialog', { name: 'Wandering monsters' });
  await wandering.getByRole('button', { name: 'Roll', exact: true }).click();
  await wandering.getByText(/Brigands/).waitFor();
  await wandering.getByRole('button', { name: 'Add monsters' }).waitFor();
  await snap(page, 'wandering');
  await wandering.getByRole('button', { name: 'Close' }).click();

  await gibbet(api);
  await page.getByRole('tab', { name: 'Referee', exact: true }).click();
  await page.getByRole('tab', { name: 'Quick actions' }).click();
  const ground = page.getByRole('region', { name: 'Battlefield', exact: true });
  await ground.getByRole('button', { name: 'Set the battlefield' }).click();
  await ground.getByRole('spinbutton', { name: 'Width' }).fill('20');
  await ground.getByRole('spinbutton', { name: 'Height' }).fill('12');
  const coords = ground.getByRole('spinbutton', { name: /^(Column|Row)/ });
  for (const [i, value] of ['3', '6', '16', '6'].entries()) await coords.nth(i + 2).fill(value);
  // The party and monster squares follow the walls and exits in the same form.
  const height = await ground.evaluate((section) => section.offsetHeight);
  await page.setViewportSize({ width: viewport.width, height: height + 310 });
  await ground.evaluate((section) => section.scrollIntoView({ block: 'start' }));
  await blur(page);
  await snap(page, 'set-battlefield');
}

/** Sam sees the pursuit on his phone after Wren runs from a dire wolf. */
async function fleeOnTheRoad() {
  const { sam, tableId, api } = await onTheRoad(7);
  for (const direction of ['southeast', 'south']) await api.send({ command_type: 'travel', direction });
  await api.send({
    command_type: 'spawn_monsters',
    template_id: 'dire_wolf',
    count_fixed: 1,
    distance_feet: 240,
    stance: 'hostile',
  });
  await api.send({ command_type: 'evade', drop: 'none' });
  const phone = await newPage(sam, { phone: true });
  await openPlay(phone, tableId);
  await phone.getByText('Pursuing', { exact: true }).first().waitFor();
  await snap(phone, 'flight');
}

/** Wren steps towards the west edge, then chooses a square with an exit on the next turn. */
async function leaveTheField() {
  const { sam, tableId, api } = await onTheRoad(5);
  await api.send({
    command_type: 'spawn_monsters',
    template_id: 'bandit',
    count_fixed: 1,
    distance_feet: 60,
    stance: 'uncertain',
  });
  await api.send({ command_type: 'engage_battle' });
  const startRound = async () => {
    const game = await api.game();
    if (!game.view.encounter.tactical.round_open)
      await sam.call('POST', `/tables/${tableId}/game/tactical/round`, { expected_revision: game.revision });
  };
  await startRound();
  const character_id = memberId(await api.game(), 'Wren');
  await api.send({
    command_type: 'move_combatant',
    character_id,
    path: [
      [6, 12],
      [5, 12],
      [4, 12],
      [3, 12],
      [2, 12],
      [1, 12],
      [0, 12],
    ],
  });
  if ((await api.game()).view.encounter.tactical.round_open)
    await api.send({ command_type: 'end_tactical_turn', character_id });
  await startRound();
  const phone = await newPage(sam, { phone: true });
  await openPlay(phone, tableId);
  const board = phone.getByRole('application', { name: /^Battlefield/ });
  await board.waitFor();
  await sleep(900);
  await board.focus();
  // Pick an exit far enough up the edge that the menu leaves Wren in view.
  for (let step = 0; step < 4; step += 1) await phone.keyboard.press('ArrowUp');
  await phone.keyboard.press('Shift+F10');
  const menu = phone.getByRole('menu', { name: 'This square' });
  await menu.getByRole('menuitem', { name: /Move here/ }).waitFor();
  await menu.getByRole('menuitem', { name: /Leave by the west exit/ }).waitFor();
  await snap(phone, 'field-exit');
}

const bell = 'The Drowned Bell';
const barrow = 'The Barrow of the Forgotten King';
const ram = 'The Second Ram';
const button = (page, name) => page.getByRole('button', { name, exact: true });
const phoneSize = { width: 390, height: 844 };

async function menu(page, name, referee = false) {
  await button(page, referee ? 'Table menu' : 'Game menu').click();
  await page.getByRole('menuitem', { name, exact: true }).click();
}

/** Fit the whole list at its original width. */
async function wholePage(page, name) {
  await page.evaluate(() => document.fonts.ready);
  await sleep(500);
  const size = page.viewportSize();
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  await page.setViewportSize({ ...size, height });
  await page.evaluate(() => scrollTo(0, 0));
  await blur(page);
  await snap(page, name);
  await page.setViewportSize(size);
}

async function leaveVisit(page) {
  await menu(page, 'Adventures');
  await button(page, 'Leave adventure').click();
  await button(page.getByRole('dialog'), 'Go on').click();
  await page.getByRole('heading', { name: 'Between adventures' }).waitFor();
}

/** Six fighters bring the tongue of Mercy back by the bone hall stair, as in campaign-bell-barrow.spec.ts. */
async function winBell(ana) {
  const adventure_id = 'sample:the-drowned-bell';
  const { id } = await ana.call('POST', '/tables', { kind: 'no_referee', adventure_id });
  await ana.call('PATCH', `/tables/${id}`, { settings: { ruleset: WITHOUT_A_MAP } });
  for (const name of ['Wren', 'Pim', 'Bess', 'Jack', 'Hal', 'Walt']) {
    await createCharacter(id, ana, {
      name,
      classId: 'fighter',
      seed: 109,
      buy: ['chainmail', 'shield', 'sword', 'torch', 'tinder_box'],
      equip: ['chainmail', 'shield', 'sword'],
    });
  }
  await ana.call('POST', `/tables/${id}/game`, { adventure_id, seed: 2 });
  await ana.call('POST', `/tables/${id}/saves`, { label: 'At the ferry' });
  const api = at(ana, id);
  await api.send({ command_type: 'set_party_columns', columns: null });
  await enterThePriory(api);
  const leader = (await api.game()).view.party[0];
  const walk = async (direction, steps) => {
    for (let step = 0; step < steps; step++) {
      let { game } = await api.send({ command_type: 'move_party', direction });
      while (game.mode === 'battle') {
        const { groups, declarers } = game.view.encounter;
        for (const member of declarers) {
          const near = groups.find(
            (g) =>
              g.count &&
              !g.fled &&
              g.front_rank.includes(member) &&
              (g.member_distance_feet?.[member] ?? g.distance_feet ?? 0) <= 5,
          );
          await api.declare(
            member,
            near ? { action: 'attack', target_group_id: near.id } : { action: 'hold' },
          );
        }
        game = await waitForGame(api, (next) => next.revision > game.revision, 'the round to end');
      }
    }
  };
  const open = (direction) => api.send({ command_type: 'open_door', direction });
  const stairs = () => api.send({ command_type: 'use_stairs' });
  await walk('north', 4);
  await walk('east', 2);
  await open('east');
  await walk('east', 4);
  await walk('south', 3);
  await api.send({ command_type: 'force_door', direction: 'east', character_id: leader.id });
  await walk('east', 7);
  await stairs();
  await walk('north', 1);
  await walk('west', 4);
  await open('west');
  await walk('west', 5);
  await walk('south', 1);
  await walk('west', 4);
  await walk('south', 1);
  await walk('west', 3);
  await walk('north', 1);
  await walk('west', 1);
  const pit = await api.game();
  const tongue = pit.view.explored
    .flatMap((l) => l.features)
    .find((f) => f.description.includes('iron clapper'));
  if (!tongue) throw Error('The party cannot see the tongue of Mercy.');
  await api.send({ command_type: 'take_treasure', feature_id: tongue.id });
  await walk('east', 1);
  await walk('south', 1);
  await walk('east', 3);
  await walk('north', 1);
  await walk('east', 4);
  await walk('north', 1);
  await walk('east', 4);
  await open('east');
  await walk('east', 5);
  await walk('south', 1);
  await stairs();
  await walk('west', 6);
  await open('west');
  await walk('west', 1);
  await walk('north', 3);
  await walk('west', 3);
  await open('west');
  await walk('west', 3);
  await walk('south', 4);
  await api.send({ command_type: 'travel_to_town' });
  return id;
}

async function playCampaign() {
  const ana = await newPerson('Ana');
  const page = await newPage(ana);
  const id = await winBell(ana);
  await openPlay(page, id);
  const go = button(page, 'Go on with this party');
  await go.waitFor();
  await wholePage(page, 'victory');
  await go.click();
  const dialog = page.getByRole('dialog');
  await button(page, 'Begin The Toll at Crookback Bridge').click();
  await button(dialog, 'Go on').waitFor();
  await snap(page, 'change-maps');
  await button(dialog, 'Cancel').click();
  await button(page, 'Begin ' + barrow).click();
  await button(dialog, 'Go on').click();
  await page.getByRole('heading', { name: 'Startingdale', exact: true }).waitFor();
  await ana.call('POST', `/tables/${id}/saves`, { label: 'At Startingdale' });
  await menu(page, 'Saves');
  await button(dialog, 'New game from “At the ferry”').waitFor();
  await snap(page, 'visit-saves');
  await page.keyboard.press('Escape');
  const api = at(ana, id);
  const { party } = (await api.game()).view;
  await api.send({
    command_type: 'leave_behind',
    character_id: party.find((member) => member.name === 'Hal').id,
  });
  const sam = await newPerson('Sam');
  const { invite_code } = await ana.call('GET', `/tables/${id}`);
  await sam.call('POST', '/join', { invite_code });
  await ana.call('PUT', `/tables/${id}/game/seats/${party[1].id}`, { user_id: sam.user.id });
  await sam.call('POST', `/tables/${id}/leave`, {});
  await menu(page, 'Adventures');
  await button(page, 'Resume ' + bell).waitFor();
  await wholePage(page, 'resume');
  await button(page, 'Leave adventure').click();
  await button(dialog, 'Go on').click();
  await page.getByRole('heading', { name: 'Between adventures' }).waitFor();
  await button(page, 'Game menu').waitFor();
  await wholePage(page, 'between');
}

/** A friend reads an invitation and a question about a personal adventure. */
async function playQuestion() {
  const ana = await newPerson('Ana');
  const sam = await newPerson('Sam');
  const page = await newPage(ana);
  const phone = await newPage(sam, { phone: true });
  const personal = join(root, 'apps/server/test/fixtures/reed-landing.adventure.json');
  await ana.call('POST', '/adventures', JSON.parse(readFileSync(personal, 'utf8')));
  const game = await newGame(ana, [sam], SESSION_SEED, undefined, TOLL);
  await game.begin();
  await ana.call('POST', `/tables/${game.tableId}/saves`, { label: 'At Wethercote' });
  await openPlay(phone, game.tableId);
  await openPlay(page, game.tableId);
  await menu(page, 'Leave adventure');
  const begin = button(page, 'Begin The Reed Landing');
  await begin.waitFor();
  await wholePage(page, 'own-adventure');
  await begin.click();
  await button(page.getByRole('dialog'), 'Go on').click();
  const question = phone.getByRole('group', { name: /Asked by Ana.*Reed Landing/ });
  await button(question, 'Cancel').waitFor();
  await snap(phone, 'go-on-question');
}

async function playSurvivors() {
  const ana = await newPerson('Ana');
  const page = await newPage(ana);
  const lost = await newGame(ana, [], SESSION_SEED, undefined, 'builtin-barrow');
  await lost.begin();
  await openPlay(page, lost.tableId);
  await menu(page, 'Leave adventure');
  await button(page, 'Begin ' + bell).click();
  await button(page.getByRole('dialog'), 'Go on').click();
  await page.getByRole('heading', { name: 'Hollin Ferry', exact: true }).waitFor();
  await leaveVisit(page);
  await page.route(
    '**/campaign/visits',
    (route) =>
      route.continue({ postData: JSON.stringify({ ...route.request().postDataJSON(), seed: LOSS_SEED }) }),
    { times: 1 },
  );
  await button(page, 'Resume ' + bell).click();
  await page.getByRole('heading', { name: 'Hollin Ferry', exact: true }).waitFor();
  await page.goto('about:blank');
  const survivor = (await lost.api.game()).view.party.at(-1);
  await lost.api.send({ command_type: 'leave_behind', character_id: survivor.id });
  await ana.call('POST', `/tables/${lost.tableId}/saves`, { label: 'Before the crossing' });
  await enterThePriory(lost.api);
  await meetTheGoblins(lost.api);
  await lost.api.send({ command_type: 'engage_battle' });
  const game = await standStill(ana, lost);
  if (game.mode !== 'game_over') throw new Error('The party survived the battle.');
  await openPlay(page, lost.tableId);
  await button(page, 'Carry on').waitFor();
  await wholePage(page, 'fallen');
  await page.setViewportSize(phoneSize);
  await button(page, 'Carry on').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('checkbox', { name: new RegExp(survivor.name) }).check();
  await dialog.getByText(/The party loses everything/).waitFor();
  await snap(page, 'carry-on');
  await page.keyboard.press('Escape');
  await page.setViewportSize(viewport);

  // One game stays in the barrow. The other party stops outside Wethercote.
  const trip = await newGame(ana, [], 7, undefined, TOLL);
  await trip.begin();
  const west = (await trip.api.game()).view.party[1];
  await trip.api.send({ command_type: 'leave_behind', character_id: west.id });
  await openPlay(page, trip.tableId);
  await menu(page, 'Leave adventure');
  await button(page, 'Begin ' + ram).click();
  await button(dialog, 'Go on').click();
  await page.getByRole('heading', { name: ram, level: 1 }).waitFor();
  const { invite_code } = await ana.call('GET', `/tables/${trip.tableId}`);
  const phone = await newPage(await newPerson('Sam'), { phone: true });
  await phone.goto(`${base}/join/${invite_code}`);
  await phone.getByText('Why go', { exact: true }).waitFor();
  await wholePage(phone, 'visit-invite');
  await trip.api.send({ command_type: 'set_out' });
  await page.getByRole('application', { name: 'Map of The Kingsway' }).waitFor();
  await trip.api.send({ command_type: 'travel', direction: 'southeast' });
  await leaveVisit(page);
  await page.setViewportSize(phoneSize);
  await wholePage(page, 'waiting-in-town');
  await page.setViewportSize(viewport);

  const ongoing = await newGame(ana, [], 7);
  await ongoing.begin();
  await openPlay(page, ongoing.tableId);
  await menu(page, 'Leave adventure');
  await button(page, 'Begin ' + barrow).click();
  await button(dialog, 'Go on').click();
  await page.getByRole('heading', { name: 'Startingdale', exact: true }).waitFor();
  await page.goto(base);
  await page.getByText('Between adventures', { exact: true }).waitFor();
  await page.getByText('Fallen', { exact: true }).waitFor();
  await button(page, 'Close').click();
  const shelf = await page.getByRole('heading', { name: 'Adventures', exact: true }).boundingBox();
  if (!shelf) throw new Error('Home has no adventures.');
  await page.setViewportSize({ width: viewport.width, height: Math.floor(shelf.y) - 16 });
  await snap(page, 'home');
}

/** A referee takes the party through the lobby twice, then sets the open visit aside. */
async function refereeCampaign() {
  const ruth = await newPerson('Ruth');
  const sam = await newPerson('Sam');
  const table = await ruth.call('POST', '/tables', { name: TABLE_NAME });
  const id = table.id;
  await sam.call('POST', '/join', { invite_code: table.invite_code });
  for (const name of ['Wren', 'Pim', 'Bess', 'Jack']) {
    await createCharacter(id, sam, {
      name,
      classId: 'fighter',
      seed: 109,
      buy: ['chainmail', 'shield', 'sword', 'torch', 'tinder_box'],
      equip: ['chainmail', 'shield', 'sword'],
    });
  }
  await ruth.call('POST', `/tables/${id}/game`, {
    adventure_id: 'sample:the-drowned-bell',
    seed: SESSION_SEED,
  });
  const page = await newPage(ruth);
  const phone = await newPage(sam, { phone: true });
  const confirm = (name) => button(page.getByRole('alertdialog'), name).click();
  const select = (name) => page.getByRole('radio', { name: new RegExp(name) }).click();
  const lobby = async () => {
    await menu(page, 'Leave adventure', true);
    await confirm('Go on');
    await page.getByRole('list', { name: 'Party in marching order' }).waitFor();
  };
  await openPlay(page, id);
  await lobby();
  await select(barrow);
  await page.getByRole('checkbox', { name: 'Show to players' }).click();
  await page.getByRole('checkbox', { name: 'Show to players', checked: true }).waitFor();
  await openPlay(phone, id);
  await phone.getByText('Waiting for the referee to start').waitFor();
  await wholePage(phone, 'player-lobby');
  await wholePage(page, 'campaign-lobby');
  await button(page, 'Change settings').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('tab', { name: 'Rules of play' }).click();
  await dialog.getByText('Other rules', { exact: true }).waitFor();
  // The tabs share a fixed height. Extend the dialog for the full list of rules.
  const height = await dialog.evaluate((box) => {
    const body = [...box.querySelectorAll('*')].find(
      (el) => getComputedStyle(el).overflowY === 'auto' && el.scrollHeight > el.clientHeight,
    );
    if (!body) return box.offsetHeight;
    return box.offsetHeight + body.scrollHeight - body.clientHeight;
  });
  await page.setViewportSize({ width: viewport.width, height: height + 100 });
  await dialog.evaluate((box, pixels) => {
    box.style.height = pixels + 'px';
  }, height);
  await snap(page, 'campaign-rules');
  await page.setViewportSize(viewport);
  await button(dialog, 'Close').click();
  await button(page, 'Start game').click();
  await page.getByRole('heading', { name: 'Startingdale', exact: true }).waitFor();
  await ruth.call('POST', `/tables/${id}/saves`, { label: 'At Startingdale' });
  await lobby();
  await page.setViewportSize(phoneSize);
  await menu(page, 'New party', true);
  await button(page.getByRole('alertdialog'), 'New party').waitFor();
  await snap(page, 'new-party');
  await page.keyboard.press('Escape');
  await page.setViewportSize(viewport);
  await select(bell);
  await button(page, 'Resume adventure').click();
  await page.getByRole('heading', { name: 'Hollin Ferry', exact: true }).waitFor();
  await page.setViewportSize(phoneSize);
  await menu(page, 'Undo visit', true);
  await button(dialog, 'Undo visit').waitFor();
  await snap(page, 'undo-visit');
  await page.keyboard.press('Escape');
  await page.setViewportSize(viewport);
  await menu(page, 'Return to lobby', true);
  await confirm('Return to lobby');
  await button(page, 'Continue from a save').waitFor();
  await dismissToasts(page);
  await button(page, 'Continue from a save').click();
  await button(
    page.getByRole('dialog', { name: 'Continue from a save' }),
    'Restore Before returning to the lobby',
  ).waitFor();
  await snap(page, 'lobby-saves');
}

async function main() {
  await startServer();
  browser = await chromium.launch();
  const parts = (
    process.env.CAPTURE_PARTS ??
    'alone,friends,game,grid,company,kingsway,journey,flight,exit,campaign,question,survivors,referee'
  )
    .split(',')
    .map((part) => part.trim());
  if (parts.includes('alone')) await playAlone();
  if (parts.includes('friends')) await playWithFriends();
  if (parts.includes('game')) await playTheGame();
  if (parts.includes('grid')) await playTheGrid();
  if (parts.includes('company')) await playTheCompany();
  if (parts.includes('kingsway')) await playKingsway();
  if (parts.includes('journey')) await refereeKingsway();
  if (parts.includes('flight')) await fleeOnTheRoad();
  if (parts.includes('exit')) await leaveTheField();
  if (parts.includes('campaign')) await playCampaign();
  if (parts.includes('question')) await playQuestion();
  if (parts.includes('survivors')) await playSurvivors();
  if (parts.includes('referee')) await refereeCampaign();
}

try {
  await main();
} finally {
  await browser?.close();
  if (server !== null && server.exitCode === null) {
    const exited = new Promise((resolveExit) => server.once('exit', resolveExit));
    server.kill('SIGTERM');
    await exited;
  }
  // The game and its saves stay in bxapi until the purge deletes them.
  const { failed } = await purgeBxapi(dataDir, { bxapiUrl });
  if (failed > 0) console.warn(`${failed} bxapi resources could not be deleted.`);
  rmSync(dataDir, { recursive: true, force: true });
}
