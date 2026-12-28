/**
 * Encounters on the map of the country. A person alone runs from a wolf for a day, gets away, is caught, and finds shelter in
 * a town. Monsters stop a march and a night's rest. A player on a phone lightens a pack to run, with a referee at the table.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AdventureDocument, Command } from '@bxvtt/shared/protocol';
import type { Page } from '@playwright/test';
import { describeViolations, layoutProblems, seriousViolations } from './support/a11y';
import { encounterChoices, encounterPanel } from './support/combat';
import { REPO_ROOT } from './support/env';
import { expect, test, type Actor } from './support/fixtures';
import { force, openGame, startGameWithNoReferee } from './support/game';
import { partyActions, restCard } from './support/map';
import { openStory, openTable, send, setupTable, waitForGame, WITHOUT_A_MAP } from './support/table';

test.describe.configure({ mode: 'parallel' });

const WOLF: Command = {
  command_type: 'spawn_monsters',
  template_id: 'dire_wolf',
  count_fixed: 1,
  distance_feet: 240,
};

function readMarsh() {
  return JSON.parse(
    readFileSync(resolve(REPO_ROOT, 'apps/server/test/fixtures/marsh.adventure.json'), 'utf8'),
  ) as AdventureDocument & { payload: { triggers: unknown[]; setting: { region: { zones: unknown[] } } } };
}

/** The marsh with no monsters on the road. `quiet` takes them out of the reeds too. */
function marsh({ quiet = true } = {}): AdventureDocument {
  const document = readMarsh();
  document.payload.triggers = [];
  const sevenths = [1, 2, 3, 4, 5, 6, 7];
  const hexes = sevenths.flatMap((column) => sevenths.map((each) => `0${column}0${each}`));
  if (quiet) document.payload.setting.region.zones = [{ id: 'quiet', hexes, chance_in_six: 0, table: null }];
  return document;
}

const map = (page: Page) => page.getByRole('application', { name: /^Map of / });
const line = (page: Page) => page.locator('[data-march-line]');
const place = (page: Page) => page.locator('[data-hex-block]');
const flee = (page: Page) => encounterChoices(page).getByRole('button', { name: 'Flee' });
const row = (page: Page, name: string | RegExp) =>
  page.getByRole('dialog', { name: 'Flee', exact: true }).getByRole('option', { name });

/** Takes a person's party along the dike to hex 0405, where it meets a hostile dire wolf 240 feet away. */
async function meetTheWolf(wren: Actor, seed: number, grid: 'default' | undefined = undefined) {
  const { adventure } = await wren.client.addPlayableAdventure(marsh());
  const started = await startGameWithNoReferee({ starter: wren, adventure: adventure.id, seed, grid });
  await send(wren.client, started.tableId, { command_type: 'set_out' });
  await send(wren.client, started.tableId, { command_type: 'travel', direction: 'south' });
  await force(wren, started, [{ ...WOLF, stance: 'hostile' }]);
  await openGame(wren.page, started.tableId);
  await expect(encounterPanel(wren.page)).toBeVisible();
  return started;
}

/** The commands that the page sends from now on. */
function commandsOf(page: Page): string[] {
  const sent: string[] = [];
  page.on('request', (request) => {
    if (request.method() !== 'POST' || !request.url().endsWith('/commands')) return;
    const { command } = request.postDataJSON() as { command: Command };
    sent.push([command.command_type, command.drop].filter((part) => part !== undefined).join(' '));
  });
  return sent;
}

test('a person alone runs for a day with the wolf behind, and gets away', async ({ crew }, testInfo) => {
  const wren = await crew.person('Wren');
  const { page } = wren;
  const { tableId } = await meetTheWolf(wren, 8);
  const sent = commandsOf(page);

  await test.step('the map stays, with no march to choose', async () => {
    await expect(place(page).getByRole('heading', { name: /^Swamp/ })).toBeVisible();
    await expect(map(page)).toBeVisible();
    await expect(line(page)).toHaveCount(0);
    await expect(encounterPanel(page)).toContainText('240 feet away');
  });

  await test.step('scattering coins asks first', async () => {
    await page.keyboard.press('Shift+F');
    await expect(page.getByText('A failed attempt to escape can cost the party a day.')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('flee-menu.png') });
    await row(page, 'Scatter coins').press('Enter');
    const question = page.getByRole('alertdialog', { name: 'Scatter coins and run?' });
    await expect(question).toContainText('Each living member loses all their coins.');
    expect(describeViolations(await seriousViolations(page, testInfo, 'scatter-coins'))).toEqual([]);
    await question.getByRole('button', { name: 'Cancel' }).click();
    await expect(question).toHaveCount(0);
    // Focus is back where it was when the key opened the menu, on the stage.
    await expect(page.getByRole('main')).toBeFocused();
    expect(sent).toEqual([]);
  });

  await test.step('a day of flight moves the party, and the wolf follows', async () => {
    await page.keyboard.press('Shift+F');
    await row(page, 'Run').press('Enter');
    const panel = encounterPanel(page);
    await expect(panel.getByText('Day 1 of the flight')).toBeVisible();
    await expect(panel.getByText('Pursuing', { exact: true })).toHaveCount(1);
    await expect(panel.getByText('If another order takes a round, the party stops running.')).toBeVisible();
    await expect(place(page)).toContainText('0506');
    for (const name of [/^Keep running/, /^Turn and fight/, /^Skip/, /^Pause/])
      await expect(panel.getByRole('button', { name })).toHaveCount(0);
    await expect(panel.getByText(/\blost\b|chance|odds/i)).toHaveCount(0);
    await expect(
      (await openStory(page)).getByText('The party flees southeast, but the pursuit continues.'),
    ).toHaveCount(1);
    expect(sent).toEqual(['evade none']);
    expect(describeViolations(await seriousViolations(page, testInfo, 'a-day-of-flight'))).toEqual([]);
    expect(await layoutProblems(page)).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath('pursued.png') });
  });

  await test.step('the next attempt works, and the road is back', async () => {
    await flee(page).click();
    await row(page, 'Run').click();
    await expect(encounterPanel(page)).toHaveCount(0);
    await expect(line(page)).toBeVisible();
    await expect(place(page).getByRole('heading', { level: 2 })).toBeFocused();
    expect(sent).toEqual(['evade none', 'evade none']);
    expect((await wren.client.getGame(tableId)).mode).toBe('traveling');
  });
});

test('a party that is caught can only stand, and the fight opens on the grid', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const { page } = wren;
  const { tableId } = await meetTheWolf(wren, 4, 'default');
  await flee(page).click();
  await row(page, 'Run').click();
  await expect(encounterPanel(page)).toContainText('5 feet away');
  await expect(encounterPanel(page).getByText('Pursuing', { exact: true })).toHaveCount(0);
  await expect(flee(page)).toHaveAttribute('aria-disabled', 'true');
  await expect(flee(page)).toHaveAccessibleDescription('The pursuers have caught up.');
  await encounterChoices(page)
    .getByRole('button', { name: /^Fight/ })
    .click();
  await waitForGame(
    wren.client,
    tableId,
    (game) => game.mode === 'tactical',
    'the fight to open on the grid',
  );
  await expect(page.getByRole('tabpanel', { name: 'Battle' })).toBeVisible();
});

test('a party that reaches a town finds shelter there, and still has to go in', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const { page } = wren;
  await meetTheWolf(wren, 3);
  await flee(page).click();
  await row(page, 'Run').click();
  await expect(encounterPanel(page)).toHaveCount(0);
  await expect(place(page).getByRole('heading', { name: 'Alder' })).toBeVisible();
  await expect(place(page).getByRole('button', { name: 'Enter town' })).toBeVisible();
  await expect(line(page)).toContainText('0 hours left');
  await expect((await openStory(page)).getByText(/escapes pursuit at Alder/)).toHaveCount(1);
});

test('a phone shows the pursuers as soon as the party reaches the next hex', async ({ crew }) => {
  const wren = await crew.person('Wren', { viewport: { width: 390, height: 844 }, hasTouch: true });
  const { page } = wren;
  const { adventure } = await wren.client.addPlayableAdventure(readMarsh());
  const { tableId } = await startGameWithNoReferee({
    starter: wren,
    adventure: adventure.id,
    partySeed: 7,
    seed: 2,
  });
  await send(wren.client, tableId, { command_type: 'set_out' });
  await send(wren.client, tableId, { command_type: 'travel', direction: 'southeast' });
  await openGame(page, tableId);
  await partyActions(page).getByRole('button', { name: 'Rest' }).click();
  const card = restCard(page);
  await card.getByRole('radio', { name: /^Night/ }).check();
  await card.getByRole('button', { name: 'Rest', exact: true }).click();
  const panel = encounterPanel(page);
  await expect(panel).toBeVisible();
  await expect(card).toHaveCount(0);
  await expect(panel.getByText('Surprised', { exact: true })).toHaveCount(2);
  await expect(panel.getByText(/sides are surprised/)).toHaveCount(0);

  await page.keyboard.press('Shift+F');
  await row(page, 'Run').click();
  await expect(page.locator('[data-hex-place]')).toContainText('0605');
  const current = await panel.innerText();
  expect(current).not.toMatch(/Pause|Skip|Surprised|30 feet away/);
  expect(current).toContain('240 feet away');
  expect(current).toContain('Pursuing');
  expect(current).toContain('Day 1 of the flight');
});

test('a friend can read the question on a phone and the item form has the keys', async ({ crew }) => {
  const ash = await crew.person('Ash');
  const ben = await crew.person('Ben', { viewport: { width: 390, height: 844 }, hasTouch: true });
  const { adventure } = await ash.client.addPlayableAdventure(readMarsh());
  const { tableId, game } = await startGameWithNoReferee({
    starter: ash,
    friends: [ben],
    adventure: adventure.id,
    partySeed: 7,
    seed: 5,
  });
  const member = game.view.party[1];
  if (!member) throw new Error('No second party member.');
  await ash.client.setSeat(tableId, member.id, ben.id);
  await send(ash.client, tableId, { command_type: 'set_out' });
  await send(ash.client, tableId, { command_type: 'travel', direction: 'southeast' });
  await send(ash.client, tableId, { command_type: 'rest', kind: 'night' });
  for (const { page } of [ash, ben]) await openGame(page, tableId);

  const sent = commandsOf(ash.page);
  await partyActions(ash.page).getByRole('button', { name: 'Drop items' }).click();
  const drop = ash.page.getByRole('dialog', { name: 'Drop items' });
  const item = drop.getByRole('checkbox').first();
  await item.focus();
  for (const key of ['w', 't', 'Shift+F', 'f']) await ash.page.keyboard.press(key);
  await expect(item).toBeFocused();
  await ash.page.keyboard.press('Escape');
  await expect(drop).toHaveCount(0);
  expect(sent).toEqual([]);

  await ash.page.keyboard.press('t');
  const speakers = ash.page.getByRole('listbox', { name: 'Choose a speaker' });
  await speakers.getByRole('group', { name: 'Ben' }).getByRole('option').click();
  const question = ben.page.getByRole('group', { name: /Ash wants .+ to talk/ });
  await expect(question).toBeVisible();
  await expect
    .poll(async () => {
      const bar = await ben.page.locator('[data-hex-place]').boundingBox();
      const card = await question.boundingBox();
      return bar !== null && card !== null && card.y >= bar.y + bar.height;
    })
    .toBe(true);
  await question.getByRole('button', { name: 'Not now' }).click();
  await expect(question).toHaveCount(0);
});

test('monsters stop a march, and the story says so after it says who they are', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const { page } = wren;
  const { adventure } = await wren.client.addPlayableAdventure(marsh({ quiet: false }));
  const { tableId } = await startGameWithNoReferee({ starter: wren, adventure: adventure.id, seed: 3 });
  await send(wren.client, tableId, { command_type: 'set_out' });
  await send(wren.client, tableId, { command_type: 'travel', direction: 'northwest' });
  await openGame(page, tableId);
  await page.keyboard.press('8');
  await page.keyboard.press('g');
  await expect(encounterPanel(page)).toBeVisible();
  await expect(encounterPanel(page)).toContainText('240 feet away');
  const story = await (await openStory(page)).innerText();
  const [met, stopped] = [story.indexOf('The party meets'), story.indexOf('breaks off its march')];
  expect(met).toBeGreaterThan(-1);
  expect(stopped).toBeGreaterThan(met);
});

test('a player on a phone lightens a pack, and then the party can run', async ({ crew }, testInfo) => {
  const ruth = await crew.person('Ruth');
  const sam = await crew.person('Sam', { viewport: { width: 390, height: 844 }, hasTouch: true });
  const { path, table } = await setupTable({
    name: 'Across the marsh',
    referee: ruth,
    players: [sam],
    party: [
      { owner: sam, name: 'Flarg', classId: 'fighter' },
      { owner: sam, name: 'Clarence', classId: 'cleric' },
    ],
    settings: { ruleset: WITHOUT_A_MAP },
    start: false,
  });
  const { id } = await ruth.client.uploadAdventure(table.id, marsh());
  const { view } = await ruth.client.startGame(table.id, { adventure_id: id, seed: 13 });
  const flarg = view.party.find((member) => member.name === 'Flarg');
  if (flarg === undefined) throw new Error('No party.');
  await send(sam.client, table.id, { command_type: 'set_out' });
  await send(sam.client, table.id, { command_type: 'travel', direction: 'south' });
  await send(ruth.client, table.id, { ...WOLF, stance: 'uncertain' });
  await send(ruth.client, table.id, {
    command_type: 'grant_coins',
    character_id: flarg.id,
    coins: { gp: 3000 },
  });
  const { page } = sam;
  for (const each of [page, ruth.page]) await openTable(each, path);

  await expect(encounterPanel(page)).toBeVisible();
  expect(await layoutProblems(page)).toEqual([]);
  // The map fits the space over the encounter, so the party's hex isn't under it.
  await expect
    .poll(async () => {
      const party = await page.getByRole('img', { name: 'The party' }).boundingBox();
      const card = await encounterPanel(page).boundingBox();
      return party !== null && card !== null && party.y + party.height <= card.y;
    })
    .toBe(true);
  await flee(page).click();
  await expect(row(page, /^Run/)).toContainText('Flarg is carrying too much to run.');
  await expect(row(page, 'Scatter coins')).not.toHaveAttribute('aria-disabled', 'true');
  expect(await layoutProblems(page)).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath('phone-flee.png') });
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Open panels' }).click();
  await page.getByRole('tab', { name: 'Party' }).click();
  await page.getByRole('button', { name: 'Flarg', exact: true }).click();
  await page.getByRole('tab', { name: 'Inventory' }).click();
  await page
    .getByRole('tabpanel', { name: 'Inventory' })
    .getByRole('button', { name: 'Drop', exact: true })
    .click();
  const drop = page.getByRole('dialog', { name: /^Drop from Flarg/ });
  await drop.getByRole('spinbutton', { name: /^Gold/ }).fill('3000');
  await drop.getByRole('spinbutton', { name: /^Gold/ }).press('Tab');
  await drop.getByRole('button', { name: 'Drop', exact: true }).click();
  await expect(drop).toHaveCount(0);
  const now = await sam.client.getGame(table.id);
  expect(now.mode).toBe('encounter');
  expect(now.view.encounter?.evade_rejections.none).toEqual([]);
  // The referee sees the same encounter over the same map.
  await expect(encounterPanel(ruth.page)).toBeVisible();
  await expect(map(ruth.page)).toBeVisible();
});
