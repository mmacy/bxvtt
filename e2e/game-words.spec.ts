/**
 * The words for what a game with no referee doesn't have. No screen of play says one, to a person alone or with a friend,
 * in the text on the page, in the name of a control, or in a tooltip.
 */
import type { Page } from '@playwright/test';
import { battleBoard, declarationRow } from './support/combat';
import { expect, test, type Actor } from './support/fixtures';
import {
  gameAtTheMarket,
  gameOnTheJetty,
  gameOnTheRoad,
  lose,
  meetTheGoblins,
  openGame,
  startGameWithNoReferee,
} from './support/game';
import { enterDungeon, send } from './support/table';

const REFEREED = [
  /referee/i,
  /\bcaller\b/i,
  /\bseats?\b/i,
  /\blobby\b/i,
  /\btables?\b/i,
  /\boffer a character\b/i,
];

/** All the text on the page, with the names, descriptions, and tooltips of its controls. */
function everyWord(page: Page): Promise<string> {
  return page.evaluate(() => {
    const attributes = ['aria-label', 'aria-description', 'title', 'placeholder'];
    return [
      document.title,
      document.body.innerText,
      ...attributes.flatMap((name) =>
        [...document.querySelectorAll(`[${name}]`)].map((element) => element.getAttribute(name)),
      ),
      ...[...document.querySelectorAll('.visually-hidden')].map((element) => element.textContent),
    ].join('\n');
  });
}

/** Reads the screen as it stands, which has to show `sign`, so an empty page can't pass. */
async function read(page: Page, where: string, sign: string) {
  await expect.poll(() => everyWord(page), { message: where }).toContain(sign);
  const lines = (await everyWord(page)).split('\n');
  const found = lines.filter((line) => REFEREED.some((word) => word.test(line)));
  expect(found, where).toEqual([]);
}

/** Opens what a person can open from any screen of play, and reads each. */
async function readPanels(page: Page, where: string, member: string) {
  await page.getByRole('button', { name: 'Game menu' }).click();
  await expect(page.getByRole('menu')).toBeVisible();
  await read(page, `${where}, the game menu`, 'Saves');
  await page.getByRole('menuitem', { name: 'Saves', exact: true }).click();
  await read(page, `${where}, the saves`, 'Save label');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('tab', { name: /^Journal/ }).click();
  await read(page, `${where}, the journal`, 'Journal');
  await page.getByRole('tab', { name: /^(Party|Battle)/ }).click();
  await read(page, where, member);
}

async function readSheet(page: Page, where: string, member: string) {
  await page.getByRole('button', { name: member, exact: true }).first().click();
  const sheet = page.getByRole('dialog', { name: member });
  for (const tab of await sheet.getByRole('tab').all()) {
    await tab.click();
    await read(page, `${where}, ${member}'s sheet, ${await tab.innerText()}`, member);
  }
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

/** Reads each screen of a game: the town and its places, the dungeon, an encounter, a battle, and the end. */
async function readTheGame(starter: Actor, friends: Actor[]) {
  const { client, page } = starter;
  const started = await startGameWithNoReferee({ starter, friends });
  const { tableId, game } = started;
  const [first, second] = game.view.party;
  if (first === undefined || second === undefined) throw new Error('The party is too small.');
  const [friend] = friends;
  if (friend !== undefined) await client.setSeat(tableId, second.id, friend.id);
  await openGame(page, tableId);

  await readPanels(page, 'in town', first.name);
  await readSheet(page, 'in town', first.name);
  await readSheet(page, 'in town', second.name);
  if (friend !== undefined) {
    // A friend adds a new character and leaves them in town.
    const story = page.getByRole('region', { name: 'Story' });
    const add = page.getByRole('button', { name: 'Add a character' });
    await add.click();
    await read(page, 'in town, the first step of a new character', 'Roll ability scores');
    await friend.client.sendCommand(tableId, { command_type: 'roll_recruit' });
    const dialog = page.getByRole('dialog', { name: 'Add a character' });
    await read(page, "in town, on a friend's ability scores", 'rolled these scores.');
    await dialog.getByRole('button', { name: 'Roll again' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Roll again' }).click();
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Add to party' }).click();
    await dialog.getByRole('radio', { name: /^Magic-user/i }).click();
    await read(page, 'in town, the second step of a new character', 'Enter a name.');
    await page.keyboard.press('Escape');
    const added = await friend.client.sendCommand(tableId, {
      command_type: 'enrol_recruit',
      name: 'Una',
      class_id: 'fighter',
      alignment: 'neutral',
    });
    const newest = added.game.view.party.at(-1);
    if (newest === undefined) throw new Error('Nobody joined.');
    await expect(story.getByRole('article', { name: /Add a character/ })).toBeVisible();
    await friend.client.setSeat(tableId, newest.id, (await client.me()).id);
    await page.getByRole('button', { name: 'Una', exact: true }).click();
    await page.getByRole('button', { name: 'More actions for Una' }).click();
    await page.getByRole('menuitem', { name: 'Leave in town' }).click();
    await read(page, 'in town, the question before Una stays', 'Una keeps everything except items');
    await page.getByRole('button', { name: 'Leave in town' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await read(page, 'in town, after a character came and went', newest.name);
  }
  const visits = page.getByRole('button', { name: /^(Buy|Sell|Heal|Hire) at / });
  for (let place = 0; place < (await visits.count()); place += 1) {
    await visits.nth(place).click();
    await expect(visits).toHaveCount(0);
    await read(page, `in town, place ${place + 1}`, first.name);
    await page.getByRole('button', { name: 'Back to the town square' }).click();
    await expect(visits.first()).toBeVisible();
  }
  await page.getByRole('button', { name: 'Exchange at Widow Marl, moneychanger' }).click();
  await read(page, 'in town, the exchange', 'Coins to exchange');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.keyboard.press('Shift+R');
  const card = page.getByRole('region', { name: 'Rest' });
  await card.getByRole('radio', { name: /^Full day/ }).click();
  await read(page, 'in town, the rest card', 'Ends');
  await card.getByRole('button', { name: 'Spells and gear' }).click();
  await read(page, 'in town, the spells and gear', 'Open sheet');
  await page.keyboard.press('Escape');

  await enterDungeon(client, tableId, 'priory');
  const map = page.getByRole('application', { name: /^Dungeon map/ });
  await expect(map).toBeVisible();
  await readPanels(page, 'in the dungeon', first.name);
  await readSheet(page, 'in the dungeon', second.name);
  if (friend !== undefined) {
    const search = (character_id: string) =>
      ({ command_type: 'search', character_id, kind: 'secret_doors' }) as const;
    await client.askOrder(tableId, search(second.id));
    await read(page, 'in the dungeon, waiting for an answer', 'Waiting for');
    const { question } = await friend.client.askOrder(tableId, search(first.id));
    await read(page, "in the dungeon, a friend's question", `wants ${first.name} to search`);
    await client.answerOrder(tableId, question.id, 'refuse');
  }
  await map.focus();
  await page.keyboard.press('z');
  await read(page, 'in the dungeon, the rest card', 'Monsters can interrupt the rest.');
  await page.keyboard.press('Escape');
  await map.focus();
  await page.keyboard.press('Shift+F10');
  await expect(page.getByRole('menu')).toBeVisible();
  await read(page, "in the dungeon, the map's menu", first.name);
  await page.keyboard.press('Escape');

  await meetTheGoblins(client, tableId);
  const fight = page.getByRole('region', { name: 'Encounter' }).getByRole('button', { name: 'Fight' });
  await expect(fight).toBeVisible();
  await readPanels(page, 'in an encounter', first.name);

  await fight.click();
  await expect(battleBoard(page).getByRole('heading', { name: 'Round 1' })).toBeVisible();
  await readPanels(page, 'in a battle', first.name);
  await declarationRow(page, first.name).getByRole('button', { name: 'Actions' }).click();
  await read(page, 'in a battle, the actions', first.name);

  await lose(starter, started);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'The party has fallen', level: 2 })).toBeVisible();
  await read(page, 'at the end', 'Start again');
}

test('a person alone never reads a word for what the game lacks', async ({ crew }) => {
  test.slow();
  await readTheGame(await crew.person('Ana'), []);
});

test('a person with a friend never reads a word for what the game lacks', async ({ crew }) => {
  test.slow();
  await readTheGame(await crew.person('Ana'), [await crew.person('Ben')]);
});

test('the uses of a thing have no word for what the game lacks', async ({ crew }) => {
  const ana = await crew.person('Ana');
  const { tableId } = await gameOnTheJetty({ starter: ana });
  await openGame(ana.page, tableId);
  for (const [thing, use] of [
    ['A ferryman', 'Buy the ferry'],
    ['A heron', 'Gild the heron'],
  ] as const) {
    const row = ana.page.getByRole('listitem').filter({ hasText: thing });
    await row.getByRole('button', { name: 'Use' }).click();
    await read(ana.page, `the uses of ${thing}`, use);
    await ana.page.keyboard.press('Escape');
  }
});

test("a town's own places and people have no word for what the game lacks", async ({ crew }) => {
  const ana = await crew.person('Ana');
  const { tableId } = await gameAtTheMarket({ starter: ana });
  await openGame(ana.page, tableId);
  await read(ana.page, 'in the market', 'The harbourmaster counts boats');
  await ana.page.getByRole('button', { name: 'Sell at Ada Marl, gem buyer' }).click();
  await read(ana.page, "at the gem buyer's", 'Still needed');
});

test('a calm meeting and the group in the room have no word for what the game lacks', async ({ crew }) => {
  const ana = await crew.person('Ana');
  const { tableId } = await gameOnTheRoad({ starter: ana, friends: [await crew.person('Ben')] });
  await openGame(ana.page, tableId);
  await send(ana.client, tableId, { command_type: 'move_party', direction: 'east' });
  await read(ana.page, 'in a calm meeting', 'Part ways');
  await ana.page.getByRole('button', { name: 'Part ways' }).click();
  await read(ana.page, 'beside a calm group', 'Approach');
});
