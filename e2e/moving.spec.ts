/**
 * Moving: a walk to a known place and what stops it, **Go to**, and doors, in a game with no referee and at a table with
 * one. The specs play the salt house, a small invented adventure (`support/salt-house.ts`).
 */
import type { Page } from '@playwright/test';
import { expect, test } from './support/fixtures';
import { openGame } from './support/game';
import { doorRow, dungeonMap, expectPartyAt, partyActions, scenePanel } from './support/map';
import { gameInTheSaltHouse, tableInTheSaltHouse } from './support/salt-house';
import { openTable, send } from './support/table';

/** The line beside the actions. */
const line = (page: Page) => page.locator('[data-status-line]');

/** Pixels a square of this small level, which opens at the closest zoom that fits it. */
const SQUARE_PX = 48;

/** Points at a square, by its offset from the party, once the camera is still. */
async function pointAt(page: Page, dx: number, dy: number): Promise<{ x: number; y: number }> {
  const box = await dungeonMap(page).boundingBox();
  if (box === null) throw new Error('The dungeon map is not on screen.');
  const point = { x: box.x + box.width / 2 + dx * SQUARE_PX, y: box.y + box.height / 2 + dy * SQUARE_PX };
  await page.mouse.move(point.x, point.y);
  await page.waitForTimeout(600);
  return point;
}

async function clickSquare(page: Page, dx: number, dy: number): Promise<void> {
  const point = await pointAt(page, dx, dy);
  await page.mouse.click(point.x, point.y);
}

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
  await pointAt(page, 6, 0);
  await expect(line(page)).toHaveText('Walk here.');
  await expect(page.locator('[data-way-dot]')).toHaveCount(6);
  await clickSquare(page, 6, 0);
  await expect(line(page).getByRole('button', { name: 'Stop' })).toBeVisible();
  await expectPartyAt(page, 6, 1);
  await expect(line(page).getByRole('button', { name: 'Stop' })).toHaveCount(0);

  // The door opens and the party stays, and the next press goes in.
  await pointAt(page, 1, 0);
  await expect(line(page)).toHaveText('Open the door.');
  await clickSquare(page, 1, 0);
  await expect(line(page)).toHaveText('Step through.');
  await expectPartyAt(page, 6, 1);

  // The door swings shut behind a walk, which goes on. The way back ends in front of the door, because the party has
  // never been past it.
  await goTo(page, 'The long hall');
  await expect(line(page)).toContainText('Walking to the long hall.');
  await expectPartyAt(page, 2, 1);
  await clickSquare(page, 6, 0);
  await expectPartyAt(page, 6, 1);

  // The first look at the room stops a walk through it.
  await step(page, 'ArrowUp');
  await expect
    .poll(async () => (await wren.client.getGame(tableId)).view.explored[0]?.edges['7,1:west']?.door_open)
    .toBe(true);
  await clickSquare(page, 2, 0);
  await expectPartyAt(page, 7, 1);
  await expect(scenePanel(page).getByRole('heading', { name: '2. Brine room' })).toBeVisible();
  await expect(line(page).getByRole('button', { name: 'Stop' })).toHaveCount(0);
  await page.waitForTimeout(700);
  await expectPartyAt(page, 7, 1);

  // The party has been through the door now, so a walk goes through it.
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
  // A menu that is still closing takes the next key.
  await expect(page.getByRole('menuitem')).toHaveCount(0);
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

test("a friend's screen follows a walk and says whose it is, and an act of the friend ends it", async ({
  crew,
}) => {
  const wren = await crew.person('Wren');
  const bo = await crew.person('Bo');
  const { tableId, game } = await gameInTheSaltHouse({ starter: wren, friends: [bo] });
  // Bo needs a character to act for the party.
  await wren.client.setSeat(tableId, game.view.party[0]?.id ?? '', bo.id);
  await openGame(wren.page, tableId);
  await openGame(bo.page, tableId);
  await clickSquare(wren.page, 6, 0);
  await expect(line(wren.page).getByRole('button', { name: 'Stop' })).toBeVisible();
  await expect(line(bo.page)).toContainText('Wren is walking the party');
  // Esc ends only a person's own walk.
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
  // The sentence says what Bo did when the story has it already.
  await expect(line(wren.page)).toHaveText(/^Bo (moved the party|acted) first\.$/);
  const { position } = (await wren.client.getGame(tableId)).view.location;
  expect(position?.[0]).toBeGreaterThan(0);
});

test('at a table with a referee the caller walks, a door takes two inputs, and another player gets no walk', async ({
  crew,
}) => {
  const ruth = await crew.person('Ruth');
  const sam = await crew.person('Sam');
  const pim = await crew.person('Pim');
  const { path, tableId } = await tableInTheSaltHouse({ referee: ruth, caller: sam, player: pim });
  const { page } = sam;
  await openTable(page, path);
  await openTable(pim.page, path);
  await expectPartyAt(page, 0, 1);

  // Pim may not move the party, so a click on a far square does nothing.
  await clickSquare(pim.page, 6, 0);
  await expect(partyActions(pim.page).getByRole('button', { name: 'Go to' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await expect(line(pim.page)).toHaveText('');
  await expectPartyAt(page, 0, 1);

  await pointAt(page, 6, 0);
  await expect(line(page)).toHaveText('Walk here.');
  await clickSquare(page, 6, 0);
  await expect(line(page).getByRole('button', { name: 'Stop' })).toBeVisible();
  await expectPartyAt(page, 6, 1);
  await step(page, 'ArrowUp');
  await expect(doorRow(scenePanel(page), 'east', 'open')).toBeVisible();
  await expectPartyAt(page, 6, 1);
  await clickSquare(page, 1, 0);
  await expectPartyAt(page, 7, 1);

  // The referee turns the party around, and the walk ends.
  crew.allowIssues(/409/);
  await goTo(page, 'The way back to town');
  await expect(line(page)).toContainText('Walking to the way back to town.');
  await expect
    .poll(async () => {
      const game = await ruth.client.getGame(tableId);
      const result = await ruth.client
        .sendCommand(tableId, { command_type: 'turn_party', facing: 'south' }, game.revision)
        .catch(() => null);
      return result?.accepted ?? false;
    })
    .toBe(true);
  await expect(line(page)).toHaveText('The game changed before you acted.');
  const { position } = (await sam.client.getGame(tableId)).view.location;
  expect(position?.[0]).toBeGreaterThan(0);
});
