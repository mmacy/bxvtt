/**
 * Talking and searching in a game with no referee: they are the order of the member who does it, so a person who wants a
 * friend's character to do either asks, and the friend answers on a card.
 */
import type { Page } from '@playwright/test';
import { describeViolations, seriousViolations } from './support/a11y';
import { combatTable, encounterPanel, walkIntoGuardroom } from './support/combat';
import { expect, test, type Actor, type Crew } from './support/fixtures';
import { gameInThePriory, lightTorchOf, meetTheGoblins, openGame } from './support/game';
import { partyActions } from './support/map';

const PHONE = { width: 390, height: 844 };

const line = (page: Page) => page.locator('[data-status-line]');
/** The card's question, wherever it is on the page. */
const card = (page: Page, text: string | RegExp) => page.getByRole('group', { name: text });

async function expectAccessible(page: Page, label: string): Promise<void> {
  expect(describeViolations(await seriousViolations(page, test.info(), label))).toEqual([]);
}

/** A game in the priory where each friend plays one character, and the first person plays the rest. */
async function together(crew: Crew, names: string[]) {
  const people: Actor[] = [];
  for (const name of names) people.push(await crew.person(name));
  const [ana, ...friends] = people;
  if (ana === undefined) throw new Error('Nobody plays.');
  const { tableId, game } = await gameInThePriory({ starter: ana, friends });
  const members = game.view.party;
  for (const [index, friend] of friends.entries())
    await ana.client.setSeat(tableId, members[index + 1]?.id ?? '', friend.id);
  await lightTorchOf(ana.client, tableId, game);
  for (const { page } of people) await openGame(page, tableId);
  return { tableId, people, members };
}

/** Opens **Search** and the list for secret doors. */
async function openSearch(page: Page) {
  await partyActions(page).getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Search for secret doors' }).click();
}

test('a friend searches when they are asked, says not now, and the person who asked takes it back', async ({
  crew,
}) => {
  const { tableId, people, members } = await together(crew, ['Ana', 'Ben', 'Cy']);
  const [ana, ben, cy] = people as [Actor, Actor, Actor];
  const second = members[1]?.name ?? '';
  const question = `Ana wants ${second} to search for secret doors.`;
  const ask = async () => {
    await openSearch(ana.page);
    await ana.page.getByRole('menuitem', { name: second }).click();
    await expect(line(ana.page)).toContainText('Waiting for Ben to answer.');
  };

  await openSearch(ana.page);
  await expect(ana.page.getByText('Your characters', { exact: true })).toBeVisible();
  await expect(ana.page.getByRole('menuitem', { name: second })).toContainText('Ask Ben');
  await ana.page.keyboard.press('Escape');
  await ana.page.keyboard.press('Escape');

  await ask();
  await expect(card(ben.page, question)).toBeVisible();
  await expectAccessible(ben.page, 'order-question');
  // Nobody else hears of it.
  await expect(cy.page.getByText(question)).toHaveCount(0);
  // The card is there again after a reload.
  await ben.page.reload();
  await card(ben.page, question).getByRole('button', { name: 'Not now' }).click();
  await expect(card(ben.page, question)).toHaveCount(0);
  await expect(ben.page.getByRole('main')).toBeFocused();
  await expect(line(ana.page)).toContainText('Ben said not now.');

  await ask();
  await expect(card(ben.page, question)).toBeVisible();
  await line(ana.page).getByRole('button', { name: 'Cancel' }).click();
  await expect(card(ben.page, question)).toHaveCount(0);
  await expect(line(ana.page)).not.toContainText('Waiting for');

  await ask();
  await card(ben.page, question).getByRole('button', { name: 'Search' }).click();
  await expect(card(ben.page, question)).toHaveCount(0);
  await expect(line(ana.page)).not.toContainText('Waiting for');
  const { entries } = await ana.client.getFeed(tableId, { limit: 5 });
  expect(entries.findLast((entry) => entry.kind === 'game')).toMatchObject({
    command_type: 'search',
    user_id: ben.id,
    actor_id: members[1]?.id,
  });
});

test('a friend talks when they are asked, on a phone, and the question ends when the party goes on', async ({
  crew,
}) => {
  const { tableId, people, members } = await together(crew, ['Ana', 'Ben']);
  const [ana, ben] = people as [Actor, Actor];
  const second = members[1]?.name ?? '';
  const search = `Ana wants ${second} to search for secret doors.`;
  await openSearch(ana.page);
  await ana.page.getByRole('menuitem', { name: second }).click();
  await expect(card(ben.page, search)).toBeVisible();
  // The party walks on, and the question goes without a word.
  await meetTheGoblins(ana.client, tableId);
  await expect(card(ben.page, search)).toHaveCount(0);
  await expect(line(ana.page)).not.toContainText('Waiting for');

  for (const { page } of people) await page.setViewportSize(PHONE);
  const talk = /wants .+ to talk to the goblins?\.$/;
  await encounterPanel(ana.page).getByRole('button', { name: 'Talk' }).click();
  const speakers = ana.page.getByRole('listbox', { name: 'Choose a speaker' });
  await expect(speakers.getByRole('group', { name: 'Your characters' })).toBeVisible();
  const theirs = speakers.getByRole('group', { name: 'Ben' }).getByRole('option');
  await expect(theirs).toContainText('Ask Ben');
  await theirs.click();
  await expect(line(ana.page)).toContainText('Waiting for Ben to answer.');
  await expect(card(ben.page, talk)).toBeVisible();
  await expectAccessible(ben.page, 'order-question-phone');
  await card(ben.page, talk).getByRole('button', { name: 'Talk' }).click();
  await expect(card(ben.page, talk)).toHaveCount(0);
  await expect(line(ana.page)).not.toContainText('Waiting for');
  const { entries } = await ana.client.getFeed(tableId, { limit: 5 });
  expect(entries.findLast((entry) => entry.kind === 'game')).toMatchObject({
    command_type: 'parley',
    user_id: ben.id,
  });
});

test('the question ends when the friend steps away, and then anyone gives the order', async ({ crew }) => {
  const { people, members } = await together(crew, ['Ana', 'Ben']);
  const [ana, ben] = people as [Actor, Actor];
  const second = members[1]?.name ?? '';
  await openSearch(ana.page);
  await ana.page.getByRole('menuitem', { name: second }).click();
  await expect(card(ben.page, /to search for secret doors\.$/)).toBeVisible();
  await ben.page.getByRole('button', { name: 'Friends', exact: true }).click();
  await ben.page.getByRole('dialog', { name: 'Friends' }).getByRole('button', { name: 'Step away' }).click();
  await expect(card(ben.page, /to search for secret doors\.$/)).toHaveCount(0);
  await expect(line(ana.page)).not.toContainText('Waiting for');
  await openSearch(ana.page);
  await expect(ana.page.getByRole('menuitem', { name: second })).toBeVisible();
  await expect(ana.page.getByText('Ask Ben')).toHaveCount(0);
});

test('the question ends when the person who asked leaves', async ({ crew }) => {
  const { tableId, people, members } = await together(crew, ['Ana', 'Ben', 'Cy']);
  const [, ben, cy] = people as [Actor, Actor, Actor];
  const second = members[1]?.name ?? '';
  await openSearch(cy.page);
  await cy.page.getByRole('menuitem', { name: second }).click();
  await expect(card(ben.page, `Cy wants ${second} to search for secret doors.`)).toBeVisible();
  await cy.client.leaveTable(tableId);
  await expect(card(ben.page, /to search for/)).toHaveCount(0);
});

test('a person alone is never told to ask', async ({ crew }) => {
  const { tableId, people } = await together(crew, ['Ana']);
  const [ana] = people as [Actor];
  await openSearch(ana.page);
  await expect(ana.page.getByRole('menuitem').first()).toBeVisible();
  await expect(ana.page.getByText(/^Ask /)).toHaveCount(0);
  await expect(ana.page.getByText('Your characters', { exact: true })).toHaveCount(0);
  await ana.page.keyboard.press('Escape');
  await ana.page.keyboard.press('Escape');
  await meetTheGoblins(ana.client, tableId);
  await encounterPanel(ana.page).getByRole('button', { name: 'Talk' }).click();
  const speakers = ana.page.getByRole('listbox', { name: 'Choose a speaker' });
  await expect(speakers.getByRole('option').first()).toBeVisible();
  await expect(speakers.getByRole('group')).toHaveCount(0);
  await expect(ana.page.getByText(/^Ask /)).toHaveCount(0);
});

test('at a table with a referee, the caller has anyone talk', async ({ crew }) => {
  const table = await combatTable(crew);
  const { sam } = table;
  await walkIntoGuardroom(sam.client, table.tableId);
  await sam.page.goto(table.path);
  await encounterPanel(sam.page).getByRole('button', { name: 'Talk' }).click();
  const speakers = sam.page.getByRole('listbox', { name: 'Choose a speaker' });
  await expect(speakers.getByRole('option').first()).toBeVisible();
  await expect(speakers.getByRole('group')).toHaveCount(0);
  await expect(sam.page.getByText(/^Ask /)).toHaveCount(0);
});
