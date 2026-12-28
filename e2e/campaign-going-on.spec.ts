import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { BXAPI_URL, REPO_ROOT } from './support/env';
import { expect, test } from './support/fixtures';
import { openGame, reedLanding, startGameWithNoReferee } from './support/game';
import { partyActions } from './support/map';
import { HAS_BUILD, NO_BUILD } from './support/own-server';
import { serverEnv, spawnServer, stopProcess } from './support/server';

test.skip(!HAS_BUILD, NO_BUILD);
const port = Number(process.env.E2E_HOST_KEY_PORT ?? 8686);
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

test('two friends win the Bell and take their party into the barrow', async ({ crew }) => {
  const cy = await crew.person('Cy', { origin });
  const ben = await crew.person('Ben', { origin });
  const { page, client } = cy;
  await client.addPlayableAdventure(reedLanding());
  const { tableId } = await startGameWithNoReferee({ starter: cy, friends: [ben], grid: 'default' });
  await client.createSave(tableId, 'At the ferry');
  for (const actor of [cy, ben]) await openGame(actor.page, tableId);
  const menu = page.getByRole('button', { name: 'Game menu' });
  await menu.click();
  await page.getByText('Leave adventure', { exact: true }).click();
  await page.getByRole('button', { name: /Begin .*Reed Landing/ }).click();
  await expect(page.getByRole('dialog')).toContainText('Added by Cy');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Go on' }).click();
  const question = ben.page.getByRole('group', { name: /Asked by Cy.*Reed Landing/ });
  await expect(question).toContainText('Added by Cy');
  await question.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('article', { name: 'The Reed Landing' })).toContainText('Ben declines.');

  await page.getByRole('link', { name: 'Back' }).click();
  await partyActions(page).getByRole('button', { name: 'Set out' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Set out' }).click();
  await page.getByRole('button', { name: 'Return to town' }).click();
  const go = page.getByRole('button', { name: 'Go on with this party' });
  await expect(go).toBeVisible();
  const party = async () =>
    (await client.getGame(tableId)).view.party.map(({ name, inventory }) => ({ name, inventory }));
  const before = await party();
  await go.click();
  await page.getByRole('button', { name: 'Begin ' + barrow }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Go on' }).click();
  await expect(page.getByText('Waiting for Ben to agree.')).toBeVisible();
  await ben.page
    .getByRole('group', { name: /Asked by Cy.*Barrow/ })
    .getByRole('button', { name: 'Go on' })
    .click();
  for (const actor of [cy, ben])
    await expect(actor.page.getByRole('heading', { name: new RegExp(barrow) })).toBeVisible();
  expect(await party()).toEqual(before);
  await expect(page.getByRole('region', { name: 'Story' })).toContainText('A plundered barrow');

  await menu.click();
  await page.getByText('Adventures', { exact: true }).click();
  await expect(page.getByRole('article', { name: 'The Drowned Bell' })).toContainText('Won');
  await page.getByRole('button', { name: 'Read the journal of The Drowned Bell' }).click();
  await expect(page.getByRole('dialog')).toContainText('the iron tongue');
});
