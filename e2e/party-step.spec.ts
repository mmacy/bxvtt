/**
 * The party page of a game with no referee, from **Play** to the first screen of play: a person alone, a person who makes a
 * character and fills the rest, and two friends. A table with a referee keeps its lobby.
 */
import type { Locator, Page } from '@playwright/test';
import { describeViolations, seriousViolations } from './support/a11y';
import { adventureFile } from './support/adventure';
import { expect, test, type Actor } from './support/fixtures';
import { createCharacter, setupTable } from './support/table';
import { ROLL_SEEDS, createFromReview, wizard } from './support/wizard';

const REEDS = 'The Lantern in the Reeds';

/** Adds the suite's own adventure for a person, and presses **Play** on its page. */
async function play(
  { client, page }: Actor,
  party = { min_level: 1, max_level: 1, min_size: 3, max_size: 4 },
) {
  const { adventure } = await client.addPlayableAdventure(JSON.parse(adventureFile({ party })));
  await page.goto(`/adventures/${encodeURIComponent(adventure.id)}`);
  await page.getByRole('button', { name: 'Play' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'The party' })).toBeVisible();
}

/** The characters of the party, in marching order. */
const rows = (page: Page) =>
  page.getByRole('list', { name: 'Party in marching order' }).getByRole('listitem');

/** The page's button that begins the adventure. */
const begin = (page: Page) => page.getByRole('button', { name: 'Begin the adventure' });

/** The first screen of play. */
async function expectTown(page: Page, town: string): Promise<void> {
  await expect(page.getByRole('heading', { name: town }).first()).toBeVisible({ timeout: 30_000 });
}

test('a new visitor presses Play, rolls a party, and begins alone', async ({ crew }, testInfo) => {
  const { page } = await crew.person('Visitor', { signedIn: false });
  await page.goto('/');
  await page.getByRole('link', { name: 'The Drowned Bell' }).click();
  await page.getByRole('button', { name: 'Play' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'The party' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'The Drowned Bell' })).toBeVisible();
  await expect(page.getByText(/^For 3 to 6 characters of level 1$/)).toBeVisible();
  await expect(page.getByText(/referee/i)).toHaveCount(0);
  await expect(begin(page)).toBeDisabled();
  await expect(begin(page)).toHaveAccessibleDescription('The party has no characters.');
  await expect(page.getByText('Default rules')).toBeVisible();
  // Nobody has made a character yet, so there is nothing to choose from.
  await expect(page.getByRole('button', { name: 'Use your characters' })).toHaveCount(0);
  await expect(page.getByRole('spinbutton', { name: 'Characters' })).toHaveValue('3');
  expect(describeViolations(await seriousViolations(page, testInfo, 'party-empty'))).toEqual([]);

  await page.getByRole('button', { name: 'Roll a party' }).click();
  await expect(rows(page)).toHaveCount(3);
  await expect(page.getByRole('heading', { name: 'Marching order' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Roll the party again' })).toBeEnabled();
  expect(describeViolations(await seriousViolations(page, testInfo, 'party'))).toEqual([]);

  // The order is the party's to set, and a character's sheet is a click away.
  const [first, second] = await rows(page)
    .getByRole('button', { name: /^Move .* back$/ })
    .all();
  const name = (label: string | null | undefined) => /^Move (.*) back$/.exec(label ?? '')?.[1] ?? '';
  const names = [
    name(await first?.getAttribute('aria-label')),
    name(await second?.getAttribute('aria-label')),
  ];
  const back = page.getByRole('button', { name: `Move ${names[0]} back` });
  await back.focus();
  await page.keyboard.press('Enter');
  await expect(rows(page).nth(0)).toContainText(names[1] ?? '');
  // The row changed place, and the button in it still has focus for the next press.
  await expect(back).toBeFocused();
  await page.getByRole('button', { name: `More actions for ${names[0]}` }).click();
  await page.getByRole('menuitem', { name: 'Open sheet' }).click();
  await expect(page.getByRole('dialog', { name: names[0] })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: `More actions for ${names[0]}` }).click();
  await page.getByRole('menuitem', { name: 'Roll another' }).click();
  await expect(rows(page).nth(1)).not.toContainText(names[0] ?? '');
  await expect(rows(page)).toHaveCount(3);

  // The first character gets a name of the player's own.
  await page.getByRole('button', { name: `More actions for ${names[1]}` }).click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  const rename = page.getByRole('dialog', { name: `Rename ${names[1]}` });
  await expect(rename.getByRole('textbox', { name: 'Name' })).toBeFocused();
  await page.keyboard.type('Maud Fenwick');
  await page.keyboard.press('Enter');
  await expect(rename).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'More actions for Maud Fenwick' })).toBeFocused();

  await begin(page).click();
  await expectTown(page, 'Hollin Ferry');
  // The button that began the adventure went with its page, so the stage has focus.
  await expect(page.getByRole('main')).toBeFocused();
  await page.getByRole('button', { name: 'Set out' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Set out' }).click();
  await expect(page.getByRole('heading', { name: 'Gatehouse stair' })).toBeVisible({ timeout: 30_000 });
});

test('the way from the first page to the first room takes no more inputs than before', async ({ crew }) => {
  const mouse = await crew.person('Mouse', { signedIn: false });
  let clicks = 0;
  const click = async (target: Locator) => {
    await target.click();
    clicks += 1;
  };
  const room = (page: Page) => page.getByRole('heading', { name: 'Gatehouse stair' });
  await mouse.page.goto('/');
  await click(mouse.page.getByRole('link', { name: 'The Drowned Bell' }));
  await click(mouse.page.getByRole('button', { name: 'Play' }));
  await click(mouse.page.getByRole('button', { name: 'Roll a party' }));
  await click(begin(mouse.page));
  await click(mouse.page.getByRole('button', { name: 'Set out' }));
  await click(mouse.page.getByRole('dialog').getByRole('button', { name: 'Set out' }));
  await expect(room(mouse.page)).toBeVisible({ timeout: 30_000 });
  expect(clicks).toBeLessThanOrEqual(6);

  const { page } = await crew.person('Keys', { signedIn: false });
  let presses = 0;
  const press = async (key: string) => {
    await page.keyboard.press(key);
    presses += 1;
  };
  /** Moves focus to a control with Tab, when it isn't there already, and presses Enter. */
  const enter = async (target: Locator) => {
    await expect(target).toBeEnabled({ timeout: 30_000 });
    while (!(await target.evaluate((element) => element === document.activeElement))) {
      expect(presses).toBeLessThan(40);
      await press('Tab');
    }
    await press('Enter');
  };
  await page.goto('/');
  await enter(page.getByRole('link', { name: 'The Drowned Bell' }));
  await enter(page.getByRole('button', { name: 'Play' }));
  await enter(page.getByRole('button', { name: 'Roll a party' }));
  await expect(begin(page)).toBeFocused();
  await enter(begin(page));
  expect(presses).toBeLessThanOrEqual(16);
  await expectTown(page, 'Hollin Ferry');
  await expect(page.getByRole('main')).toBeFocused();
  // Then G sets out, and Enter confirms.
  await press('g');
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Set out' })).toBeFocused();
  await press('Enter');
  await expect(room(page)).toBeVisible({ timeout: 30_000 });
  expect(presses).toBeLessThanOrEqual(18);
});

test('a person makes one character and the game rolls the rest', async ({ crew }) => {
  const ana = await crew.person('Ana');
  const { page } = ana;
  await play(ana);
  await ana.seedAbilityRolls([ROLL_SEEDS.fighter]);
  await page.getByRole('button', { name: 'Make a character' }).click();
  const dialog = wizard(page);
  await dialog.getByRole('button', { name: 'Roll everything' }).click();
  await expect(dialog.getByRole('heading', { name: 'Review', level: 3 })).toBeVisible({ timeout: 30_000 });
  await createFromReview(page, dialog, 'Wren Underbough');
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText('Wren Underbough');
  // Each row has its own rank, so the list has no numbers from the browser.
  await expect(page.getByRole('list', { name: 'Party in marching order' })).toHaveCSS(
    'list-style-type',
    'none',
  );
  // Wren isn't the game's to roll again.
  await expect(page.getByRole('button', { name: 'Roll the party again' })).toHaveCount(0);
  // The recommendation takes the warning's tone while the party is outside it, and is said once.
  const suits = page.getByText('For 3 to 4 characters of level 1');
  await expect(suits).toHaveCount(1);
  await expect(suits.locator('svg')).toBeVisible();

  await page.getByRole('button', { name: 'Roll a character' }).click();
  await expect(rows(page)).toHaveCount(2);
  await page.getByRole('button', { name: 'Roll a character' }).click();
  await expect(rows(page)).toHaveCount(3);
  await expect(suits).toBeVisible();
  await expect(suits.locator('svg')).toHaveCount(0);

  // Wren leaves, and joins again from the list of Ana's own characters.
  await page.getByRole('button', { name: 'More actions for Wren Underbough' }).click();
  await page.getByRole('menuitem', { name: 'Remove from party' }).click();
  await expect(rows(page)).toHaveCount(2);
  await page.getByRole('button', { name: 'Use your characters' }).click();
  const own = page.getByRole('dialog', { name: 'Use your characters' });
  await own.getByRole('checkbox', { name: 'Wren Underbough' }).click();
  await own.getByRole('button', { name: 'Add to party' }).click();
  await expect(own).toHaveCount(0);
  await expect(rows(page).last()).toContainText('Wren Underbough');

  // The rules are anyone's to change until the adventure begins.
  await page.getByRole('button', { name: 'Change rules' }).click();
  const rules = page.getByRole('dialog', { name: 'Game rules' });
  await expect(rules.getByText('Changes save as you make them.')).toBeVisible();
  await expect(rules.getByRole('tab')).toHaveText(['Creating characters', 'Rules of play']);
  await rules.getByRole('tab', { name: 'Rules of play' }).click();
  await expect(rules.getByText('Default rules', { exact: true })).toBeVisible();
  await expect(rules.getByText('Who controls companions')).toHaveCount(0);
  // A new game fights on a grid, and each combatant acts in the order of the dice.
  await expect(rules.getByRole('combobox', { name: 'Battles in dungeons' })).toHaveText('On a grid');
  await expect(rules.getByRole('switch', { name: 'Individual initiative' })).toBeChecked();
  await rules.getByRole('switch', { name: 'Individual initiative' }).click();
  await expect(rules.getByText('Custom', { exact: true })).toBeVisible();
  await rules.getByRole('button', { name: 'Use default rules' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Use default rules' }).click();
  await expect(rules.getByText('Default rules', { exact: true })).toBeVisible();
  await rules.getByRole('switch', { name: 'Individual initiative' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByText('Custom rules')).toBeVisible();

  await begin(page).click();
  await expectTown(page, 'Sallow End');
});

test("a visitor's focus stays clear of the bar at the bottom of a phone", async ({ crew }) => {
  const { page } = await crew.person('Visitor', { signedIn: false, viewport: { width: 390, height: 844 } });
  await page.goto('/');
  await page.getByRole('link', { name: 'The Drowned Bell' }).click();
  await page.getByRole('button', { name: 'Play' }).click();
  await page.getByRole('button', { name: 'Roll a party' }).click();
  await expect(rows(page)).toHaveCount(3);
  const bar = begin(page).locator('..');
  /** Expects the control with focus to be wholly above the bar. */
  const expectClear = async (control: Locator) => {
    await expect(control).toBeFocused();
    await expect
      .poll(async () => {
        const [box, edge] = [await control.boundingBox(), await bar.boundingBox()];
        return box !== null && edge !== null && box.y + box.height <= edge.y;
      })
      .toBe(true);
  };
  const copy = page.getByRole('button', { name: 'Copy link' });
  await page.evaluate(() => window.scrollTo(0, 0));
  for (
    let press = 0;
    press < 40 && !(await copy.evaluate((each) => each === document.activeElement));
    press += 1
  )
    await page.keyboard.press('Tab');
  await expectClear(copy);
  await page.keyboard.press('Enter');
  await expectClear(page.getByRole('textbox', { name: 'Your name' }));
});

test('a friend joins by the link, each brings a character, and the starter begins', async ({ crew }) => {
  const ana = await crew.person('Ana', { signedIn: false });
  const ben = await crew.person('Ben');
  await ana.context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const { page } = ana;
  await page.goto('/');
  await page.getByRole('link', { name: 'The Drowned Bell' }).click();
  await page.getByRole('button', { name: 'Play' }).click();
  await page.getByRole('button', { name: 'Roll a party' }).click();
  await expect(rows(page)).toHaveCount(3);

  // The first copy asks for the name that friends see, and then copies.
  await page.getByRole('button', { name: 'Copy link' }).click();
  await expect(page.getByRole('textbox', { name: 'Your name' })).toBeFocused();
  await page.getByRole('textbox', { name: 'Your name' }).fill('Ana');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Invite link copied').first()).toBeVisible();
  const link = await page.getByRole('textbox', { name: 'Invite link' }).inputValue();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);

  await ben.page.goto(link);
  // The invite page lets a person who has a name straight in, or offers one button.
  const arrived = ben.page.getByRole('heading', { level: 1, name: 'The party' });
  const join = ben.page.getByRole('button', { name: /^Join/ });
  await expect(arrived.or(join)).toBeVisible();
  if (await join.isVisible()) await join.click();
  await expect(arrived).toBeVisible();
  await expect(ben.page.getByRole('heading', { name: 'Add your character' })).toBeVisible();
  await expect(begin(ben.page)).toHaveAccessibleDescription('You have no character in the party.');
  const friends = page.getByRole('listitem').filter({ hasText: 'Ben' });
  await expect(page.getByRole('heading', { name: 'Friends' })).toBeVisible();
  await expect(friends.getByText('No character')).toBeVisible();

  // Ana would begin without Ben, and thinks better of it.
  await begin(page).click();
  const ask = page.getByRole('alertdialog');
  await expect(ask).toContainText('Ben has no character, but can add one in town.');
  await ask.getByRole('button', { name: 'Cancel' }).click();

  await ben.page.getByRole('button', { name: 'Roll a character' }).click();
  await expect(rows(ben.page)).toHaveCount(4);
  await expect(ben.page.getByRole('heading', { name: 'Add your character' })).toHaveCount(0);
  await expect(rows(ben.page).last()).toContainText('You');
  await expect(rows(ben.page).first()).toContainText('Ana');
  await expect(rows(page).last()).toContainText('Ben');
  await expect(friends.getByText('No character')).toHaveCount(0);

  // Each rolls only their own characters again.
  for (const each of [page, ben.page]) {
    await expect(each.getByRole('button', { name: 'Roll again', exact: true })).toBeVisible();
    await expect(each.getByRole('button', { name: 'Roll the party again' })).toHaveCount(0);
  }

  // Ana gives Ben one of hers. Ben's own rows have no such choice for Ana's characters.
  await rows(page)
    .first()
    .getByRole('button', { name: /^More actions for/ })
    .click();
  await page.getByRole('menuitem', { name: 'Give to Ben' }).click();
  await page
    .getByRole('alertdialog', { name: /^Give .+ to Ben\?$/ })
    .getByRole('button', { name: /^Give / })
    .click();
  await expect(rows(page).first()).toContainText('Ben');
  await expect(
    rows(ben.page)
      .nth(1)
      .getByRole('button', { name: /^More actions for/ }),
  ).toHaveCount(0);

  await begin(page).click();
  await expectTown(page, 'Hollin Ferry');
  await expectTown(ben.page, 'Hollin Ferry');
});

test('the characters of a friend who is removed stay, and anyone plays them', async ({ crew }) => {
  const ana = await crew.person('Ana');
  const ben = await crew.person('Ben');
  await play(ana);
  const { page } = ana;
  const id = page.url().split('/').at(-1) ?? '';
  const code = (await ana.client.getTable(id)).invite_code ?? '';
  await ben.client.joinTable(code);
  await createCharacter(ben.client, { name: 'Osric Fenn', classId: 'fighter' }, id).then((character) =>
    ben.client.addToRoster(id, character.id),
  );
  await expect(rows(page)).toHaveCount(1);
  // Ben can't read an adventure that Ana added, so the page has its name with no link, and it asks for nothing refused.
  await ben.page.goto(`/tables/${id}`);
  await expect(rows(ben.page)).toHaveCount(1);
  await expect(ben.page.getByText(REEDS, { exact: true })).toBeVisible();
  await expect(ben.page.getByRole('link', { name: REEDS })).toHaveCount(0);
  await page.getByRole('button', { name: 'More actions for Ben' }).click();
  await page.getByRole('menuitem', { name: 'Remove from game' }).click();
  const confirm = page.getByRole('alertdialog', { name: 'Remove Ben from the game?' });
  await confirm.getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByRole('button', { name: 'Copy link' })).toBeFocused();
  await expect(ben.page.getByText('Ana removed you from this game')).toBeVisible();
  await expect(ben.page.getByRole('link', { name: 'Home', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Invite friends' })).toBeVisible();
  expect((await ana.client.getTable(id)).invite_code).not.toBe(code);
  await expect(rows(page).first()).toContainText('No player');
  await expect(begin(page)).toBeDisabled();
  await page.getByRole('button', { name: 'More actions for Osric Fenn' }).click();
  await page.getByRole('menuitem', { name: 'Play this character' }).click();
  await expect(begin(page)).toBeEnabled();
});

test('the page fits a phone, with the start at the bottom of the screen', async ({ crew }, testInfo) => {
  const ana = await crew.person('Ana', { viewport: { width: 390, height: 844 } });
  await play(ana);
  const { page } = ana;
  await page.getByRole('button', { name: 'Roll a party' }).click();
  await expect(rows(page)).toHaveCount(3);
  await expect(begin(page)).toHaveCount(1);
  await expect(begin(page)).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect(describeViolations(await seriousViolations(page, testInfo, 'party-phone'))).toEqual([]);
});

test('a table with a referee keeps its lobby', async ({ crew }) => {
  const ruth = await crew.person('Ruth');
  const pia = await crew.person('Pia');
  const { path } = await setupTable({ referee: ruth, players: [pia], name: 'Tuesday game' });
  for (const { page } of [ruth, pia]) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1, name: 'Tuesday game' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Roll a party' })).toHaveCount(0);
  }
  await expect(ruth.page.getByRole('button', { name: 'Start game' })).toBeVisible();
  await expect(pia.page.getByText('Waiting for the referee to start')).toBeVisible();
});
