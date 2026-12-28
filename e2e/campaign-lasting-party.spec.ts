import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { BXAPI_URL, REPO_ROOT } from './support/env';
import { expect, test } from './support/fixtures';
import { openGame, startGameWithNoReferee } from './support/game';
import { partyActions } from './support/map';
import { HAS_BUILD, NO_BUILD } from './support/own-server';
import { serverEnv, spawnServer, stopProcess } from './support/server';
import { ADVENTURES } from './support/table';

test.skip(!HAS_BUILD, NO_BUILD);
const port = Number(process.env.E2E_HOST_KEY_PORT ?? 8685);
const origin = `http://127.0.0.1:${port}`;
const barrow = 'The Barrow of the Forgotten King';

// The priory roof falls when the party enters. The characters in town survive.
function fallingBell(dir: string) {
  const file = 'the-drowned-bell.json';
  const doc = JSON.parse(readFileSync(resolve(REPO_ROOT, 'adventures', file), 'utf8')) as {
    payload: { triggers: unknown[] };
  };
  doc.payload.triggers.push({
    id: 'falling-roof',
    when: { pattern_type: 'dungeon_entered', dungeon_id: 'priory' },
    consequences: [{ command_type: 'damage_member', character_id: '@party', amount: 1000 }],
    narrative: { journal: 'The roof of the priory falls.' },
  });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, file), JSON.stringify(doc));
}

let pid: number | undefined;
let dir: string;
test.beforeAll(async () => {
  dir = test.info().outputPath('server');
  const samples = join(dir, 'adventures');
  fallingBell(samples);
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
    await import('./apps/server/src/main.ts');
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

test('two friends leave the barrow, return to the Bell and carry on with a survivor', async ({ crew }) => {
  const cy = await crew.person('Cy', { origin, viewport: { width: 1440, height: 900 } });
  const ben = await crew.person('Ben', { origin, viewport: { width: 390, height: 844 } });
  const { page, client } = cy;
  const { tableId, game } = await startGameWithNoReferee({ starter: cy, friends: [ben], grid: 'default' });
  const survivor = game.view.party[1];
  if (!survivor) throw Error('The party needs two characters.');
  await client.setSeat(tableId, survivor.id, cy.id);
  await client.setSeat(tableId, game.view.party[0]?.id ?? '', ben.id);
  for (const actor of [cy, ben]) await openGame(actor.page, tableId);
  const menu = async (label: string) => {
    await page.getByRole('button', { name: 'Game menu' }).click();
    await page.getByRole('menuitem', { name: label, exact: true }).click();
  };
  const vote = async (name: string) => {
    await ben.page
      .getByRole('group', { name: /Asked by Cy/ })
      .getByRole('button', { name, exact: true })
      .click();
  };
  const dialog = page.getByRole('dialog');
  const between = async () => {
    for (const actor of [cy, ben])
      await expect(actor.page.getByRole('heading', { name: 'Between adventures' })).toBeVisible();
  };
  const capture = async (name: string) => {
    for (const actor of [cy, ben]) {
      const width = actor.page.viewportSize()?.width;
      await actor.page.screenshot({ path: test.info().outputPath(`${name}-${width}.png`), fullPage: true });
      expect(await actor.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
  };

  const captureChoice = async (name: string) => {
    const original = page.viewportSize();
    if (!original) throw Error('Missing viewport.');
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.screenshot({ path: test.info().outputPath(`${name}-${width}.png`) });
    }
    await page.setViewportSize(original);
  };

  await client.createSave(tableId, 'At the ferry');
  await menu('Leave adventure');
  await page.getByRole('button', { name: 'Begin ' + barrow }).click();
  await dialog.getByRole('button', { name: 'Go on' }).click();
  await vote('Go on');
  await expect(page.getByRole('heading', { name: new RegExp(barrow) })).toBeVisible();
  await menu('Adventures');
  await expect(page.getByRole('button', { name: 'Resume The Drowned Bell' })).toBeVisible();
  await expect(page).toHaveURL(origin + '/tables/' + tableId + '/adventures');
  await captureChoice('next');
  await page.getByRole('button', { name: 'Leave adventure' }).click();
  await expect(dialog).toContainText('The party leaves ' + barrow);
  await dialog.getByRole('button', { name: 'Go on' }).click();
  await vote('Go on');
  await between();
  await capture('between');
  await page.getByRole('button', { name: survivor.name, exact: true }).click();
  await expect(dialog).toContainText('Equipment');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await menu('Saves');
  await expect(dialog.getByRole('button', { name: 'New game from “At the ferry”' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: /Restore/ })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();

  await page.getByRole('button', { name: 'Resume The Drowned Bell' }).click();
  await expect(ben.page.getByRole('button', { name: 'Resume ' + barrow })).toHaveAccessibleDescription(
    'Cy already asked to resume an adventure.',
  );
  await vote('Resume');
  await expect(page.getByRole('region', { name: 'Story' })).toContainText('resumes the adventure');
  await page.getByRole('button', { name: survivor.name, exact: true }).click();
  await page.getByRole('button', { name: 'More actions for ' + survivor.name }).click();
  await page.getByRole('menuitem', { name: 'Leave in town' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Leave in town' }).click();
  await expect(page.getByRole('list', { name: 'Waiting in town' })).toContainText(survivor.name);
  await partyActions(page).getByRole('button', { name: 'Set out' }).click();
  await dialog.getByRole('button', { name: 'Set out' }).click();
  for (const actor of [cy, ben])
    await expect(actor.page.getByRole('heading', { name: 'The party has fallen' })).toBeVisible();
  await capture('fallen');
  await page.getByRole('button', { name: 'Carry on' }).click();
  const box = dialog.getByRole('checkbox', { name: new RegExp(survivor.name) });
  await expect(box).toBeFocused();
  await captureChoice('carry-on');
  await box.check();
  await expect(dialog).toContainText('The party loses everything it carried');
  await captureChoice('carry-on-chosen');
  await dialog.getByRole('button', { name: 'Carry on' }).click();
  await expect(ben.page.getByRole('group', { name: /Asked by Cy/ })).toContainText(survivor.name);
  await vote('Carry on');
  await between();
  await expect(page.getByText('The party fell in The Drowned Bell.')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Party in marching order' })).toContainText(survivor.name);
  await page.getByRole('button', { name: 'Resume ' + barrow }).click();
  await vote('Resume');
  await expect(partyActions(page).getByRole('button', { name: 'Set out' })).toBeVisible();
  await menu('Saves');
  await dialog.getByLabel('Save label').fill('The survivor');
  await dialog.getByRole('button', { name: 'Save game' }).click();
  await expect(dialog).toContainText(barrow + ', this visit');
  await captureChoice('saves');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  const saved = await client.getGame(tableId);
  await partyActions(page).getByRole('button', { name: 'Set out' }).click();
  await dialog.getByRole('button', { name: 'Set out' }).click();
  await expect(page.getByRole('application', { name: /Dungeon map/ })).toBeVisible();
  await menu('Saves');
  await dialog.getByRole('button', { name: 'Restore The survivor' }).click();
  await ben.page.getByRole('button', { name: 'Agree', exact: true }).click();
  await expect(partyActions(page).getByRole('button', { name: 'Set out' })).toBeVisible();
  const restored = await client.getGame(tableId);
  expect(restored.session_id).not.toEqual(saved.session_id);
  expect(restored.view.party).toEqual(saved.view.party);

  await menu('Saves');
  await dialog.getByRole('button', { name: 'New game from “At the ferry”' }).click();
  await expect(page).not.toHaveURL(origin + '/tables/' + tableId);
  await expect(partyActions(page).getByRole('button', { name: 'Set out' })).toBeVisible();
  expect((await client.getGame(tableId)).session_id).toBe(restored.session_id);
});

test('Start again names the adventure where the party fell for both friends', async ({ crew }) => {
  const cy = await crew.person('Cy', { origin });
  const ben = await crew.person('Ben', { origin });
  const { page } = cy;
  const { tableId } = await startGameWithNoReferee({
    starter: cy,
    friends: [ben],
    adventure: ADVENTURES.barrow,
    grid: 'default',
  });
  for (const actor of [cy, ben]) await openGame(actor.page, tableId);
  await page.getByRole('button', { name: 'Game menu' }).click();
  await page.getByRole('menuitem', { name: 'Leave adventure' }).click();
  await page.getByRole('button', { name: 'Begin The Drowned Bell' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Go on' }).click();
  await ben.page
    .getByRole('group', { name: /Asked by Cy/ })
    .getByRole('button', { name: 'Go on' })
    .click();
  await expect(page.getByRole('heading', { name: /The Drowned Bell/ })).toBeVisible();
  await partyActions(page).getByRole('button', { name: 'Set out' }).click();
  await dialog.getByRole('button', { name: 'Set out' }).click();
  await page.getByRole('button', { name: 'Start again' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'The party' })).toBeVisible();
  const next = new URL(page.url()).pathname;
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Continue The Drowned Bell' })).toHaveAttribute('href', next);
  await expect(ben.page.getByText('Cy starts The Drowned Bell again.')).toBeVisible();
});
