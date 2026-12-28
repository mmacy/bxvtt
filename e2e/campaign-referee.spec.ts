import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { BXAPI_URL, REPO_ROOT } from './support/env';
import { expect, test } from './support/fixtures';
import type { Actor } from './support/fixtures';
import type { Page } from '@playwright/test';
import { settingsFileOf } from '@bxvtt/shared/protocol';
import { setupTable, openTable, send, enterDungeon } from './support/table';
import { HAS_BUILD, NO_BUILD } from './support/own-server';
import { serverEnv, spawnServer, stopProcess } from './support/server';

test.skip(!HAS_BUILD, NO_BUILD);
const port = Number(process.env.E2E_HOST_KEY_PORT ?? 8684);
const origin = `http://127.0.0.1:${port}`;
const barrow = 'The Barrow of the Forgotten King';

// In this copy the party wins on its return from the priory.
function shortBell(dir: string) {
  const file = 'the-drowned-bell.json';
  const doc = JSON.parse(readFileSync(resolve(REPO_ROOT, 'adventures', file), 'utf8')) as {
    payload: {
      quests: {
        concludes_adventure: boolean;
        objectives: { when: { conditions: unknown[] } }[];
        rewards: unknown[];
      }[];
    };
  };
  const quest = doc.payload.quests.find((q) => q.concludes_adventure);
  const home = quest?.objectives.at(-1);
  if (!quest || !home) throw new Error('Missing return to Hollin Ferry');
  home.when.conditions = [];
  quest.objectives = [home];
  quest.rewards.shift();
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, file), JSON.stringify(doc));
}

let pid: number | undefined;
let dir: string;
test.beforeAll(async () => {
  dir = test.info().outputPath('server');
  const samples = join(dir, 'adventures');
  shortBell(samples);
  const marsh = readFileSync(
    resolve(REPO_ROOT, 'apps/server/test/fixtures/marsh.adventure.json'),
    'utf8',
  ).replace('The Grey Marsh', 'The Vale');
  writeFileSync(join(samples, 'vale.json'), marsh);
  const other = readFileSync(join(samples, 'the-drowned-bell.json'), 'utf8').replace(
    'The Drowned Bell',
    'The Sunken Abbey',
  );
  writeFileSync(join(samples, 'abbey.json'), other);
  fault('');
  const health = () =>
    fetch(origin + '/api/health').then(
      (r) => r.ok,
      () => false,
    );
  expect(await health()).toBe(false);
  pid = spawnServer(
    [
      process.execPath,
      '--import',
      'tsx',
      '--experimental-test-module-mocks',
      '--input-type=module',
      '-e',
      `
    import {mock} from 'node:test';
    mock.module('./apps/server/src/campaigns/switch.ts',{namedExports:{CAMPAIGNS_ENABLED:true}});
    import {readFileSync} from 'node:fs';
    const {createServer}=await import('./apps/server/src/app.ts');
    const {loadConfig}=await import('./apps/server/src/config.ts');
    const config=loadConfig();
    const {app,ctx}=await createServer(config);
    const raw=ctx.bxapi.raw.bind(ctx.bxapi);
    const fault=()=>readFileSync(process.env.BXVTT_DATA_DIR+'/fault','utf8');
    ctx.bxapi.raw=async (method,path,opts)=>{
      const mode=fault();
      const error=(status,code,extra={})=>({status,headers:new Headers(),body:{status,code,detail:code,...extra}});
      if(mode==='offline') throw new TypeError('Game service offline');
      if(mode==='save' && method==='POST' && path.endsWith('/saves')) return error(507,'storage_full');
      if(mode==='unreadable' && path.startsWith('/v1/sessions/')) return error(500,'session_unreadable');
      if(mode==='refuse' && path.endsWith('/campaign')) return error(409,'campaign_conflict',{reason:'document_full'});
      return raw(method,path,opts);
    };
    process.on('SIGTERM',()=>app.close().then(()=>process.exit(0)));
    process.on('SIGUSR2',()=>void ctx.campaigns.cleanup.sweep());
    await app.listen({host:config.host,port:config.port});
  `,
    ],
    {
      ...serverEnv(dir),
      BXVTT_PORT: String(port),
      BXVTT_WEB_DIST: resolve(REPO_ROOT, process.env.E2E_WEB_DIST ?? 'apps/web/dist'),
      BXVTT_ADVENTURES_DIR: samples,
    },
    test.info().outputPath('server.log'),
  );
  await expect.poll(health, { timeout: 20000 }).toBe(true);
});

test.afterAll(async () => {
  if (!pid) return;
  fault('');
  await stopProcess(pid);
  execFileSync(process.execPath, [resolve(REPO_ROOT, 'scripts/purge-bxapi.mjs'), dir], {
    env: { ...process.env, BXAPI_URL },
    stdio: 'inherit',
  });
  const db = new DatabaseSync(join(dir, 'bxvtt.db'), { readOnly: true });
  const campaigns = db.prepare('SELECT id FROM campaigns').all();
  db.close();
  for (const { id } of campaigns) {
    const response = await fetch(`${BXAPI_URL}/v1/campaigns/${id}`, { method: 'DELETE' });
    expect([204, 404]).toContain(response.status);
  }
});

function fault(mode: '' | 'offline' | 'save' | 'refuse' | 'unreadable') {
  writeFileSync(join(dir, 'fault'), mode);
}
test.afterEach(() => fault(''));

const bell = 'The Drowned Bell';
const abbey = 'The Sunken Abbey';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const radio = (page: Page, name: string) => page.getByRole('radio', { name: new RegExp(name) });
const confirm = (page: Page, name: string) =>
  page.getByRole('alertdialog').getByRole('button', { name, exact: true }).click();

async function menu(page: Page, name: string) {
  await button(page, 'Table menu').click();
  await page.getByRole('menuitem', { name, exact: true }).click();
}

async function begin(page: Page, name: string, resume = false) {
  await radio(page, name).click();
  await button(page, resume ? 'Resume adventure' : 'Start game').click();
  await expect(page.getByRole('radiogroup', { name: 'Adventure' })).toHaveCount(0);
  await expect(button(page, 'Table menu')).toBeVisible();
}
async function leave(page: Page) {
  await menu(page, 'Leave adventure');
  await confirm(page, 'Go on');
  await expect(page.getByRole('list', { name: 'Party in marching order' })).toBeVisible();
}
async function roster(page: Page) {
  await menu(page, 'Return to lobby');
  await confirm(page, 'Return to lobby');
  await expect(button(page, 'Start game')).toBeVisible();
}
async function restore(page: Page, label: string) {
  await button(page, 'Continue from a save').click();
  await button(page, 'Restore ' + label).click();
  const response = page.waitForResponse((r) => r.url().endsWith('/restore') || r.url().includes('/restore?'));
  await confirm(page, 'Restore');
  expect((await response).ok()).toBe(true);
  await expect(button(page, 'Table menu')).toBeVisible();
}
async function fresh(page: Page) {
  await menu(page, 'New party');
  await expect(page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' })).toBeFocused();
  await expect(page.getByRole('alertdialog')).toContainText('Your saves stay.');
  await confirm(page, 'New party');
  await expect(button(page, 'Continue from a save')).toBeVisible();
}

async function win(ref: Actor, id: string) {
  await enterDungeon(ref.client, id, 'priory');
  await send(ref.client, id, { command_type: 'travel_to_town' });
  await expect(ref.page.locator('dd').filter({ hasText: 'Silence the drowned bell' })).toBeVisible();
  await expect(button(ref.page, 'Go on with this party')).toBeVisible();
}

test('the referee starts again, then takes the winning party into the barrow', async ({ crew }) => {
  const ref = await crew.person('Ana', { origin });
  const ben = await crew.person('Ben', { origin, record: true });
  const { page, client } = ref;
  const { table, path, game } = await setupTable({
    name: 'Thursday night',
    referee: ref,
    players: [ben],
    party: [
      { owner: ben, name: 'Brenna', classId: 'fighter' },
      { owner: ben, name: 'Pim', classId: 'cleric' },
    ],
  });
  const id = table.id;
  await openTable(page, path);
  await win(ref, id);
  await button(page, 'Return to lobby').click();
  await confirm(page, 'Return to lobby');
  await begin(page, bell);
  expect((await client.getGame(id)).view.party.map((m) => m.xp)).toEqual(game?.view.party.map((m) => m.xp));
  await client.createSave(id, 'At the ferry');
  await win(ref, id);
  const winners = (await client.getGame(id)).view.party.map(({ name, xp, inventory }) => ({
    name,
    xp,
    inventory,
  }));
  await button(page, 'Go on with this party').click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await expect(dialog).toContainText('Afterwards, saves from this visit only start separate games.');
  await expect(dialog).not.toContainText('starts over');
  expect((await client.getTable(id)).campaign?.going_on?.losses.map((loss) => loss.code)).toEqual([
    'saves',
    'autosaves',
  ]);
  const saves = (await client.listSaves(id)).items;
  expect(await dialog.innerText()).toContain("The party loses this visit's autosaves.");
  expect(saves.some((s) => s.autosave)).toBe(true);
  await confirm(page, 'Go on');
  await expect(radio(page, bell + ' Won')).toBeVisible();
  await radio(page, barrow).click();
  await expect(page.getByText(/^2 characters/)).toBeVisible();
  await begin(page, barrow);
  expect(
    (await client.getGame(id)).view.party.map(({ name, xp, inventory }) => ({ name, xp, inventory })),
  ).toEqual(winners);
  await menu(page, 'Return to lobby');
  await expect(dialog).toContainText('You can restore that save to resume this visit.');
  await confirm(page, 'Return to lobby');
  await begin(page, bell);
  expect((await client.getTable(id)).campaign?.lasting).toBe(false);
  await roster(page);
  await restore(page, 'Before returning to the lobby');
  expect((await client.getGame(id)).view.adventure_name).toBe(barrow);
  await leave(page);
  await expect(radio(page, bell + ' Won')).toBeVisible();
  await expect(radio(page, barrow + ' Unfinished')).toBeVisible();
  await ben.page.setViewportSize({ width: 390, height: 844 });
  await openTable(ben.page, path);
  await expect(ben.page.getByText(barrow)).toBeVisible();
  expect(ben.received.join('')).not.toContain(abbey);
  await expect(button(ben.page, 'Who plays Pim')).toHaveCount(0);
  await expect(ben.page.getByRole('radio')).toHaveCount(0);
  await radio(page, abbey).click();
  const publish = page.getByRole('checkbox', { name: 'Show to players' });
  await publish.click();
  await expect(ben.page.getByText(abbey, { exact: true })).toBeVisible();
  await publish.click();
  await expect(ben.page.getByText(abbey, { exact: true })).toHaveCount(0);
  await button(page, 'Who plays Pim').click();
  await page.getByRole('menuitem', { name: 'Empty seat (referee controls)', exact: true }).click();
  await expect(page.getByText('No player', { exact: true })).toBeVisible();
  await begin(page, abbey);
  expect(
    (await client.getGame(id)).seats.find((s) => s.member_id === game?.view.party[1]?.id)?.user_id,
  ).toBeNull();
  await menu(page, 'Undo visit');
  await page.getByRole('dialog').getByRole('button', { name: 'Undo visit' }).click();
  await radio(page, abbey + ' Always shown').click();
  await expect(publish).toHaveCount(0);
  await expect(button(page, 'Start game')).toBeEnabled();
  await expect(ben.page.getByText(abbey, { exact: true })).toBeVisible();
  await begin(page, abbey);
  await roster(page);
  await button(page, 'Continue from a save').click();
  const row = page.getByRole('listitem').filter({ hasText: 'Current visit' });
  await expect(row).toHaveCount(1);
  await expect(
    page.getByText("You can't go on from this save while the original party exists.").first(),
  ).toBeVisible();
  await row.getByRole('button', { name: /More actions/ }).click();
  await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
  await expect(dialog).toContainText('This is the last save that brings the party back.');
  await confirm(page, 'Delete');
  await expect(row).toHaveCount(0);
});

test('the referee can tell two parties apart in the saves and the last save warning', async ({ crew }) => {
  const ref = await crew.person('Ana', { origin });
  const { page, client } = ref;
  const { path, table, game } = await setupTable({
    referee: ref,
    party: [
      { owner: ref, name: 'Wren', classId: 'fighter' },
      { owner: ref, name: 'Pim', classId: 'cleric' },
    ],
  });
  const pim = game?.view.party[1];
  if (!pim) throw new Error('Missing Pim');
  await send(client, table.id, { command_type: 'leave_behind', character_id: pim.id });
  await openTable(page, path);
  await leave(page);
  await begin(page, barrow);
  await roster(page);
  await begin(page, abbey);
  await leave(page);
  await begin(page, bell);
  await roster(page);
  await button(page, 'Continue from a save').click();
  const rows = page.getByRole('listitem').filter({ hasText: 'Current visit' });
  await expect(rows).toHaveCount(2);
  await expect(rows.getByText(barrow + ' · Wren', { exact: true })).toBeVisible();
  const second = rows.filter({ hasText: bell + ' · Wren and Pim' });
  await second.getByRole('button', { name: /More actions/ }).click();
  await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText(bell + ' · Wren and Pim');
  await expect(dialog).toContainText('You lose the party and its progress in every adventure.');
  await confirm(page, 'Cancel');
});

test("the referee sees what deleting another party's last save costs", async ({ crew }) => {
  const ref = await crew.person('Ana', { origin });
  const { page } = ref;
  const { path } = await setupTable({
    referee: ref,
    party: [{ owner: ref, name: 'Wren', classId: 'fighter' }],
  });
  await openTable(page, path);
  await leave(page);
  await begin(page, abbey);
  await roster(page);
  await begin(page, bell);
  await leave(page);
  await begin(page, barrow);

  await menu(page, 'Saves');
  const earlier = page.getByRole('list', { name: abbey + ', earlier' });
  await earlier.getByRole('button', { name: 'More actions for Before returning to the lobby' }).click();
  await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
  const dialog = page.getByRole('alertdialog', { name: 'Delete “Before returning to the lobby”?' });
  await expect(dialog).toContainText(
    'This is the last save that brings the party back. You lose the party and its progress in every adventure.',
  );
  await confirm(page, 'Cancel');
  await expect(earlier).toBeVisible();
});

test('the referee and players see earlier saves between adventures', async ({ crew }) => {
  const ref = await crew.person('Ana', { origin });
  const ben = await crew.person('Ben', { origin });
  const { path, table } = await setupTable({
    referee: ref,
    players: [ben],
    party: [{ owner: ben, name: 'Wren', classId: 'fighter' }],
  });
  await ref.client.createSave(table.id, 'At the ferry');
  await openTable(ref.page, path);
  await leave(ref.page);
  await begin(ref.page, abbey);
  await ben.client.createSave(table.id, 'At the abbey');
  await leave(ref.page);
  await openTable(ben.page, path);

  for (const { page } of [ref, ben]) {
    await menu(page, 'Saves');
    const dialog = page.getByRole('dialog', { name: 'Saves', exact: true });
    await expect(dialog.getByText('2 saves')).toBeVisible();
    await expect(dialog.getByRole('list', { name: bell + ', earlier' })).toContainText('At the ferry');
    await expect(dialog.getByRole('list', { name: abbey + ', earlier' })).toContainText('At the abbey');
    await expect(dialog.getByRole('button', { name: /^Restore/ })).toHaveCount(0);
    await expect(dialog.getByText('You can restore these saves from the roster.')).toHaveCount(
      page === ref.page ? 2 : 0,
    );
  }
});

test('the party keeps its place in the Vale, except in a separate game from an old save', async ({
  crew,
}) => {
  const ref = await crew.person('Ana', { origin });
  const { page, client } = ref;
  for (const road of [false, true]) {
    const { path, table } = await setupTable({
      referee: ref,
      party: [{ owner: ref, name: 'Wren', classId: 'fighter' }],
      adventure: 'sample:vale',
    });
    if (road) await send(client, table.id, { command_type: 'set_out' });
    await openTable(page, path);
    await menu(page, 'Leave adventure');
    await expect(page.getByRole('alertdialog')).not.toContainText(/chart|place on the map/);
    await confirm(page, 'Go on');
    const rules = page.getByRole('region', { name: 'Rules of play' });
    await expect(rules.getByText('The Vale', { exact: true })).toBeVisible();
    await expect(page.getByText(road ? /Wilderness, hex 0404/ : /Alder/).first()).toBeVisible();
    if (road) continue;
    await begin(page, 'Across the Marsh', true);
    await client.createSave(table.id, 'The punt');
    await leave(page);
    await fresh(page);
    await restore(page, 'The punt');
    await menu(page, 'Leave adventure');
    const confirmGo = page.getByRole('alertdialog');
    await expect(confirmGo).toContainText('The party loses what it has charted in the wilderness.');
    await expect(confirmGo).toContainText('The party loses its place on the map.');
    await expect(confirmGo).not.toContainText('Alder');
    await confirm(page, 'Cancel');
  }
});

test('a reset, a file and a direct change preserve the two fixed rules', async ({ crew }) => {
  const ref = await crew.person('Ana', { origin });
  const { page, client } = ref;
  const fixed = { xp_award_timing: 'immediate', deprivation_penalties: true } as const;
  const opposite = { xp_award_timing: 'on_return', deprivation_penalties: false } as const;
  const { table, path } = await setupTable({
    referee: ref,
    party: [{ owner: ref, name: 'Pim', classId: 'fighter' }],
    settings: { ruleset: { ...fixed, weapon_reload: true } },
  });
  await openTable(page, path);
  await leave(page);
  expect(
    (await client.updateTable(table.id, { settings: { ruleset: opposite } })).settings.ruleset,
  ).toMatchObject(fixed);
  await button(page, 'Change settings').click();
  const dialog = page.getByRole('dialog', { name: 'Table settings' });
  await dialog.getByRole('tab', { name: 'Rules of play' }).click();
  for (const [name, value] of [
    ['Experience awards', 'Right away'],
    ['Hunger and thirst', 'On'],
  ] as const) {
    const row = dialog.getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) });
    await expect(row).toHaveText(name + value);
    await expect(row.getByRole('switch').or(row.getByRole('combobox'))).toHaveCount(0);
  }
  await button(page, 'Use defaults').click();
  await expect(page.getByRole('alertdialog', { name: 'Use defaults for the other rules?' })).toBeVisible();
  await confirm(page, 'Use defaults');
  await expect(dialog.getByText('Default', { exact: true })).toBeVisible();
  const settings = (await client.getTable(table.id)).settings;
  expect(settings.ruleset).toMatchObject({ ...fixed, weapon_reload: false });
  const file = settingsFileOf({
    ...settings,
    ruleset: { ...settings.ruleset, ...opposite, weapon_reload: true },
  });
  await dialog.locator('input[type=file]').setInputFiles({
    name: 'friday.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await expect(page.getByRole('alertdialog').getByRole('listitem')).toHaveText([
    'Table name',
    'Caller',
    'Experience awards',
    'Hunger and thirst',
  ]);
  await confirm(page, 'Load settings');
  await expect(dialog.getByRole('switch', { name: 'Weapon reload' })).toBeChecked();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByText('Default rules', { exact: true })).toHaveCount(0);
  await begin(page, barrow);
  expect((await client.getGame(table.id)).ruleset).toMatchObject({ ...fixed, weapon_reload: true });
  await roster(page);
  await client.getTable(table.id);
  await client.updateTable(table.id, { settings: { ruleset: opposite } });
  await restore(page, 'Before returning to the lobby');
  await leave(page);
  expect((await client.getTable(table.id)).settings.ruleset).toMatchObject(fixed);
});

for (const lasting of [false, true]) {
  test(
    'Pim carries on after the party falls in ' + (lasting ? 'a later visit' : 'the first game'),
    async ({ crew }) => {
      const ref = await crew.person('Ana', { origin });
      const { page, client } = ref;
      const { table, path, game } = await setupTable({
        referee: ref,
        party: [
          { owner: ref, name: 'Brenna', classId: 'fighter' },
          { owner: ref, name: 'Pim', classId: 'cleric' },
        ],
      });
      if (lasting) await page.setViewportSize({ width: 390, height: 844 });
      const [brenna, pim] = game?.view.party ?? [];
      if (!brenna || !pim) throw new Error('Missing party');
      await send(client, table.id, { command_type: 'leave_behind', character_id: pim.id });
      await openTable(page, path);
      if (lasting) {
        await leave(page);
        await expect(button(page, 'Who plays Pim')).toBeVisible();
        await begin(page, abbey);
      }
      await enterDungeon(client, table.id, 'priory');
      await button(page, 'Table menu').click();
      const blocked = page.getByRole('menuitem', { name: 'Leave adventure' });
      await expect(blocked).toBeDisabled();
      await blocked.hover();
      await expect(page.getByText('The party is exploring a dungeon.').first()).toBeVisible();
      await page.keyboard.press('Escape');
      await send(client, table.id, { command_type: 'damage_member', character_id: brenna.id, amount: 1000 });
      await expect(button(page, 'Carry on')).toBeEnabled();
      await button(page, 'Carry on').click();
      const choice = page.getByRole('dialog', { name: 'Who carries on?' });
      await choice.getByRole('checkbox', { name: /Pim/ }).click();
      await expect(choice).toContainText('Brenna leaves the party for good.');
      await choice.getByRole('button', { name: 'Carry on' }).click();
      await expect(button(page, 'Who plays Pim')).toBeVisible();
      await expect(button(page, 'Who plays Brenna')).toHaveCount(0);
      await expect(page.getByText(/^1 character/)).toBeVisible();
    },
  );
}

for (const offline of [false, true]) {
  test(
    'New party returns to the roster ' + (offline ? 'during an outage' : 'and retires the adventures'),
    async ({ crew }) => {
      const ref = await crew.person('Ana', { origin });
      const { page, client } = ref;
      const { table, path } = await setupTable({
        referee: ref,
        party: [{ owner: ref, name: 'Pim', classId: 'cleric' }],
      });
      await openTable(page, path);
      await leave(page);
      await begin(page, barrow);
      const session = (await client.getGame(table.id)).session_id;
      const db = new DatabaseSync(join(dir, 'bxvtt.db'), { readOnly: true });
      const campaign = db.prepare('SELECT campaign_id FROM tables WHERE id=?').get(table.id)?.campaign_id;
      db.close();
      expect(campaign).toBeTruthy();
      await client.createSave(table.id, 'A cold night');
      await leave(page);
      if (offline) fault('offline');
      await fresh(page);
      await button(page, 'Continue from a save').click();
      const restoreButton = button(page, 'Restore A cold night');
      if (offline) {
        await expect(restoreButton).toBeDisabled();
        await restoreButton.hover();
        await expect(page.getByRole('tooltip', { name: 'The party is still being deleted.' })).toBeVisible();
        fault('');
        if (pid) process.kill(pid, 'SIGUSR2');
      }
      await expect(restoreButton).toBeEnabled();
      for (const path of ['campaigns/' + campaign, 'sessions/' + session]) {
        await expect.poll(async () => (await fetch(BXAPI_URL + '/v1/' + path)).status).toBe(404);
      }
      await restoreButton.click();
      await confirm(page, 'Restore');
      await expect.poll(async () => (await client.getTable(table.id)).game?.adventure_name).toBe(barrow);
      expect((await client.getTable(table.id)).campaign?.lasting).toBe(false);
    },
  );
}

test('a failed save leaves the visit open and an unreadable game offers recovery', async ({ crew }) => {
  const ref = await crew.person('Ana', { origin });
  const { page, client } = ref;
  const { table, path } = await setupTable({
    referee: ref,
    party: [{ owner: ref, name: 'Wren', classId: 'fighter' }],
  });
  await openTable(page, path);
  await leave(page);
  await begin(page, abbey);
  await client.createSave(table.id, 'Inside');
  await menu(page, 'Return to lobby');
  fault('save');
  crew.allowIssues(/507|storage_full/);
  await confirm(page, 'Return to lobby');
  await expect(page.getByRole('alertdialog').getByRole('alert')).not.toBeEmpty();
  expect((await client.getTable(table.id)).phase).toBe('playing');
  await confirm(page, 'Cancel');
  const game = await client.getGame(table.id);
  fault('unreadable');
  await expect(
    client.sendCommand(table.id, { command_type: 'enter_dungeon', dungeon_id: 'priory' }, game.revision),
  ).rejects.toThrow();
  await expect(button(page, 'Undo visit')).toBeVisible();
  await expect(button(page, 'Try again')).toBeVisible();
  await expect(button(page, 'Restore a save')).toBeVisible();
  await expect(button(page, 'Return to lobby')).toHaveCount(0);
  await button(page, 'Restore a save').click();
  await button(page, 'Restore Inside').click();
  fault('');
  await confirm(page, 'Restore');
  await expect(button(page, 'Table menu')).toBeVisible();
});

test('a refused conversion leaves the victory and the saves intact', async ({ crew }) => {
  const ref = await crew.person('Ana', { origin });
  const { page, client } = ref;
  const { table, path } = await setupTable({
    referee: ref,
    party: [{ owner: ref, name: 'Wren', classId: 'fighter' }],
  });
  await openTable(page, path);
  await win(ref, table.id);
  const saves = await client.listSaves(table.id);
  fault('refuse');
  crew.allowIssues(/409 .*campaign\/go-on/);
  await button(page, 'Go on with this party').click();
  await confirm(page, 'Go on');
  await expect(page.getByRole('alertdialog').getByRole('alert')).toContainText(/large|size/);
  await confirm(page, 'Cancel');
  await expect(button(page, 'Go on with this party')).toBeVisible();
  expect(await client.listSaves(table.id)).toEqual(saves);
});
