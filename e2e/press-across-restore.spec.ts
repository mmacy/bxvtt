/**
 * What reaches the restored game of an act that began in the game before it: a press that a player still holds, and a
 * request that is still on its way. Neither does anything there, and the next act works.
 */
import type { Page } from '@playwright/test';
import { combatTable } from './support/combat';
import { expect, test, type Crew } from './support/fixtures';
import { openTable } from './support/table';

test.describe.configure({ mode: 'parallel' });

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

/**
 * A party on the priory's entrance and a save of it. The player's page has seen that save restored once already, so another
 * restore of it changes nothing that the page shows.
 */
async function atTheEntrance(crew: Crew, viewport = DESKTOP) {
  const { ruth, sam, tableId, path } = await combatTable(crew);
  const { page } = sam;
  const save = await ruth.client.createSave(tableId, 'At the entrance');
  await page.setViewportSize(viewport);
  const arrived: string[] = [];
  page.on('websocket', (socket) =>
    socket.on('framereceived', ({ payload }) => arrived.push(payload.toString())),
  );
  const restore = async () => {
    const { session_id } = await ruth.client.restoreSave(tableId, save.id);
    await expect
      .poll(() => arrived.some((frame) => frame.includes(session_id)), { intervals: [20] })
      .toBe(true);
    // Two frames later the page has drawn the restored game.
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
  };
  await openTable(page, path);
  await restore();
  let commands = 0;
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/game/commands')) commands += 1;
  });
  /** How many commands the player's page has sent, once a click that follows a press has had the time to send one. */
  const sent = async () => {
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 300)));
    return commands;
  };
  const game = () => ruth.client.getGame(tableId);
  return { ruth, page, tableId, path, restore, game, sent };
}

type Entrance = Awaited<ReturnType<typeof atTheEntrance>>;

/** Presses **Return to town** as anyone would, and expects it to be the first act in the restored game. */
async function returnToTown({ page, game, sent }: Entrance): Promise<void> {
  expect(await sent()).toBe(0);
  expect(await game()).toMatchObject({ mode: 'exploring', revision: 0 });
  await page.getByRole('button', { name: 'Return to town' }).click();
  await expect.poll(async () => (await game()).mode).toBe('town');
  expect((await game()).revision).toBe(1);
}

test('a mouse button held across a restore clicks nothing', async ({ crew }) => {
  const table = await atTheEntrance(crew);
  const { page, restore } = table;
  await page.getByRole('button', { name: 'Return to town' }).hover();
  await page.mouse.down();
  await restore();
  await page.mouse.up();
  await returnToTown(table);
});

test('Space held across a restore clicks nothing', async ({ crew }) => {
  const table = await atTheEntrance(crew);
  const { page, restore } = table;
  const button = page.getByRole('button', { name: 'Return to town' });
  await button.focus();
  await page.keyboard.down('Space');
  await restore();
  await expect(button).toBeFocused();
  await page.keyboard.up('Space');
  await returnToTown(table);
});

test('Space held through another tab and a restore clicks nothing as it repeats', async ({ crew }) => {
  const table = await atTheEntrance(crew);
  const { page, restore } = table;
  const button = page.getByRole('button', { name: 'Return to town' });
  await button.focus();
  await page.keyboard.down('Space');
  // Playwright keeps the focus on every page, whichever tab is in front, so the page hears of the other tab this way.
  await page.evaluate(() => window.dispatchEvent(new FocusEvent('blur')));
  await restore();
  await page.evaluate(() => window.dispatchEvent(new FocusEvent('focus')));
  await expect(button).toBeFocused();
  // The key is still down, so each of these is a repeat.
  await page.keyboard.down('Space');
  await page.keyboard.down('Space');
  await page.keyboard.up('Space');
  await returnToTown(table);
});

/** Opens the marching order for changes, and returns the button that moves Flarg back from the front. */
async function moveFlarg(page: Page) {
  if (page.viewportSize()?.width === PHONE.width)
    await page.getByRole('button', { name: /^Open (table )?panels$/ }).click();
  await page.getByRole('tab', { name: 'Party' }).click();
  await page.getByRole('button', { name: 'Change order' }).click();
  return page.getByRole('button', { name: 'Move Flarg back' });
}

const front = async ({ game }: Entrance) => {
  const { view, revision } = await game();
  return { first: view.party[0]?.name, revision };
};

test('Enter held across a restore repeats nothing', async ({ crew }) => {
  const table = await atTheEntrance(crew);
  const { page, restore, sent } = table;
  const back = await moveFlarg(page);
  await back.focus();
  // The first press is for the game that the player sees, and it moves Flarg there.
  await page.keyboard.down('Enter');
  await expect.poll(() => front(table)).toEqual({ first: 'Tinks', revision: 1 });
  await restore();
  await expect(back).toBeFocused();
  for (let repeat = 0; repeat < 3; repeat += 1) await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  expect(await sent()).toBe(1);
  expect(await front(table)).toEqual({ first: 'Flarg', revision: 0 });
  await page.keyboard.press('Enter');
  await expect.poll(() => front(table)).toEqual({ first: 'Tinks', revision: 1 });
});

test('a finger held across a restore on a phone taps nothing', async ({ crew }) => {
  const table = await atTheEntrance(crew, PHONE);
  const { page, restore, sent } = table;
  const back = await moveFlarg(page);
  const box = await back.boundingBox();
  if (box === null) throw new Error('The button is off the screen.');
  const finger = await page.context().newCDPSession(page);
  await finger.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  const touch = (type: 'touchStart' | 'touchEnd') =>
    finger.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
    });
  await touch('touchStart');
  await restore();
  await touch('touchEnd');
  expect(await sent()).toBe(0);
  expect(await front(table)).toEqual({ first: 'Flarg', revision: 0 });
  await touch('touchStart');
  await touch('touchEnd');
  await expect.poll(() => front(table)).toEqual({ first: 'Tinks', revision: 1 });
});

test('a return to the lobby that arrives after a restore ends nothing', async ({ crew }) => {
  crew.allowIssues(/409/);
  const { ruth, tableId, path, restore, game } = await atTheEntrance(crew);
  const { page } = ruth;
  await openTable(page, path);
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(`**/api/tables/${tableId}/game?*`, async (route) => {
    await held;
    await route.continue();
  });
  await page.getByRole('button', { name: 'Table menu' }).click();
  await page.getByRole('menuitem', { name: 'Return to lobby' }).click();
  const sent = page.waitForRequest((request) => request.method() === 'DELETE');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Return to lobby' }).click();
  await sent;
  await restore();
  const { session_id } = await game();
  const answer = page.waitForResponse((response) => response.request().method() === 'DELETE');
  release();
  expect((await answer).status()).toBe(409);
  expect(await game()).toMatchObject({ session_id, revision: 0 });
});
