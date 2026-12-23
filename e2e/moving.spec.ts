/**
 * Moving in a game with no referee: a walk to a known place and what stops it, **Go to**, and doors. The specs play the
 * salt house, a small invented adventure (`support/salt-house.ts`).
 */
import type { Page } from '@playwright/test';
import { expect, test } from './support/fixtures';
import { openGame } from './support/game';
import { clickSquare, dungeonMap, expectPartyAt, partyActions, scenePanel, squarePoint } from './support/map';
import { gameInTheSaltHouse } from './support/salt-house';
import { send } from './support/table';

/** The line beside the actions. */
const line = (page: Page) => page.locator('[data-status-line]');

async function step(page: Page, key: string): Promise<void> {
  await dungeonMap(page).focus();
  await page.keyboard.press(key);
}

async function goTo(page: Page, place: string): Promise<void> {
  await partyActions(page).getByRole('button', { name: 'Go to' }).click();
  await page.getByRole('menuitem', { name: place, exact: true }).click();
}

test('one person walks to a known square, and a new door and a new room each stop the walk', async ({
  crew,
}) => {
  const wren = await crew.person('Wren');
  const { tableId } = await gameInTheSaltHouse({ starter: wren });
  const { page } = wren;
  await openGame(page, tableId);
  await expectPartyAt(page, 0, 1);

  // The hint and the dots show the way before the click, and go with the pointer.
  const far = await squarePoint(page, 6, 0);
  await page.mouse.move(far.x, far.y);
  await expect(line(page)).toHaveText('Walk here.');
  await expect(page.locator('[data-way-dot]')).toHaveCount(6);
  await clickSquare(page, 6, 0);
  await expect(line(page).getByRole('button', { name: 'Stop' })).toBeVisible();
  await expectPartyAt(page, 6, 1);
  await expect(line(page).getByRole('button', { name: 'Stop' })).toHaveCount(0);

  // The door opens and the party stays, and the next press goes in.
  const door = await squarePoint(page, 1, 0);
  await page.mouse.move(door.x, door.y);
  await expect(line(page)).toHaveText('Open the door.');
  await clickSquare(page, 1, 0);
  await expect(line(page)).toHaveText('Step through.');
  await expectPartyAt(page, 6, 1);
  await send(wren.client, tableId, { command_type: 'close_door', direction: 'east' });

  // A walk back to the hall and out again stops in front of the door, because the party was never past it.
  await goTo(page, 'The long hall');
  await expect(line(page)).toContainText('Walking to the long hall.');
  await expectPartyAt(page, 2, 1);
  await clickSquare(page, 6, 0);
  await expectPartyAt(page, 6, 1);

  // Going in is a step of its own, and the first look at the room stops a walk through it.
  await step(page, 'ArrowUp');
  await expect(line(page)).toHaveText('');
  await step(page, 'ArrowLeft');
  await goTo(page, 'The long hall');
  await expectPartyAt(page, 2, 1);
  await clickSquare(page, 6, 0);
  await expectPartyAt(page, 7, 1);
  await expect(scenePanel(page).getByRole('heading', { name: '2. Brine room' })).toBeVisible();
  await page.waitForTimeout(700);
  await expectPartyAt(page, 7, 1);

  // The party has been through the door now, so a walk opens it and goes on.
  await send(wren.client, tableId, { command_type: 'close_door', direction: 'west' });
  await goTo(page, 'The long hall');
  await expectPartyAt(page, 2, 1);
});

test('Stop, Esc, and another act each end a walk where the party stands', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const { tableId } = await gameInTheSaltHouse({ starter: wren });
  const { page } = wren;
  await openGame(page, tableId);
  const column = async () => (await wren.client.getGame(tableId)).view.location.position?.[0] ?? -1;
  const settled = async () => {
    await expect(line(page).getByRole('button', { name: 'Stop' })).toHaveCount(0);
    await page.waitForTimeout(600);
    const at = await column();
    await page.waitForTimeout(600);
    expect(await column()).toBe(at);
    return at;
  };
  await clickSquare(page, 6, 0);
  await line(page).getByRole('button', { name: 'Stop' }).click();
  const first = await settled();
  expect(first).toBeLessThan(6);

  await clickSquare(page, 6 - first, 0);
  await page.keyboard.press('Escape');
  const second = await settled();
  expect(second).toBeLessThan(6);

  await clickSquare(page, 6 - second, 0);
  await page.keyboard.press('ArrowLeft');
  expect(await settled()).toBeLessThanOrEqual(6);
});

test('Shift+R walks to the way out and stops, and a second press returns to town', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const { tableId } = await gameInTheSaltHouse({ starter: wren });
  const { page } = wren;
  for (let steps = 0; steps < 5; steps += 1)
    await send(wren.client, tableId, { command_type: 'move_party', direction: 'east' });
  await openGame(page, tableId);
  await expectPartyAt(page, 5, 1);
  await page.keyboard.press('g');
  await expect(page.getByRole('menuitem')).toHaveText([
    'The long hall',
    'The stairs down',
    'The way back to town',
  ]);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Shift+R');
  await expect(line(page)).toContainText('Walking to the way back to town.');
  await expectPartyAt(page, 0, 1);
  await expect(line(page).getByRole('button', { name: 'Stop' })).toHaveCount(0);
  expect((await wren.client.getGame(tableId)).view.location.kind).toBe('dungeon');
  await page.keyboard.press('Shift+R');
  await expect.poll(async () => (await wren.client.getGame(tableId)).view.location.kind).toBe('town');
});

test('a stuck and a locked door get a mark for everyone that a reload keeps', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const bo = await crew.person('Bo');
  const { tableId } = await gameInTheSaltHouse({ starter: wren, friends: [bo] });
  const { page } = wren;
  for (let steps = 0; steps < 4; steps += 1)
    await send(wren.client, tableId, { command_type: 'move_party', direction: 'east' });
  await openGame(page, tableId);
  await openGame(bo.page, tableId);
  await clickSquare(page, 0, -1);
  await expect(line(page)).toHaveText('The door is stuck.');
  await expectPartyAt(page, 4, 1);
  for (const person of [page, bo.page]) {
    await expect(scenePanel(person).getByText('Stuck door to the north')).toBeAttached();
    await expect(scenePanel(person).getByText('Stuck', { exact: true })).toBeVisible();
  }
  await clickSquare(page, 1, 0);
  await expectPartyAt(page, 5, 1);
  await clickSquare(page, 0, 1);
  await expect(line(page)).toHaveText('The door is locked.');
  await page.reload();
  await expect(scenePanel(page).getByText('Locked door to the south')).toBeAttached();
  await expect(scenePanel(page).getByText('Locked', { exact: true })).toBeVisible();
});

test("a friend's screen follows a walk, has no Stop for it, and an act of the friend ends it", async ({
  crew,
}) => {
  const wren = await crew.person('Wren');
  const bo = await crew.person('Bo');
  const { tableId } = await gameInTheSaltHouse({ starter: wren, friends: [bo] });
  await openGame(wren.page, tableId);
  await openGame(bo.page, tableId);
  await clickSquare(wren.page, 6, 0);
  await expect(line(wren.page).getByRole('button', { name: 'Stop' })).toBeVisible();
  await expect(line(bo.page).getByRole('button', { name: 'Stop' })).toHaveCount(0);
  await bo.page.keyboard.press('Escape');
  await expectPartyAt(bo.page, 6, 1);
  await expectPartyAt(wren.page, 6, 1);

  // The browser logs the refused step of the walk that Bo ends.
  crew.allowIssues(/409/);
  await goTo(wren.page, 'The way back to town');
  await expect(line(wren.page)).toContainText('Walking to the way back to town.');
  await expect
    .poll(async () => {
      const game = await bo.client.getGame(tableId);
      const result = await bo.client
        .sendCommand(tableId, { command_type: 'turn_party', facing: 'south' }, game.revision)
        .catch(() => null);
      return result?.accepted ?? false;
    })
    .toBe(true);
  await expect(line(wren.page)).toHaveText('Bo acted first.');
  const { position } = (await wren.client.getGame(tableId)).view.location;
  expect(position?.[0]).toBeGreaterThan(0);
});
