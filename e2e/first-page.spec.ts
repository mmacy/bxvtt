/**
 * The first page and the adventures: what a new visitor reads, adding an adventure from a file, rolling a dungeon, and
 * starting a game with no referee. The page of a person who comes back shows a game in each phase.
 */
import type { Page } from '@playwright/test';
import { adventureFile, REEDS_DUNGEON } from './support/adventure';
import { describeViolations, seriousViolations } from './support/a11y';
import { expect, test } from './support/fixtures';

const REEDS = 'The Lantern in the Reeds';
const HEADLINE = 'Play a B/X adventure tonight.';

/** Chooses a file in the file picker that **Add an adventure** opens. */
async function addFile(page: Page, text: string, name = 'reeds.json'): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Add an adventure' }).click();
  await (await chooser).setFiles({ name, mimeType: 'application/json', buffer: Buffer.from(text) });
}

/** The user that the browser has stored, or `null`. */
const identity = (page: Page) => page.evaluate(() => localStorage.getItem('bxvtt.identity'));

test.describe('a new visitor', () => {
  test('reads the adventures with no profile, and Play starts a game with one that has no name', async ({
    crew,
  }) => {
    const { page } = await crew.person('Visitor', { signedIn: false });
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: HEADLINE })).toBeVisible();
    await page.getByRole('link', { name: 'The Drowned Bell' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'The Drowned Bell' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Why go' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Hollin Ferry' })).toBeVisible();
    await expect(page.getByText('Included with bxvtt.')).toBeVisible();
    await page.reload();
    await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
    expect(await identity(page)).toBeNull();

    await page.getByRole('button', { name: 'Play' }).click();
    await expect(page).toHaveURL(/\/tables\/tbl_/);
    expect(JSON.parse((await identity(page)) ?? '{}')).toMatchObject({ user: { name: '' } });

    // The game is on the first page, and the adventure offers to go on with it.
    await page.goto('/');
    const card = page.getByRole('article', { name: 'The Drowned Bell' });
    await expect(card.getByText('Not started')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Your profile' })).toBeVisible();
    await page.getByRole('link', { name: 'The Drowned Bell', exact: true }).click();
    await expect(page.getByRole('link', { name: 'Continue', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'New game' })).toBeVisible();
  });

  test('opens a return link without its secret in a request, the address, or the history', async ({
    crew,
  }) => {
    const { page } = await crew.person('Visitor', { signedIn: false });
    const asked: string[] = [];
    page.on('request', (request) => asked.push(`${request.url()} ${request.postData() ?? ''}`));
    const ana = await crew.person('Ana');
    const { secret } = await ana.client.createReturnLink();
    await page.goto('/');
    const field = page.getByRole('textbox', { name: 'Link' });
    await page.getByRole('button', { name: 'Open', exact: true }).click();
    await expect(page.getByText('Paste an invite link or a return link.')).toBeVisible();
    await field.fill('https://example.com/');
    await field.press('Enter');
    await expect(page.getByText("That isn't an invite link or a return link.")).toBeVisible();
    await field.fill(`https://old.example/return#${secret}`);
    await field.press('Enter');
    await expect(page).toHaveURL(/\/return$/);
    await expect(page.getByRole('link', { name: 'Home' })).toBeVisible();
    // A link that the browser itself opens has the secret after the #, and the page takes it out.
    await page.goto(`/return#${secret}`);
    await expect(page).toHaveURL(/\/return$/);
    expect(
      await page.evaluate(() => JSON.stringify([history.state, { ...localStorage }, { ...sessionStorage }])),
    ).not.toContain(secret);
    expect(asked.filter((request) => request.includes(secret))).toEqual([]);
  });
});

test.describe('adding an adventure', () => {
  test('a good file opens on its page and stays on the first page until it is removed', async ({ crew }) => {
    const { page } = await crew.person('Visitor', { signedIn: false });
    await page.goto('/');
    await addFile(page, adventureFile({ a_field_of_my_own: 1 }));
    await expect(page.getByText(`${REEDS} is in your adventures.`).first()).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: REEDS })).toBeVisible();
    await expect(page.getByText(/^You added this on /)).toBeVisible();
    await expect(page.getByText('The game ignores 1 field in this file.')).toBeVisible();

    await page.getByRole('link', { name: 'Adventures' }).click();
    await expect(page.getByRole('link', { name: REEDS })).toBeVisible();
    await expect(page.getByText('Added', { exact: true })).toBeVisible();

    await addFile(page, adventureFile({ a_field_of_my_own: 1 }));
    await expect(page.getByText('You already have this adventure.').first()).toBeVisible();

    await page.getByRole('button', { name: `More actions for ${REEDS}` }).click();
    await page.getByRole('menuitem', { name: 'Remove adventure' }).click();
    const confirm = page.getByRole('alertdialog', { name: `Remove ${REEDS}?` });
    await expect(confirm).toContainText('Games you already started from it go on, and their saves stay.');
    await confirm.getByRole('button', { name: 'Remove' }).click();
    await expect(page.getByRole('heading', { level: 1, name: HEADLINE })).toBeVisible();
    await expect(page.getByRole('link', { name: REEDS })).toHaveCount(0);
  });

  test('each refusal says what is wrong with the file', async ({ crew }) => {
    // The browser logs each refused request.
    crew.allowIssues(/4\d\d/);
    const { page } = await crew.person('Visitor', { signedIn: false });
    await page.goto('/');

    // The browser finds the first three by itself, so nothing is sent and there is still no profile.
    await addFile(page, adventureFile().slice(0, 200));
    await expect(page.getByText('This file is damaged or incomplete')).toBeVisible();
    await expect(page.getByText('Get a new copy and try again.')).toBeVisible();
    await page.getByRole('button', { name: 'Close' }).click();
    await expect(page.getByText('This file is damaged or incomplete')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Add an adventure' })).toBeFocused();
    await addFile(page, '["a list"]');
    await expect(page.getByText("This file isn't an adventure.")).toBeVisible();
    await addFile(page, `{"kind":"adventure","payload":"${'x'.repeat(8 * 1024 * 1024)}"}`);
    await expect(page.getByText("This file is larger than 8 MB, so it can't be added.")).toBeVisible();
    expect(await identity(page)).toBeNull();

    await addFile(page, '{"kind":"character"}');
    await expect(page.getByText("This file isn't an adventure.")).toBeVisible();
    await addFile(page, adventureFile({ dungeons: [] }));
    await expect(page.getByText("This adventure can't be played")).toBeVisible();
    await expect(page.getByText('It has 1 problem. Ask its author for a corrected copy.')).toBeVisible();
    await expect(page.getByText('To see each problem, add the file at a table you referee.')).toBeVisible();
    const newer = JSON.stringify({ ...JSON.parse(adventureFile()), schema_version: 999 });
    await addFile(page, newer, 'tomorrow.json');
    await expect(
      page.getByText(
        'tomorrow.json was made for a newer version of the game service. Ask the server host to update the game service.',
      ),
    ).toBeVisible();
  });

  test('a person who has as many as the server keeps is told to remove one', async ({ crew }) => {
    crew.allowIssues(/403|Forbidden/);
    const ana = await crew.person('Ana');
    for (let n = 1; n <= 20; n += 1)
      await ana.client.addPlayableAdventure(JSON.parse(adventureFile({ name: `Reeds ${n}` })));
    await ana.page.goto('/');
    await addFile(ana.page, adventureFile());
    await expect(
      ana.page.getByText("You can't keep more adventures. Remove one to add another."),
    ).toBeVisible();
  });
});

test('a visitor rolls a dungeon and learns nothing about its rooms', async ({ crew }) => {
  const { page } = await crew.person('Visitor', { signedIn: false });
  await page.goto('/');
  await page.getByRole('button', { name: 'Roll a dungeon' }).click();
  const dialog = page.getByRole('dialog', { name: 'Roll a dungeon' });
  await dialog.getByRole('textbox', { name: /^Town/ }).fill('Sallow End');
  await dialog.getByRole('textbox', { name: 'Name' }).fill('Under the Reeds');
  await dialog.getByRole('button', { name: 'Show more' }).click();
  await expect(dialog.getByRole('radio')).toHaveText(['Small', 'Medium', 'Large']);
  await expect(dialog.getByText(/rooms?\b/)).toHaveCount(0);
  await dialog.getByRole('combobox', { name: 'Setting' }).click();
  await expect(page.getByRole('option')).not.toHaveCount(1);
  await page.getByRole('option', { name: 'Random' }).click();
  expect(await identity(page)).toBeNull();
  await dialog.getByRole('button', { name: 'Roll', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Under the Reeds' })).toBeVisible();
  await expect(page.getByText(/^You rolled this on /)).toBeVisible();
  await page.getByRole('link', { name: 'Adventures' }).click();
  await expect(page.getByText('Rolled', { exact: true })).toBeVisible();
});

test('a person who comes back finds a game in each phase', async ({ crew }, testInfo) => {
  const ana = await crew.person('Ana');
  const ben = await crew.person('Ben');
  const { client, page } = ana;
  const { adventure } = await client.addPlayableAdventure(JSON.parse(adventureFile()));
  const begin = async (adventure_id: string, dungeon_id?: string) => {
    const game = await client.createTable({ kind: 'no_referee', adventure_id });
    await client.rollParty(game.id);
    await client.startGame(game.id, { adventure_id });
    if (dungeon_id !== undefined)
      await client.sendCommand(game.id, { command_type: 'enter_dungeon', dungeon_id });
    return game;
  };
  const won = await begin(adventure.id, REEDS_DUNGEON);
  await client.sendCommand(won.id, { command_type: 'move_party', direction: 'east' });
  await client.createTable({ kind: 'no_referee', adventure_id: 'builtin-barrow' });
  await begin(adventure.id);
  // The server notes when a game was played to the second, so the last one is played in a later second.
  await page.waitForTimeout(1100);
  const bell = await begin('sample:the-drowned-bell', 'priory');
  await ben.client.joinTable(bell.invite_code);

  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Your games' })).toBeVisible();
  const unfinished = page.getByRole('region', { name: 'Your games' });
  const newest = unfinished.getByRole('article', { name: 'The Drowned Bell' });
  await expect(newest.getByText('Exploring')).toBeVisible();
  await expect(newest.getByText("The priory on Corvane's Holm")).toBeVisible();
  await expect(newest.getByText(/^Day 1, /)).toBeVisible();
  await expect(newest.getByText('With Ben')).toBeVisible();
  await expect(newest.getByRole('list', { name: 'Party' }).getByRole('listitem')).not.toHaveCount(0);
  await expect(unfinished.getByText('In town')).toBeVisible();
  await expect(unfinished.getByText('Not started')).toBeVisible();
  const finished = page.getByRole('region', { name: 'Finished games' });
  await expect(finished.getByText('Won')).toBeVisible();
  expect(describeViolations(await seriousViolations(page, testInfo, 'home-games'))).toEqual([]);

  // Ana started it, so she deletes it, and it goes from the list.
  await newest.getByRole('button', { name: 'More actions for The Drowned Bell' }).click();
  await page.getByRole('menuitem', { name: 'Delete game' }).click();
  const confirm = page.getByRole('alertdialog', { name: 'Delete this game?' });
  await expect(confirm).toContainText('This deletes the game for everyone');
  await confirm.getByRole('button', { name: 'Delete game' }).click();
  await expect(page.getByRole('article', { name: 'The Drowned Bell' })).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
