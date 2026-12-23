/**
 * What a game with friends says of each person: the invite page on a phone, the name and the avatar of someone who came
 * back or who chose a name late, who is in the top bar, and what a friend tried when the story is out of sight.
 */
import type { Page } from '@playwright/test';
import { expect, test, type Actor, type Crew } from './support/fixtures';
import { gameInThePriory, openGame, startGameWithNoReferee } from './support/game';
import { openMapMenu } from './support/map';
import { gameInTheSaltHouse } from './support/salt-house';
import { enterDungeon, send } from './support/table';

const PHONE = { width: 390, height: 844 };

/** The line beside the party's actions. */
const line = (page: Page) => page.locator('[data-status-line]');
const story = (page: Page) => page.getByRole('region', { name: 'Story' });
/** The avatars in the top bar. */
const people = (page: Page, count: number) => page.getByRole('group', { name: `${count} in the game` });

/** Brings a person back from a new browser through a friend who has the game open. */
async function comeBack(crew: Crew, inviteCode: string, name: string, friend: Actor): Promise<Actor> {
  const again = await crew.person(`${name} in a new browser`, { signedIn: false });
  await again.page.goto(`/join/${inviteCode}`);
  await again.page.getByRole('button', { name: "I'm already in" }).click();
  await again.page.getByRole('button', { name: `Come back as ${name}` }).click();
  await friend.page.getByRole('button', { name: `Let ${name} in` }).click();
  await expect(again.page).toHaveURL(/\/tables\//, { timeout: 15_000 });
  return again;
}

test('a person who came back through a friend keeps their name on what they did', async ({ crew }) => {
  const ana = await crew.person('Ana');
  const ben = await crew.person('Ben');
  const { tableId, inviteCode, game } = await gameInThePriory({ starter: ana, friends: [ben] });
  await ana.client.setSeat(tableId, game.view.party[1]?.id ?? '', ben.id);
  await send(ben.client, tableId, { command_type: 'move_party', direction: 'north' });
  await ben.client.postFeed(tableId, { text: 'Mind the third step.' });
  await ben.client.createAnnotation(tableId, {
    kind: 'pin',
    dungeon_id: 'priory',
    level_number: 1,
    x: 13.5,
    y: 23.5,
    text: 'Loose step',
  });
  await openGame(ana.page, tableId);
  const back = await comeBack(crew, inviteCode, 'Ben', ana);
  await expect(story(ana.page).getByText('Ana let Ben back in.')).toBeVisible();
  for (const { page } of [ana, back]) {
    await expect(story(page).getByText('Mind the third step.')).toBeVisible();
    await expect(story(page).getByText('Ben joined the game.')).toBeVisible();
    await expect(story(page).getByRole('article', { name: /^Ben Move the party/ })).toBeVisible();
    await expect(page.getByText(/former member/i)).toHaveCount(0);
  }
  // The pin is still Ben's to remove, and nobody else's.
  for (const { page } of [ana, back]) {
    await (await openMapMenu(page)).getByRole('menuitem', { name: 'Pins' }).click();
    const pins = page.getByRole('region', { name: 'Pins on this level' });
    await expect(pins).toContainText('Ben');
    await pins.getByRole('button', { name: 'Open pin 1' }).click();
    const pin = page.getByRole('dialog', { name: 'Pin 1' });
    await expect(pin).toContainText('Placed by Ben.');
    const remove = pin.getByRole('button', { name: 'Remove pin' });
    if (page === ana.page) {
      await expect(remove).toHaveCount(0);
      await pin.getByRole('button', { name: 'Close' }).first().click();
    } else await remove.click();
    await expect(pin).toHaveCount(0);
  }
  await expect
    .poll(
      async () =>
        (await ana.client.getAnnotations(tableId, { dungeon_id: 'priory', level_number: 1 })).items.length,
    )
    .toBe(0);
  // Someone who left for good has no name there.
  await back.client.setToken(await tokenOf(back.page));
  await back.client.leaveTable(tableId);
  await expect(story(ana.page).getByText('A former member joined the game.')).toBeVisible();
});

/** The token that a page's browser keeps. */
async function tokenOf(page: Page): Promise<string> {
  return page.evaluate(
    () => (JSON.parse(localStorage.getItem('bxvtt.identity') ?? '{}') as { token: string }).token,
  );
}

test('the top bar shows everyone who fits, also after a friend joins', async ({ crew }) => {
  const ana = await crew.person('Ana');
  const ben = await crew.person('Ben');
  const cy = await crew.person('Cy');
  const { tableId, inviteCode } = await gameInThePriory({ starter: ana, friends: [ben] });
  await openGame(ana.page, tableId);
  await expect(people(ana.page, 2)).toBeVisible();
  await cy.client.joinTable(inviteCode);
  await openGame(cy.page, tableId);
  await openGame(ben.page, tableId);
  for (const { page } of [ana, ben, cy]) {
    for (const name of ['Ana', 'Ben', 'Cy'])
      await expect(people(page, 3).getByRole('img', { name })).toBeVisible();
    await expect(people(page, 3).getByText(/^\+/)).toHaveCount(0);
  }
  await ben.client.setAway(tableId, true);
  await expect(people(ana.page, 3).getByRole('img', { name: 'Ben, away' })).toBeVisible();
});

test('a phone shows the way into a game first, and a new friend is in the first room with three inputs', async ({
  crew,
}) => {
  const ana = await crew.person('Ana');
  const dee = await crew.person('Dee', { signedIn: false, viewport: PHONE });
  const table = await ana.client.createTable({
    kind: 'no_referee',
    adventure_id: 'sample:the-drowned-bell',
  });
  await ana.client.rollParty(table.id, { seed: 41, count: 5 });
  await dee.page.goto(`/join/${table.invite_code}`);
  const name = dee.page.getByRole('textbox', { name: 'Your name' });
  const join = dee.page.getByRole('button', { name: 'Join', exact: true });
  await expect(name).toBeFocused();
  // Nothing scrolled to get there.
  expect(await dee.page.evaluate(() => window.scrollY)).toBe(0);
  await expect(name).toBeInViewport({ ratio: 1 });
  await expect(join).toBeInViewport({ ratio: 1 });
  const hint = await dee.page.getByText('Your friends see this name.').boundingBox();
  const field = await name.boundingBox();
  if (hint === null || field === null) throw new Error('The name has no field or no hint.');
  expect(hint.y - (field.y + field.height)).toBeLessThan(16);

  await dee.page.keyboard.type('Dee');
  await join.click();
  await dee.page.getByRole('button', { name: 'Roll a character' }).click();
  await expect.poll(async () => (await ana.client.getTable(table.id)).roster.length).toBe(6);
  await ana.client.startGame(table.id, { adventure_id: 'sample:the-drowned-bell', seed: 7 });
  await enterDungeon(ana.client, table.id, 'priory');
  await expect(dee.page.getByRole('heading', { name: 'Gatehouse stair' }).first()).toBeVisible();
});

test("a person who chooses a name in the middle of a game has it on their characters' rows", async ({
  crew,
}) => {
  const ana = await crew.person('Ana', { signedIn: false });
  const ben = await crew.person('Ben');
  await ana.context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const { page } = ana;
  // The page connects before the person has a name.
  const connected = new Promise<void>((resolve) => {
    page.on('websocket', (socket) =>
      socket.on('framereceived', ({ payload }) => {
        if (String(payload).includes('"type":"snapshot"')) resolve();
      }),
    );
  });
  await page.goto('/');
  await page.getByRole('link', { name: 'The Drowned Bell' }).click();
  await page.getByRole('button', { name: 'Play' }).click();
  await page.getByRole('button', { name: 'Roll a party' }).click();
  await connected;
  await page.getByRole('button', { name: 'Copy link' }).click();
  await page.getByRole('textbox', { name: 'Your name' }).fill('Ana');
  await page.keyboard.press('Enter');
  const invite = page.getByRole('textbox', { name: 'Invite link' });
  await expect(invite).toHaveValue(/\/join\//);
  await ben.client.joinTable((await invite.inputValue()).split('/join/')[1] ?? '');
  await page.getByRole('button', { name: 'Begin the adventure' }).click();
  // The party's page has a list of the same name.
  await expect(page.getByRole('button', { name: 'Game menu' })).toBeVisible();
  const order = page.getByRole('list', { name: 'Marching order' });
  await expect(order.getByText('You', { exact: true })).toHaveCount(3);
  await expect(order.getByText('A', { exact: true })).toHaveCount(3);
  await expect(order.getByText('?', { exact: true })).toHaveCount(0);
});

test('the line beside the actions tells what a friend tried, gave, and climbed', async ({ crew }) => {
  const ana = await crew.person('Ana');
  const dee = await crew.person('Dee', { viewport: PHONE });
  const { tableId, game } = await gameInTheSaltHouse({ starter: ana, friends: [dee] });
  const [first] = game.view.party;
  if (first === undefined) throw new Error('The party is empty.');
  await openGame(dee.page, tableId);
  await openGame(ana.page, tableId);
  for (let steps = 0; steps < 2; steps += 1)
    await send(ana.client, tableId, { command_type: 'move_party', direction: 'east' });
  await send(ana.client, tableId, { command_type: 'move_party', direction: 'south' });
  await expect(line(dee.page)).toHaveText(/Ana moved the party\.$/);

  await send(ana.client, tableId, { command_type: 'use_stairs' });
  await expect(line(dee.page)).toContainText('cellar');
  await expect(line(dee.page)).not.toContainText('moved the party');
  await send(ana.client, tableId, { command_type: 'use_stairs' }).catch(() => undefined);

  await ana.client.setSeat(tableId, first.id, dee.id);
  await expect(line(dee.page)).toHaveText(new RegExp(`Ana gave ${first.name} to Dee\\.$`));
  await expect(line(ana.page)).toHaveText('');
});

test('a phone says that a friend tried a stuck door', async ({ crew }) => {
  const ana = await crew.person('Ana');
  const dee = await crew.person('Dee', { viewport: PHONE });
  const { tableId } = await gameInTheSaltHouse({ starter: ana, friends: [dee] });
  await openGame(dee.page, tableId);
  await openGame(ana.page, tableId);
  for (let steps = 0; steps < 4; steps += 1)
    await send(ana.client, tableId, { command_type: 'move_party', direction: 'east' });
  await expect(line(dee.page)).toHaveText(/Ana moved the party\.$/);
  const refused = await ana.client.sendCommand(tableId, { command_type: 'open_door', direction: 'north' });
  expect(refused.accepted).toBe(false);
  await expect(line(dee.page)).toHaveText(/Ana tried to open a door\. The door is stuck\.$/);
});

test('removing a friend with no character says nothing of characters', async ({ crew }) => {
  const ana = await crew.person('Ana');
  const cy = await crew.person('Cy');
  const { tableId } = await startGameWithNoReferee({ starter: ana, friends: [cy] });
  await openGame(ana.page, tableId);
  await ana.page.getByRole('button', { name: 'Friends', exact: true }).click();
  await ana.page.getByRole('button', { name: 'More actions for Cy' }).click();
  await ana.page.getByRole('menuitem', { name: 'Remove from game' }).click();
  const question = ana.page.getByRole('alertdialog', { name: 'Remove Cy from the game?' });
  await expect(question).toContainText('The current invite link stops working.');
  await expect(question).not.toContainText('characters');
});
