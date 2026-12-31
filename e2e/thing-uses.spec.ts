/**
 * The uses of the things in a room, in The Reed Landing: one use on a button, several in a menu, the price of each, who
 * does it, and the same controls beside calm creatures and hostile ones. By mouse, by keyboard, and at 390 by 844.
 */
import type { Page } from '@playwright/test';
import { describeViolations, seriousViolations } from './support/a11y';
import { SCREENS_DIR } from './support/env';
import { expect, test } from './support/fixtures';
import { force, gameOnTheJetty, openGame, reedLanding } from './support/game';
import { dungeonMap, openScene, scenePanel } from './support/map';
import { enterDungeon, openTable, send, setupTable } from './support/table';

const PHONE = { viewport: { width: 390, height: 844 } };

/** The row of the thing whose description contains some words. */
const row = (page: Page, words: string) => scenePanel(page).getByRole('listitem').filter({ hasText: words });

/** The board's last use, whose words are longer than a menu is wide. */
const LONG_USE =
  'Cut the names of the whole party into the last clear space on the board, 2 gp, 5 sp, and a torch';

/** Expects every word of the board's last use to be inside its item. */
async function readsWhole(page: Page): Promise<void> {
  const label = page.getByRole('menuitem', { name: LONG_USE }).getByText(LONG_USE);
  await label.scrollIntoViewIfNeeded();
  await expect(label).toBeInViewport({ ratio: 1 });
  expect(await label.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
}

/** The line beside the party's actions. */
const line = (page: Page) => page.locator('[data-status-line]');

test('each use of a thing has its price and its answer, and a use that appears is marked', async ({
  crew,
}) => {
  const wren = await crew.person('Wren');
  const { page } = wren;
  const { tableId } = await gameOnTheJetty({ starter: wren });
  await openGame(page, tableId);
  await openScene(page);

  await row(page, 'green bell').getByRole('button', { name: 'Ring the bell' }).click();
  await expect(line(page)).toHaveText('The note goes out over the reeds.');

  const ferryman = row(page, 'ferryman').getByRole('button', { name: 'Use' });
  await expect(ferryman).toHaveAccessibleDescription(/A ferryman leans on his pole\./);
  expect(describeViolations(await seriousViolations(page, test.info(), 'the uses of a thing'))).toEqual([]);
  await ferryman.click();
  const items = page.getByRole('menuitem');
  await expect(items).toHaveText([
    'Ask about the river',
    'Pay the toll, 2 gp and 5 sp',
    /^Buy the ferry, 900,000 gp/,
  ]);
  await expect(items.nth(2)).toHaveAttribute('aria-disabled', 'true');
  await expect(items.nth(2)).toHaveAccessibleDescription('He laughs at the purse.');
  await page.screenshot({ path: `${SCREENS_DIR}/uses-menu.png` });
  await items.nth(1).click();
  await expect(line(page)).toHaveText('He bites the coin.');

  // The toll is paid, so the ferryman offers another use, which has the mark until the next input and in the menu.
  await expect(row(page, 'ferryman').getByText('New', { exact: true })).toBeVisible();
  await ferryman.click();
  await expect(items).toHaveText(['Ask about the river', /^Board the ferry/, /^Buy the ferry/]);
  await expect(items.nth(1)).toHaveAccessibleDescription('New');
  await items.nth(1).click();
  await expect(line(page)).toHaveText('The deck tips under the party.');
  await expect(row(page, 'ferryman').getByText('New', { exact: true })).toHaveCount(0);

  await row(page, 'heron').getByRole('button', { name: 'Use' }).click();
  await expect(items).toHaveText([
    'Light the lamp, a torch',
    'Leave an offering, 5 gp and 2 torches',
    /^Gild the heron, 800,000 gp/,
  ]);
  await expect(items.nth(2)).toHaveAccessibleDescription("The party doesn't have 800,000 gp.");
  await items.nth(1).click();
  await expect(line(page)).toHaveText('The coins drop out of sight.');
});

test('a friend sees the goods and coin an offering takes before they agree', async ({ crew }) => {
  const ana = await crew.person('Ana');
  const ben = await crew.person('Ben', PHONE);
  const { tableId, game } = await gameOnTheJetty({ starter: ana, friends: [ben] });
  const [payer] = game.view.party;
  if (payer === undefined) throw new Error('The party is empty.');
  await ana.client.setSeat(tableId, payer.id, ben.id);
  for (const { page } of [ana, ben]) await openGame(page, tableId);
  await openScene(ana.page);
  await row(ana.page, 'heron').getByRole('button', { name: 'Use' }).click();
  await ana.page.getByRole('menuitem', { name: /Leave an offering/ }).click();
  const card = ben.page.getByRole('group', { name: /Ana wants to leave an offering/ });
  await expect(card).toContainText(`${payer.name} pays 5 gp and 2 torches.`);
  await expect(card.getByRole('button', { name: /^Pay/ })).toBeInViewport();
  await card.getByRole('button', { name: /^Pay/ }).click();
  await expect(line(ana.page)).toHaveText('The coins drop out of sight.');
  await expect(card).toHaveCount(0);
});

test('a use asks who does it only while the answers of the members differ, by keyboard', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const { page } = wren;
  const started = await gameOnTheJetty({ starter: wren });
  const [first, second] = started.game.view.party;
  if (first === undefined || second === undefined) throw new Error('The party is too small.');
  await force(wren, started, [
    { command_type: 'set_member_condition', character_id: first.id, condition: 'asleep' },
  ]);
  await openGame(page, started.tableId);
  await openScene(page);

  // A thing with one use opens the list itself.
  const bell = row(page, 'green bell').getByRole('button', { name: 'Ring the bell' });
  await bell.focus();
  await page.keyboard.press('Enter');
  const menu = page.getByRole('menu', { name: 'Ring the bell' });
  await expect(menu.getByText('Choose who does this')).toBeVisible();
  const members = menu.getByRole('menuitem');
  await expect(members.first()).toHaveText(second.name);
  await expect(members.last()).toHaveAttribute('aria-disabled', 'true');
  await expect(members.last()).toHaveAccessibleName(first.name);
  await expect(members.last()).toHaveAccessibleDescription(/\S/);
  await page.keyboard.press('Escape');
  await expect(bell).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(members.first()).toBeFocused();
  const sent = page.waitForRequest('**/game/commands');
  await page.keyboard.press('Enter');
  expect((await sent).postDataJSON()).toMatchObject({
    command: {
      command_type: 'use_feature',
      use_id: expect.stringMatching(/^use:/),
      character_id: second.id,
    },
  });
  await expect(line(page)).toHaveText('The note goes out over the reeds.');
  await expect(dungeonMap(page)).toBeFocused();

  // A thing with several opens the list beside the use.
  await row(page, 'ferryman').getByRole('button', { name: 'Use' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem', { name: 'Ask about the river' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('menuitem', { name: second.name })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(line(page)).toHaveText('He says the water is low.');
  await expect(dungeonMap(page)).toBeFocused();
});

test('ten uses, a long label, and two things alike each work', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const { page } = wren;
  const { tableId } = await gameOnTheJetty({ starter: wren });
  await openGame(page, tableId);
  await openScene(page);
  await row(page, 'nine pilots').getByRole('button', { name: 'Use' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem')).toHaveCount(10);
  await page.keyboard.press('End');
  await expect(page.getByRole('menuitem', { name: LONG_USE })).toBeFocused();
  await readsWhole(page);
  await page.screenshot({ path: `${SCREENS_DIR}/uses-ten.png` });
  await page.keyboard.press('Enter');
  await expect(line(page)).toHaveText('The names join the others.');

  for (const side of ['south', 'north']) {
    await row(page, `the ${side} edge`).getByRole('button', { name: 'Loose the line' }).click();
    await expect(line(page)).toHaveText(`The ${side} line falls slack.`);
    await expect(dungeonMap(page)).toBeFocused();
  }
});

test('on a phone the menu, the list of members, and the reasons fit the screen', async ({ crew }) => {
  const wren = await crew.person('Wren', PHONE);
  const { page } = wren;
  const started = await gameOnTheJetty({ starter: wren });
  const [first, second] = started.game.view.party;
  await force(wren, started, [
    { command_type: 'set_member_condition', character_id: first?.id, condition: 'asleep' },
  ]);
  await openGame(page, started.tableId);
  await openScene(page);
  // The list is longer than the card has room for, and the card settles on one layout.
  const tops = await row(page, 'green bell').evaluate(async (element) => {
    const seen: number[] = [];
    for (let frame = 0; frame < 60; frame += 1) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      if (frame >= 30) seen.push(Math.round(element.getBoundingClientRect().top));
    }
    return [...new Set(seen)];
  });
  expect(tops).toHaveLength(1);
  await row(page, 'ferryman').getByRole('button', { name: 'Use' }).click();
  await page.getByRole('menuitem', { name: 'Pay the toll, 2 gp and 5 sp' }).click();
  const member = page.getByRole('menuitem', { name: second?.name ?? '' });
  await expect(member).toBeVisible();
  for (const menu of await page.getByRole('menu').all()) {
    const box = await menu.boundingBox();
    expect(box?.x).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390);
  }
  await page.screenshot({ path: `${SCREENS_DIR}/uses-phone.png` });
  await member.click();
  await expect(line(page)).toHaveText('He bites the coin.');
  // The new use asks who does it, and still has its mark.
  await row(page, 'ferryman').getByRole('button', { name: 'Use' }).click();
  await expect(page.getByRole('menuitem', { name: 'Board the ferry' })).toHaveAccessibleDescription('New');
  await page.keyboard.press('Escape');
  await row(page, 'nine pilots').getByRole('button', { name: 'Use' }).click();
  await readsWhole(page);
  await page.screenshot({ path: `${SCREENS_DIR}/uses-ten-phone.png` });
});

test('calm creatures leave a thing its use, and hostile ones turn its button off', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const { page, client } = wren;
  const { tableId } = await gameOnTheJetty({ starter: wren });
  await send(client, tableId, { command_type: 'move_party', direction: 'east' });
  await openGame(page, tableId);
  await expect(page.getByRole('region', { name: 'Encounter' })).toBeVisible();
  await row(page, 'winch').getByRole('button', { name: 'Turn the winch' }).click();
  await expect(
    page.getByRole('region', { name: 'Story' }).getByText('The cradle comes up empty.'),
  ).toBeVisible();
  await page.screenshot({ path: `${SCREENS_DIR}/uses-calm.png` });

  await send(client, tableId, { command_type: 'part_ways' });
  await send(client, tableId, { command_type: 'move_party', direction: 'east' });
  const tank = row(page, 'eel tank').getByRole('button', { name: 'Use' });
  await expect(tank).toHaveAttribute('aria-disabled', 'true');
  await expect(tank).toHaveAccessibleDescription(/The goblins are here\./);
  await page.screenshot({ path: `${SCREENS_DIR}/uses-hostile.png` });
});

test("a friend's member isn't on the list, and their refusal isn't a reason to ask", async ({ crew }) => {
  const ana = await crew.person('Ana');
  const ben = await crew.person('Ben');
  const started = await gameOnTheJetty({ starter: ana, friends: [ben] });
  const { tableId } = started;
  const [first, second, third] = started.game.view.party;
  if (first === undefined || second === undefined || third === undefined)
    throw new Error('The party is too small.');
  for (const member of started.game.view.party)
    await ana.client.setSeat(tableId, member.id, member.id === first.id ? ben.id : ana.id);
  await force(ana, started, [
    { command_type: 'set_member_condition', character_id: first.id, condition: 'asleep' },
  ]);
  for (const { page } of [ana, ben]) {
    await openGame(page, tableId);
    await openScene(page);
  }
  // Ana's members can all do it, so the button does it.
  await row(ana.page, 'green bell').getByRole('button', { name: 'Ring the bell' }).click();
  await expect(line(ana.page)).toHaveText('The note goes out over the reeds.');
  await expect(ana.page.getByRole('menu')).toHaveCount(0);
  await expect(
    ben.page.getByRole('region', { name: 'Story' }).getByText('The note goes out over the reeds.'),
  ).toHaveCount(1);
  // Ben's only member can't, and the party still can.
  await row(ben.page, 'green bell').getByRole('button', { name: 'Ring the bell' }).click();
  await expect(line(ben.page)).toHaveText('The note goes out over the reeds.');
  // With another of Ana's members asleep, her list has her own members and not Ben's.
  await force(ana, started, [
    { command_type: 'set_member_condition', character_id: second.id, condition: 'asleep' },
  ]);
  await expect(row(ana.page, 'green bell').getByRole('button', { name: 'Ring the bell' })).toHaveAttribute(
    'aria-haspopup',
    'menu',
  );
  await row(ana.page, 'green bell').getByRole('button', { name: 'Ring the bell' }).click();
  const members = ana.page.getByRole('menuitem');
  await expect(members.last()).toHaveAccessibleName(second.name);
  await expect(members.filter({ hasText: third.name })).toHaveCount(1);
  await expect(members.filter({ hasText: first.name })).toHaveCount(0);
});

test('at a table with a referee the caller and the referee have the same row, and another player reads why not', async ({
  crew,
}) => {
  const ruth = await crew.person('Ruth');
  const sam = await crew.person('Sam');
  const kim = await crew.person('Kim');
  const setup = await setupTable({
    name: 'Landing',
    referee: ruth,
    players: [sam, kim],
    party: [
      { owner: sam, name: 'Flarg', classId: 'fighter' },
      { owner: kim, name: 'Tinks', classId: 'thief' },
    ],
    start: false,
  });
  const tableId = setup.table.id;
  await ruth.client.updateTable(tableId, {
    settings: { party_control: 'caller', caller_user_id: sam.id },
  });
  const listing = await ruth.client.uploadAdventure(tableId, reedLanding());
  await ruth.client.startGame(tableId, { adventure_id: listing.id, seed: 7 });
  await enterDungeon(sam.client, tableId, 'landing');
  await send(sam.client, tableId, { command_type: 'move_party', direction: 'east' });
  for (const { page } of [sam, kim]) {
    await openTable(page, setup.path);
    await openScene(page);
    await row(page, 'ferryman').getByRole('button', { name: 'Use' }).click();
  }
  const ask = kim.page.getByRole('menuitem', { name: 'Ask about the river' });
  await expect(ask).toHaveAttribute('aria-disabled', 'true');
  await expect(ask).toHaveAccessibleDescription('Sam is the caller.');
  // One reason keeps every use from Kim, so the menu says it once.
  await expect(kim.page.getByRole('menu').getByText('Sam is the caller.')).toHaveCount(1);
  await sam.page.getByRole('menuitem', { name: 'Ask about the river' }).click();
  await expect(
    sam.page.getByRole('region', { name: 'Story' }).getByText('He says the water is low.'),
  ).toBeVisible();
  await openTable(ruth.page, setup.path);
  await openScene(ruth.page);
  await row(ruth.page, 'ferryman').getByRole('button', { name: 'Use' }).click();
  await ruth.page.getByRole('menuitem', { name: 'Pay the toll, 2 gp and 5 sp' }).click();
  await expect(sam.page.getByRole('region', { name: 'Story' }).getByText('He bites the coin.')).toBeVisible();
});
