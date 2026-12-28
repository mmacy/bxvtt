import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fightOn } from './support/combat';
import { BXAPI_URL, REPO_ROOT } from './support/env';
import { expect, test } from './support/fixtures';
import { openGame, startGameWithNoReferee } from './support/game';
import { partyActions } from './support/map';
import { HAS_BUILD, NO_BUILD } from './support/own-server';
import { serverEnv, spawnServer, stopProcess } from './support/server';
import { ADVENTURES, send } from './support/table';

test.skip(!HAS_BUILD, NO_BUILD);
const port = Number(process.env.E2E_HOST_KEY_PORT ?? 8683);
const origin = `http://127.0.0.1:${port}`;
let pid: number | undefined;
let dir: string;
test.beforeAll(async () => {
  dir = test.info().outputPath('server');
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
      BXVTT_ADVENTURES_DIR: resolve(REPO_ROOT, 'adventures'),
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

const toll = 'The Toll at Crookback Bridge';
const ram = 'The Second Ram';

test('a party on the Kingsway changes adventures on the road and carries on after a fall', async ({
  crew,
}) => {
  const player = await crew.person('Cy', { origin, reducedMotion: 'reduce' });
  const { page, client } = player;
  const { tableId, game } = await startGameWithNoReferee({
    starter: player,
    adventure: ADVENTURES.toll,
    partySeed: 41,
    seed: 7,
  });
  const [east, west] = game.view.party;
  if (!west || !east) throw Error('The party needs two characters to wait in town.');

  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const dialog = page.getByRole('dialog');
  const place = page.locator('[data-hex-block]');
  const menu = async (name: string) => {
    await button('Game menu').click();
    await page.getByRole('menuitem', { name, exact: true }).click();
  };
  const leaveInTown = async (name: string) => {
    await button(name).click();
    await button('More actions for ' + name).click();
    await page.getByRole('menuitem', { name: 'Leave in town' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Leave in town' }).click();
    await expect(page.getByRole('list', { name: 'Waiting in town' })).toContainText(name);
  };
  const leave = async () => {
    await menu('Adventures');
    await button('Leave adventure').click();
    await dialog.getByRole('button', { name: 'Go on' }).click();
    await expect(page.getByRole('heading', { name: 'Between adventures' })).toBeVisible();
  };
  // Only a visit from Between adventures accepts a seed. The first change in town needs no dice.
  const resume = async (name: string, seed: number) => {
    await page.route(
      '**/campaign/visits',
      async (route) => {
        const body = route.request().postDataJSON() as Record<string, unknown>;
        await route.continue({ postData: JSON.stringify({ ...body, seed }) });
      },
      { times: 1 },
    );
    await button('Resume ' + name).click();
    await expect(page.getByRole('heading', { name: new RegExp(name + '$'), level: 1 })).toBeVisible();
  };
  const march = async (...steps: ('northeast' | 'northwest' | 'southeast' | 'southwest' | 'camp')[]) => {
    for (const step of steps) {
      await send(
        client,
        tableId,
        step === 'camp'
          ? { command_type: 'rest', kind: 'night' }
          : { command_type: 'travel', direction: step },
      );
    }
  };

  await openGame(page, tableId);
  await test.step('The Second Ram begins in Wethercote, where the party left the Toll', async () => {
    await leaveInTown(west.name);
    await menu('Leave adventure');
    await button('Begin ' + ram).click();
    await expect(dialog).not.toContainText('starts over');
    await dialog.getByRole('button', { name: 'Go on' }).click();
    await expect(page.getByRole('heading', { name: ram, level: 1 })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Wethercote', exact: true })).toBeVisible();
  });

  await test.step('the party resumes the Toll outside the town gates', async () => {
    await partyActions(page).getByRole('button', { name: 'Set out' }).click();
    await dialog.getByRole('button', { name: 'Set out' }).click();
    await expect(place).toContainText('Wethercote');
    await leave();
    await resume(toll, 7);
    await expect(place).toContainText('Wethercote');
    await expect(place.getByRole('button', { name: 'Enter town' })).toBeVisible();
  });

  const bridge = place.getByRole('button', { name: 'Enter Crookback Bridge' });
  await test.step('the bridge stays on the map but the party can only enter it in the Toll', async () => {
    // The party camps partway across the fell to avoid the ambush at the Gibbet.
    await march('southeast', 'northeast', 'northeast', 'camp', 'northeast', 'southeast');
    await expect(bridge).toBeVisible();
    await leave();
    await resume(ram, 2);
    await expect(place).toContainText('Crookback Bridge');
    await expect(place.getByRole('button', { name: /^Enter/ })).toHaveCount(0);
    await page.getByRole('application', { name: 'Map of The Kingsway' }).press('Enter');
    await expect(dialog).toContainText('Party here');
    // The named place and the dungeon have the same name.
    await expect(dialog.getByText('Crookback Bridge', { exact: true })).toHaveCount(2);
    await page.keyboard.press('Escape');
  });

  await test.step('a character in Wethercote cannot rejoin the party in Staddon', async () => {
    await march('southeast', 'camp', 'southeast');
    await button('Enter town').click();
    await expect(page.getByRole('heading', { name: 'Staddon', exact: true })).toBeVisible();
    await button('Bring back ' + west.name).click();
    await expect(page.getByRole('list', { name: 'Waiting in town' })).toContainText(
      west.name + ' is in Wethercote.',
    );
    await leaveInTown(east.name);
  });

  await test.step('after the ambush, only characters in the same town can carry on together', async () => {
    await leave();
    await resume(toll, 5);
    await send(client, tableId, { command_type: 'set_out' });
    await march('northwest', 'southwest');
    expect((await fightOn(player, tableId)).mode).toBe('game_over');
    await button('Carry on').click();
    const survivor = (town: string, name: string) =>
      dialog.getByRole('group', { name: town }).getByRole('checkbox', { name: new RegExp(name) });
    await survivor('Staddon', east.name).check();
    await survivor('Wethercote', west.name).check();
    await expect(dialog).toContainText('Those characters are in different towns.');
    const carry = dialog.getByRole('button', { name: 'Carry on' });
    await expect(carry).toBeDisabled();
    await survivor('Wethercote', west.name).uncheck();
    await carry.click();
  });

  await test.step('the survivor earns XP in The Second Ram for treasure from the bridge', async () => {
    await resume(toll, 11);
    await send(client, tableId, { command_type: 'set_out' });
    await march('northwest');
    await bridge.click();
    await expect(page.getByRole('application', { name: /Dungeon map/ })).toBeVisible();

    // Take the goat path to the shingle beach and fight the crab spider for the drowned pedlar's pack.
    await send(client, tableId, { command_type: 'move_party', direction: 'west' });
    await send(client, tableId, { command_type: 'move_party', direction: 'south' });
    await send(client, tableId, { command_type: 'use_stairs' });
    await send(client, tableId, { command_type: 'engage_battle' });
    const loot = await fightOn(player, tableId);
    expect(loot.mode).toBe('exploring');
    const [pack] = loot.view.features_here;
    if (!pack) throw Error('The pack is missing from the beach.');
    await send(client, tableId, { command_type: 'take_treasure', feature_id: pack });
    await send(client, tableId, { command_type: 'use_stairs' });
    await send(client, tableId, { command_type: 'move_party', direction: 'north' });
    await send(client, tableId, { command_type: 'move_party', direction: 'east' });
    await send(client, tableId, { command_type: 'leave_dungeon' });
    await expect(place).toContainText('Crookback Bridge');

    await leave();
    await resume(ram, 2);
    await march('southeast');
    await button('Enter town').click();
    await expect(page.getByRole('region', { name: 'Story' })).toContainText('30 XP from treasure');
  });
});
