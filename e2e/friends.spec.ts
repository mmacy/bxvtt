/**
 * Friends in a game with no referee: who plays whom, what a friend does, stepping away and standing in, a friend who joins
 * a running game with no character, giving a character, removing a person, and two acts at once.
 */
import type { Locator, Page } from '@playwright/test';
import { describeViolations, seriousViolations } from './support/a11y';
import { expect, test, type Actor } from './support/fixtures';
import { force, gameAtTheMarket, gameInThePriory, openGame, startGameWithNoReferee } from './support/game';
import { enterDungeon, send } from './support/table';

const PHONE = { width: 390, height: 844 };

/** The line beside the party's actions. */
function line(page: Page | Locator) {
  return page.locator('[data-status-line]');
}

/** Opens the list of the people in the game. */
async function openFriends(page: Page) {
  await page.getByRole('button', { name: 'Friends', exact: true }).click();
  const list = page.getByRole('dialog', { name: 'Friends' });
  await expect(list).toBeVisible();
  return list;
}

/** A game in the priory where the first person starts and the second plays the party's second character. */
async function together(ana: Actor, ben: Actor) {
  // The second character of this party has gold to give.
  const { tableId, game } = await gameInThePriory({ starter: ana, friends: [ben], partySeed: 45 });
  const [first, second] = game.view.party;
  if (first === undefined || second === undefined) throw new Error('The party is too small.');
  await ana.client.setSeat(tableId, second.id, ben.id);
  await openGame(ana.page, tableId);
  await openGame(ben.page, tableId);
  return { tableId, first, second, party: game.view.party };
}

async function expectAccessible(page: Page, label: string): Promise<void> {
  expect(describeViolations(await seriousViolations(page, test.info(), label))).toEqual([]);
}

test('friends see who plays whom, what a friend does, and who acted first', async ({ crew }) => {
  crew.allowIssues(/409/);
  const ana = await crew.person('Ana');
  const ben = await crew.person('Ben');
  const { tableId, second } = await together(ana, ben);

  const people = await openFriends(ana.page);
  await expect(people.getByRole('listitem').filter({ hasText: 'Ben' })).toContainText(second.name);
  await expectAccessible(ana.page, 'friends');
  await ana.page.keyboard.press('Escape');

  // Ben moves the party, and Ana reads it beside the actions.
  await send(ben.client, tableId, { command_type: 'move_party', direction: 'north' });
  await expect(line(ana.page)).toContainText('Ben moved the party.');
  await expect(line(ben.page)).not.toContainText('Ben moved');

  // Ben's next act reaches the server before Ana's, which was sent for the game as it was.
  await ana.page.route('**/game/commands', async (route) => {
    await send(ben.client, tableId, { command_type: 'move_party', direction: 'south' });
    await route.continue();
  });
  await ana.page.getByRole('application').first().focus();
  await ana.page.keyboard.press('ArrowUp');
  await expect(line(ana.page)).toContainText('Ben moved the party first.');
});

test('two friends buy at the same moment, and both read what became of it', async ({ crew }) => {
  const ana = await crew.person('Ana');
  const ben = await crew.person('Ben');
  const started = await startGameWithNoReferee({ starter: ana, friends: [ben] });
  const { tableId, game } = started;
  const [first, second] = game.view.party;
  if (first === undefined || second === undefined) throw new Error('The party is too small.');
  await ana.client.setSeat(tableId, second.id, ben.id);
  // Each buyer has enough for torches, so neither purchase waits for the other's permission.
  await force(ana, started, [
    { command_type: 'grant_coins', character_id: first.id, coins: { gp: 1 } },
    { command_type: 'grant_coins', character_id: second.id, coins: { gp: 1 } },
  ]);
  for (const { page } of [ana, ben]) {
    await openGame(page, tableId);
    await page.getByRole('button', { name: /^Buy at / }).click();
    await page
      .getByRole('button', { name: /^Add .*torch/i })
      .first()
      .click();
  }
  // Ben's purchase reaches the server before Ana's, which was for the game as it was.
  const buy = (page: Page) => page.getByRole('button', { name: /^Buy for / });
  await ana.page.route(
    '**/game/commands',
    async (route) => {
      await buy(ben.page).click();
      await expect(ben.page.getByRole('region', { name: /'s purchase$/ })).toBeVisible();
      await route.continue();
    },
    { times: 1 },
  );
  await buy(ana.page).click();
  await expect(ana.page.getByRole('region', { name: /'s purchase$/ })).toBeVisible();
});

test('a person steps away, a friend stands in, and they hear of it when they come back', async ({ crew }) => {
  const ana = await crew.person('Ana');
  const ben = await crew.person('Ben');
  const { tableId, first, second } = await together(ana, ben);

  const people = await openFriends(ben.page);
  await people.getByRole('button', { name: 'Step away' }).click();
  await expect(
    ben.page.getByText('You stepped away, and your friends can give orders for your characters.'),
  ).toBeVisible();
  await expect(
    ana.page.getByText(`Ben is away. Anyone can give orders for ${second.name}.`).first(),
  ).toBeVisible();
  await expect((await openFriends(ana.page)).getByRole('listitem').filter({ hasText: 'Ben' })).toContainText(
    'Away',
  );
  await ana.page.keyboard.press('Escape');

  // Ana gives an order for Ben's character.
  await send(ana.client, tableId, {
    command_type: 'give_items',
    character_id: second.id,
    recipient_id: first.id,
    item_ids: [],
    coins: { gp: 1 },
  });
  const story = ana.page.getByRole('region', { name: 'Story' });
  await expect(story.getByText(`Ana, for ${second.name}`)).toBeVisible();

  await ben.page.getByRole('button', { name: "I'm back" }).click();
  await expect(
    ben.page
      .getByText(`While you were away, Ana gave orders for ${second.name}. ${second.name} gave away`)
      .first(),
  ).toBeVisible();
  await expect(ben.page.getByRole('button', { name: "I'm back" })).toHaveCount(0);
  await expect(ben.page.getByRole('main')).toBeFocused();
  await expect(story.getByText('Ben is back.')).toBeVisible();
  // The notice about Ben goes with their return, well before it would close on its own.
  const notices = ana.page.getByRole('region', { name: 'Notifications' });
  await expect(notices.getByText(/Ben is away/)).toHaveCount(0, { timeout: 2_000 });
});

test('a friend joins a running game with no character and adds one in town', async ({ crew }) => {
  const ana = await crew.person('Ana');
  const ben = await crew.person('Ben');
  const { tableId, inviteCode, game } = await startGameWithNoReferee({ starter: ana });
  await openGame(ana.page, tableId);
  // Alone, the screen shows nobody.
  await expect(ana.page.getByRole('button', { name: 'Friends', exact: true })).toHaveCount(0);
  await expect(ana.page.getByText('No player')).toHaveCount(0);

  await ana.page.getByRole('button', { name: 'Game menu' }).click();
  await ana.page.getByRole('menuitem', { name: 'Invite friends' }).click();
  const invite = ana.page.getByRole('dialog', { name: 'Invite friends' });
  await expect(invite.getByRole('textbox')).toHaveValue(new RegExp(`/join/${inviteCode}$`));
  await ana.page.keyboard.press('Escape');

  await ben.client.joinTable(inviteCode);
  await openGame(ben.page, tableId);
  await expect(ana.page.getByText('Ben has no character in the party.')).toBeVisible();
  const panel = ben.page;
  const own = panel.getByRole('region', { name: 'Your characters' });
  await expect(own).toContainText('You have no living character in the party.');
  await expectAccessible(ben.page, 'no-character');
  await panel.getByRole('button', { name: 'Add a character' }).click();
  const dialog = panel.getByRole('dialog', { name: 'Add a character' });
  await dialog.getByRole('button', { name: 'Roll ability scores' }).click();
  await expect(dialog.getByRole('group', { name: 'Ability scores' })).toBeFocused();
  await expectAccessible(ben.page, 'new-character');
  // The scores are the party's, so they stay after a reload, and Ana sees them too.
  const scores = () => dialog.getByRole('group', { name: /^(Strength|Charisma) / }).allTextContents();
  const rolled = await scores();
  await panel.reload();
  await panel.getByRole('button', { name: 'Add a character' }).click();
  await expect.poll(scores).toEqual(rolled);
  await ana.page.getByRole('button', { name: 'Add a character' }).click();
  await expect(ana.page.getByRole('dialog').getByRole('button', { name: 'Roll again' })).toBeVisible();
  await ana.page.keyboard.press('Escape');
  await dialog.getByRole('textbox', { name: 'Name' }).fill('Una');
  await dialog.getByRole('radio', { name: 'Fighter' }).click();
  await dialog.getByRole('radio', { name: 'Neutral' }).click();
  await dialog.getByRole('button', { name: 'Add to party' }).click();
  await expect(panel.getByRole('button', { name: 'Una', exact: true })).toBeFocused();
  await expect(own).toHaveCount(0);
  await expect(ana.page.getByText('Ben has no character in the party.')).toHaveCount(0);
  const now = await ben.client.getGame(tableId);
  expect(now.view.party).toHaveLength(game.view.party.length + 1);
  expect(now.seats.filter((seat) => seat.user_id === ben.id)).toHaveLength(1);
});

test('a late press at the temple, or in a sheet on a phone, says in sight whose act came first', async ({
  crew,
}) => {
  crew.allowIssues(/409/);
  const ana = await crew.person('Ana');
  const ben = await crew.person('Ben');
  const started = await startGameWithNoReferee({ starter: ana, friends: [ben] });
  const { tableId, game } = started;
  const [first, second] = game.view.party;
  if (first === undefined || second === undefined) throw new Error('The party is too small.');
  const character_id = first.id;
  await ana.client.setSeat(tableId, second.id, ben.id);
  await force(ana, started, [
    { command_type: 'grant_coins', character_id, coins: { gp: 100 } },
    { command_type: 'damage_member', character_id, amount: 1 },
  ]);
  const { page } = ana;
  await openGame(page, tableId);
  await send(ben.client, tableId, { command_type: 'rest', kind: 'night' });
  // Ana's press is from before everything that has happened, so the server refuses it.
  const beLate = () =>
    page.route(
      '**/game/commands',
      (route) => {
        const body = route.request().postDataJSON() as Record<string, unknown>;
        return route.continue({ postData: JSON.stringify({ ...body, expected_revision: 0 }) });
      },
      { times: 1 },
    );
  await page.getByRole('button', { name: /^Heal at/ }).click();
  await beLate();
  await page.getByRole('button', { name: `Buy cure light wounds for ${first.name}` }).click();
  await expect(page.getByText(/^Ben .+ first\.$/).last()).toBeInViewport({ ratio: 1 });

  await page.setViewportSize(PHONE);
  await page.getByRole('button', { name: 'Open panels' }).click();
  await page.getByRole('tab', { name: 'Party' }).click();
  await page.getByRole('button', { name: first.name, exact: true }).click();
  await page.getByRole('tab', { name: 'Inventory' }).click();
  await beLate();
  await page
    .getByRole('button', { name: /^Unequip/ })
    .first()
    .click();
  await expect(
    page
      .getByRole('region', { name: 'Notifications' })
      .getByRole('listitem')
      .getByText(/^Ben .+ first\.$/),
  ).toBeInViewport({ ratio: 1 });
});

test('a late sale to the treasure buyer says whose act came first beside the treasure', async ({ crew }) => {
  crew.allowIssues(/409/);
  const ana = await crew.person('Ana');
  const ben = await crew.person('Ben');
  const { tableId, game } = await gameAtTheMarket({ starter: ana, friends: [ben] });
  await ana.client.setSeat(tableId, game.view.party.at(-1)?.id ?? '', ben.id);
  const { page } = ana;
  await openGame(page, tableId);
  await page.getByRole('button', { name: /^Sell at/ }).click();
  await page.getByRole('checkbox').first().check();
  // Ben's act reaches the server first, and Ana's press is from before everything that has happened.
  await page.route(
    '**/game/commands',
    async (route) => {
      await send(ben.client, tableId, { command_type: 'rest', kind: 'night' });
      const body = route.request().postDataJSON() as Record<string, unknown>;
      await route.continue({ postData: JSON.stringify({ ...body, expected_revision: 0 }) });
    },
    { times: 1 },
  );
  await page
    .getByRole('button', { name: /^Sell / })
    .last()
    .click();
  await expect(page.getByText(/^Ben .+ first\.$/).last()).toBeInViewport({ ratio: 1 });
  await expect(page.getByText("Couldn't sell treasure")).toBeVisible();
});

test('Add a character keeps what a person entered while the window changes its width', async ({ crew }) => {
  const ana = await crew.person('Ana');
  const { page } = ana;
  const { tableId } = await startGameWithNoReferee({ starter: ana });
  await openGame(page, tableId);
  const dialog = page.getByRole('dialog', { name: 'Add a character' });
  await page.getByRole('button', { name: 'Add a character' }).click();
  await dialog.getByRole('button', { name: 'Roll ability scores' }).click();
  await dialog.getByRole('textbox', { name: 'Name' }).fill('Una');
  await dialog.getByRole('radio', { name: 'Neutral' }).click();
  // The party column is a drawer on a narrow window, and stands beside the map on a wide one.
  for (const width of [700, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.getByRole('button', { name: 'Add a character', includeHidden: true })).toHaveCount(
      width === 700 ? 0 : 1,
    );
    await expect(dialog.getByRole('textbox', { name: 'Name' })).toHaveValue('Una');
    await expect(dialog.getByRole('radio', { name: 'Neutral' })).toBeChecked();
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add a character' })).toBeFocused();
});

test("a friend's roll clears the class another person chose, and the dialog says who rolled", async ({
  crew,
}) => {
  crew.allowIssues(/409/);
  const ana = await crew.person('Ana');
  const ben = await crew.person('Ben');
  const { tableId } = await startGameWithNoReferee({ starter: ana, friends: [ben] });
  await openGame(ana.page, tableId);
  await openGame(ben.page, tableId);
  const at = (page: Page) => page.getByRole('dialog', { name: 'Add a character' });
  const mine = at(ana.page);
  await ana.page.getByRole('button', { name: 'Add a character' }).click();
  await mine.getByRole('button', { name: 'Roll ability scores' }).click();
  await mine.getByRole('textbox', { name: 'Name' }).fill('Una');
  await mine.getByRole('radio', { name: 'Fighter' }).click();
  await mine.getByRole('radio', { name: 'Neutral' }).click();

  await ben.page.getByRole('button', { name: 'Add a character' }).click();
  // The scores are Ana's while she is here.
  await expect(line(at(ben.page))).toHaveText(/Ana rolled these scores\.$/);
  await expect(at(ben.page).getByRole('button', { name: 'Add to party' })).toHaveAccessibleDescription(
    'Ana rolled these scores.',
  );
  const replace = async (page: Page, name: string) => {
    await at(page).getByRole('button', { name: 'Roll again' }).click();
    const question = page.getByRole('alertdialog', { name: `Replace ${name}'s scores?` });
    await question.getByRole('button', { name: 'Roll again' }).click();
    await expect(question).toHaveCount(0);
  };
  await replace(ben.page, 'Ana');
  await expect(line(mine)).toHaveText(/Ben rolled these scores\.$/);
  await expect(mine.getByRole('radio', { name: 'Fighter' })).not.toBeChecked();
  await expect(mine.getByRole('radio', { name: 'Neutral' })).toBeChecked();
  await expect(mine.getByRole('textbox', { name: 'Name' })).toHaveValue('Una');
  // Ben's own dialog doesn't tell him what he did.
  await expect(line(at(ben.page))).toHaveText('');
  await replace(ana.page, 'Ben');
  await expect(line(mine)).toHaveText('');

  // Ben's next roll reaches the server before Ana's character, who was for the scores that it replaces.
  await mine.getByRole('radio', { name: 'Fighter' }).click();
  await ana.page.route(
    '**/game/commands',
    async (route) => {
      await send(ben.client, tableId, { command_type: 'roll_recruit' });
      await route.continue();
    },
    { times: 1 },
  );
  await mine.getByRole('button', { name: 'Add to party' }).click();
  await expect(mine.getByRole('radio', { name: 'Fighter' })).not.toBeChecked();
  await expect(line(mine)).toHaveText(/Ben rolled these scores\.$/);
  const { view } = await ana.client.getGame(tableId);
  expect(view.party.map((member) => member.name)).not.toContain('Una');

  // Once Ben is away, his scores are anyone's.
  await ben.client.setAway(tableId, true);
  await expect(line(mine)).toHaveText('');
  await expect(mine.getByRole('button', { name: 'Add to party' })).toBeEnabled();
});

test('a person whose only character died leaves them in town and adds another, by keyboard on a phone', async ({
  crew,
}) => {
  crew.allowIssues(/409/);
  const ana = await crew.person('Ana');
  const ben = await crew.person('Ben');
  const started = await gameInThePriory({ starter: ana, friends: [ben] });
  const { tableId, game } = started;
  const [, fallen] = game.view.party;
  if (fallen === undefined) throw new Error('The party is too small.');
  await ana.client.setSeat(tableId, fallen.id, ben.id);
  await force(ana, started, [{ command_type: 'damage_member', character_id: fallen.id, amount: 1000 }]);
  const { page } = ben;
  await page.setViewportSize(PHONE);
  await openGame(page, tableId);
  await page.getByRole('button', { name: 'Open panels' }).click();
  await page.getByRole('tab', { name: 'Party' }).click();
  await expect(page.getByText('You can add a character only in town.')).toBeVisible();
  await send(ana.client, tableId, { command_type: 'travel_to_town' });
  await expect(page.getByRole('region', { name: 'Your characters' })).toContainText(
    'You have no living character in the party.',
  );

  await page.getByRole('button', { name: fallen.name, exact: true }).click();
  await page.getByRole('button', { name: `More actions for ${fallen.name}` }).press('Enter');
  await page.getByRole('menuitem', { name: 'Leave in town' }).press('Enter');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Leave in town' }).press('Enter');
  await expect(page.getByRole('button', { name: fallen.name, exact: true })).toHaveCount(0);
  // Focus goes to the heading once the sheet has closed, and stays until the person presses a key.
  await expect(page.getByRole('heading', { name: 'Marching order' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByRole('button', { name: 'Add a character' })).toBeFocused();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Add a character' });
  await dialog.getByRole('button', { name: 'Roll ability scores' }).press('Enter');
  await expect(dialog.getByRole('group', { name: 'Ability scores' })).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.type('Una');
  await dialog.getByRole('radio', { name: 'Fighter' }).press('Space');
  await dialog.getByRole('radio', { name: 'Neutral' }).press('Space');
  const wide = await dialog.evaluate((element) => element.scrollWidth > element.clientWidth);
  expect(wide).toBe(false);
  await dialog.getByRole('button', { name: 'Add to party' }).press('Enter');
  await expect(page.getByRole('button', { name: 'Una', exact: true })).toBeFocused();
  const now = await ben.client.getGame(tableId);
  expect(now.seats.filter((seat) => seat.user_id === ben.id).map((seat) => seat.name)).toEqual(['Una']);
});

test('one person gives a character to another, and the starter removes a person', async ({ crew }) => {
  const ana = await crew.person('Ana');
  const ben = await crew.person('Ben');
  const { tableId, game } = await gameInThePriory({ starter: ana, friends: [ben] });
  const [, second] = game.view.party;
  if (second === undefined) throw new Error('The party is too small.');
  await openGame(ana.page, tableId);
  await openGame(ben.page, tableId);
  const when = 'You can add a character only in town.';
  await expect(line(ben.page)).toHaveText(when);
  await expect(ben.page.getByRole('region', { name: 'Your characters' })).toHaveText(when);

  await ana.page.getByRole('button', { name: second.name, exact: true }).click();
  await ana.page.getByRole('button', { name: `More actions for ${second.name}` }).click();
  await ana.page.getByRole('menuitem', { name: 'Give to Ben' }).click();
  await ana.page
    .getByRole('alertdialog', { name: `Give ${second.name} to Ben?` })
    .getByRole('button', { name: `Give ${second.name}` })
    .click();
  await expect(ana.page.getByRole('button', { name: `More actions for ${second.name}` })).toHaveCount(0);
  await ana.page.keyboard.press('Escape');
  await expect(
    ana.page.getByRole('region', { name: 'Story' }).getByText(`Ana gave ${second.name} to Ben.`),
  ).toBeVisible();
  await expect(ben.page.getByRole('region', { name: 'Your characters' })).toHaveCount(0);

  // Ben may not remove anyone.
  const bens = await openFriends(ben.page);
  await expect(bens.getByRole('button', { name: /More actions/ })).toHaveCount(0);

  const people = await openFriends(ana.page);
  await people.getByRole('button', { name: 'More actions for Ben' }).click();
  await ana.page.getByRole('menuitem', { name: 'Remove from game' }).click();
  const question = ana.page.getByRole('alertdialog', { name: 'Remove Ben from the game?' });
  await question.getByRole('button', { name: 'Remove' }).click();
  await expect(question).toHaveCount(0);
  await expect(ana.page.getByRole('button', { name: 'Friends', exact: true })).toHaveCount(0);
});

test('on a phone the people open as a sheet, and a character with no player can be taken', async ({
  crew,
}) => {
  const ana = await crew.person('Ana', { viewport: PHONE });
  const ben = await crew.person('Ben');
  const cy = await crew.person('Cy');
  const { tableId, game } = await gameInThePriory({ starter: ana, friends: [ben, cy] });
  const [, second] = game.view.party;
  if (second === undefined) throw new Error('The party is too small.');
  await ana.client.setSeat(tableId, second.id, cy.id);
  // Cy leaves, and their character stays in the party with no player.
  await openGame(ana.page, tableId);
  await expect(ana.page.getByRole('group', { name: '3 in the game' }).getByText(/^\+/)).toHaveCount(0);
  await cy.client.leaveTable(tableId);
  const people = await openFriends(ana.page);
  await expect(people.getByRole('button', { name: 'Invite friends' })).toBeVisible();
  await expectAccessible(ana.page, 'friends-phone');
  await ana.page.keyboard.press('Escape');

  await openGame(ben.page, tableId);
  await expect(ben.page.getByText('No player').first()).toBeVisible();
  await ben.page.getByRole('button', { name: `Play this character, ${second.name}` }).click();
  await expect(ben.page.getByRole('button', { name: second.name, exact: true })).toBeFocused();
  await expect(
    ben.page.getByRole('region', { name: 'Story' }).getByText(`Ben plays ${second.name}.`),
  ).toBeVisible();
});

/** Every word this file's screens have about people, which someone with the game to themselves must never see. */
const ABOUT_PEOPLE = [
  /\bfriends?\b/i,
  /\bAway\b/i,
  /\bNo (player|character)\b/i,
  /has no character/,
  /have no character/,
  /You can add a character/,
  /^(You|Yours|Someone|Stop)$/im,
  /Step away|I'm back|stepped away/,
  /Give (a character|to)/,
  /Play this character/,
  /Remove from game/,
  /walking the party/,
  /acted first|moved the party/,
  /gave orders|give orders/,
  /, for /,
  /\bAna\b/,
];

/** All the text on the page, and the names of its controls. */
function everyWord(page: Page): Promise<string> {
  return page.evaluate(() =>
    [
      document.body.innerText,
      ...[...document.querySelectorAll('[aria-label]')].map((element) => element.getAttribute('aria-label')),
    ].join('\n'),
  );
}

test('a person alone sees nothing about people, in town, on a sheet, or in the dungeon', async ({ crew }) => {
  const ana = await crew.person('Ana');
  const { page } = ana;
  const { tableId, game } = await startGameWithNoReferee({ starter: ana });
  const [first] = game.view.party;
  if (first === undefined) throw new Error('The party is empty.');
  await openGame(page, tableId);
  const expectNobody = async (where: string) => {
    const words = await everyWord(page);
    expect(words, where).toContain(first.name);
    for (const pattern of ABOUT_PEOPLE) expect(words, `${where}: ${String(pattern)}`).not.toMatch(pattern);
  };
  const sheet = async (where: string) => {
    await page.getByRole('button', { name: first.name, exact: true }).click();
    await expect(page.getByRole('dialog', { name: first.name })).toBeVisible();
    await expectNobody(`${where}, a sheet`);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  };
  await expectNobody('in town');
  await sheet('in town');
  await enterDungeon(ana.client, tableId, 'priory');
  await expect(page.getByRole('application').first()).toBeVisible();
  await send(ana.client, tableId, { command_type: 'move_party', direction: 'north' });
  await expectNobody('in the dungeon');
  await sheet('in the dungeon');
  await page.setViewportSize(PHONE);
  await page.getByRole('button', { name: /^Open (table )?panels$/ }).click();
  await page.getByRole('tab', { name: /^Party/ }).click();
  await expect(page.getByRole('button', { name: first.name, exact: true })).toBeVisible();
  await expectNobody('on a phone');
});

test("a friend's walk shows where it goes, and anyone stops it", async ({ crew }) => {
  crew.allowIssues(/409/);
  const ana = await crew.person('Ana');
  const ben = await crew.person('Ben');
  const { tableId } = await together(ana, ben);
  const { view } = await ben.client.getGame(tableId);
  const { dungeon_id, level_number } = view.location;
  if (dungeon_id == null || level_number == null) throw new Error('The party is in no dungeon.');
  const walk = { id: crypto.randomUUID(), dungeon_id, level_number, to: { kind: 'way_out' as const } };
  const step = () =>
    ben.client.sendCommand(tableId, { command_type: 'move_party', direction: 'north' }, undefined, walk);
  expect((await step()).accepted).toBe(true);
  await expect(line(ana.page)).toContainText('Ben is walking the party to the way back to town.');

  await line(ana.page).getByRole('button', { name: 'Stop' }).focus();
  await ana.page.keyboard.press('Enter');
  await expect(line(ana.page).getByRole('button', { name: 'Stop' })).toHaveCount(0);
  await expect(line(ana.page)).toContainText('Ben moved the party.');
  await expect(step()).rejects.toThrow();
});

test('a person leaves their character in town by keyboard', async ({ crew }) => {
  const ana = await crew.person('Ana');
  const { tableId, game } = await startGameWithNoReferee({ starter: ana });
  const [first] = game.view.party;
  if (first === undefined) throw new Error('The party is empty.');
  const { page } = ana;
  await openGame(page, tableId);
  await page.getByRole('button', { name: first.name, exact: true }).click();
  await page.getByRole('button', { name: `More actions for ${first.name}` }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: 'Leave in town' }).focus();
  await page.keyboard.press('Enter');
  const question = page.getByRole('alertdialog', { name: `Leave ${first.name} in ${game.view.town_name}?` });
  await question.getByRole('button', { name: 'Leave in town' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Marching order' })).toBeFocused();
  await expect(page.getByRole('button', { name: first.name, exact: true })).toHaveCount(0);
  const now = await ana.client.getGame(tableId);
  expect(now.seats.map((seat) => seat.member_id)).not.toContain(first.id);
});
