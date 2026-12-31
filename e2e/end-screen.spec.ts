/**
 * The end screen: after a victory and after a total party kill, it tells the game's story (how it ended, the game
 * time, who fell, and the quests completed), lists the table's saves for the referee, and lets the referee restore
 * one, which takes every page back into play.
 */
import type { Locator, Page } from '@playwright/test';
import { AdventureDocument } from '@bxvtt/shared/protocol';
import { adventureFile, REEDS_DUNGEON } from './support/adventure';
import { describeViolations, seriousViolations } from './support/a11y';
import { expect, test } from './support/fixtures';
import { openGame, startGameWithNoReferee, tollWithoutMap } from './support/game';
import {
  battleBoard,
  combatTable,
  declarationRow,
  encounterPanel,
  fightThroughSdk,
  openFeed,
  walkIntoGuardroom,
} from './support/combat';
import { SCREENS_DIR } from './support/env';
import { openRefereeSection } from './support/referee';
import { expectSiteInfo } from './support/site-info';
import {
  ADVENTURES,
  enterDungeon,
  openTable,
  placeParty,
  send,
  setupTable,
  waitForGame,
} from './support/table';

const shot = (page: Page, name: string) => page.screenshot({ path: `${SCREENS_DIR}/end-${name}.png` });

/**
 * One of the end screen's facts, such as "Dead": the definition at the same place in the list as its term. The
 * end screen lists its facts as terms and definitions, in pairs.
 */
async function fact(page: Page, term: string): Promise<Locator> {
  const main = page.getByRole('main');
  await expect(main.getByRole('term').filter({ hasText: term })).toBeVisible();
  const terms = (await main.getByRole('term').allTextContents()).map((text) => text.trim());
  return main.getByRole('definition').nth(terms.indexOf(term));
}

/** The referee's list of saves on the end screen. */
function endSaves(page: Page) {
  return page.getByRole('region', { name: 'Restore a save' }).getByRole('listitem');
}

test('after a victory, the end screen tells the story and the referee restores a save', async ({ crew }) => {
  const ruth = await crew.person('Ruth');
  const sam = await crew.person('Sam');
  const setup = await setupTable({
    name: 'Crookback night',
    referee: ruth,
    players: [sam],
    party: [
      { owner: sam, name: 'Flarg', classId: 'fighter' },
      { owner: sam, name: 'Mazpar', classId: 'magic_user' },
    ],
    adventure: tollWithoutMap(),
  });
  const tableId = setup.table.id;
  // Entering the bridge autosaves. The referee then saves by hand, and completes the quest that ends the game.
  await enterDungeon(sam.client, tableId, 'bridge');
  await ruth.client.createSave(tableId, 'On the Kingsway');
  await send(ruth.client, tableId, { command_type: 'complete_quest', quest_id: 'open_the_kingsway' });
  await waitForGame(ruth.client, tableId, (game) => game.mode === 'victory', 'the victory');
  for (const actor of [ruth, sam]) await openTable(actor.page, setup.path);

  for (const actor of [ruth, sam]) {
    const { page } = actor;
    await expect(page.getByRole('heading', { name: 'Victory', level: 2 })).toBeVisible();
    await expect(page.getByRole('main')).toContainText('The Toll at Crookback Bridge');
    await expectSiteInfo(page);
    await expect(await fact(page, 'Game time')).toContainText(/ending at Day \d+, \d\d:\d\d/);
    await expect(await fact(page, 'Dead')).toHaveText('Nobody');
    await expect(await fact(page, 'Quests completed')).toHaveText('Open the Kingsway');
    await expect(page.getByRole('list', { name: 'The party' }).getByRole('listitem')).toHaveCount(2);
  }
  await expect(sam.page.getByText('The referee decides what happens next')).toBeVisible();
  await expect(sam.page.getByRole('region', { name: 'Restore a save' })).toHaveCount(0);

  // The referee sees the newest saves, the hand-made one first.
  const saves = endSaves(ruth.page);
  await expect(saves.first()).toContainText('On the Kingsway');
  await expect(saves.filter({ hasText: 'Autosave: Entered Crookback Bridge' })).toHaveCount(1);
  await shot(ruth.page, 'victory-referee');
  await shot(sam.page, 'victory-player');

  await ruth.page
    .getByRole('region', { name: 'Restore a save' })
    .getByRole('button', { name: 'Restore On the Kingsway' })
    .click();
  const confirm = ruth.page.getByRole('alertdialog', { name: 'Restore “On the Kingsway”?' });
  await confirm.getByRole('button', { name: 'Restore', exact: true }).click();
  for (const actor of [ruth, sam]) {
    await expect(actor.page.getByRole('heading', { name: 'Victory' })).toHaveCount(0, { timeout: 20_000 });
    await expect(actor.page.getByRole('banner').getByText('Exploring', { exact: true })).toBeVisible();
    await expect(actor.page.getByRole('application', { name: /^Dungeon map/ })).toBeVisible();
  }
});

test('a wolf attacks before anyone can act, and the member it kills is dead on the board and among the fallen of the victory', async ({
  crew,
}) => {
  const ruth = await crew.person('Ruth');
  const sam = await crew.person('Sam');
  const ann = await crew.person('Ann');
  const setup = await setupTable({
    referee: ruth,
    players: [sam, ann],
    // With this seed the wolf surprises the party, and its first bite kills Flarg, who has 1 hit point.
    seed: 3,
    adventure: tollWithoutMap(),
    settings: { ruleset: { hp_reroll_at_first_level: false } },
    party: [
      {
        owner: sam,
        name: 'Flarg',
        classId: 'fighter',
        seed: 106,
        buy: ['leather', 'sword'],
        equip: ['leather', 'sword'],
      },
      { owner: ann, name: 'Clarence', classId: 'cleric' },
      { owner: sam, name: 'Tinks', classId: 'thief', buy: ['leather', 'sword'] },
    ],
  });
  const tableId = setup.table.id;
  await enterDungeon(sam.client, tableId, 'bridge');
  await placeParty(ruth.client, tableId, { dungeon: 'bridge', level: 1, x: 4, y: 5, facing: 'north' });
  await send(sam.client, tableId, { command_type: 'open_door', direction: 'north' });
  const actors = [ruth, sam, ann];
  for (const { page } of actors) await openTable(page, setup.path);

  // The step into the kennel opens the battle, with no choice to talk, run, or fight.
  await sam.page.getByRole('application', { name: /^Dungeon map/ }).focus();
  await sam.page.keyboard.press('ArrowUp');
  for (const { page } of actors) {
    await expect(battleBoard(page)).toBeVisible({ timeout: 20_000 });
    await expect(encounterPanel(page).getByRole('button', { name: 'Fight' })).toHaveCount(0);
    await expect(declarationRow(page, 'Flarg')).toContainText('Dead');
    await expect(declarationRow(page, 'Flarg').getByRole('button')).toHaveCount(0);
    await expect(battleBoard(page)).toContainText(/(?<!\d)0 of 2 declared/);
  }

  // The referee calls the wolf off, and completes the quest that ends the game.
  const game = await send(ruth.client, tableId, { command_type: 'end_encounter', outcome: 'departed' });
  expect(game.mode).toBe('exploring');
  await send(ruth.client, tableId, { command_type: 'complete_quest', quest_id: 'open_the_kingsway' });
  for (const { page } of actors) {
    await expect(page.getByRole('heading', { name: 'Victory', level: 2 })).toBeVisible({ timeout: 20_000 });
    await expect(await fact(page, 'Dead')).toHaveText('Flarg');
    const party = page.getByRole('list', { name: 'The party' }).getByRole('listitem');
    await expect(party).toHaveCount(3);
    await expect(party.filter({ hasText: 'Flarg' })).toContainText('Dead');
    await expect(party.filter({ hasText: 'Clarence' })).not.toContainText('Dead');
  }
});

test('after a total party kill, the end screen names the fallen and the referee restores the autosave from when the party met the goblins', async ({
  crew,
}, testInfo) => {
  const table = await combatTable(crew, { party: 'weak' });
  const { sam, ann, ruth, tableId } = table;
  await walkIntoGuardroom(sam.client, tableId);
  await send(sam.client, tableId, { command_type: 'engage_battle' });
  const game = await fightThroughSdk(table);
  expect(game.mode).toBe('game_over');
  for (const actor of [ruth, sam, ann]) await openTable(actor.page, table.path);

  for (const actor of [ruth, sam, ann]) {
    const { page } = actor;
    await expect(page.getByRole('heading', { name: 'The party has fallen', level: 2 })).toBeVisible();
    await expect(await fact(page, 'Dead')).toHaveText('Flarg and Mazpar');
    await expect(await fact(page, 'Quests completed')).toHaveText('None');
    const party = page.getByRole('list', { name: 'The party' }).getByRole('listitem');
    await expect(party).toHaveCount(2);
    for (const member of await party.all()) await expect(member).toContainText('Dead');
  }
  // The red "Dead" badges reach the contrast ratio (D-010).
  for (const actor of [ruth, ann]) {
    const violations = await seriousViolations(actor.page, testInfo, `end-screen-${actor.name}`, 'main');
    expect(describeViolations(violations)).toEqual([]);
  }

  // On a phone, the hit-point bar and the badge take their own line, so the level and class keep one line each.
  await ann.page.setViewportSize({ width: 390, height: 844 });
  for (const member of await ann.page.getByRole('list', { name: 'The party' }).getByRole('listitem').all()) {
    const level = await member.getByText(/^Level \d+ /).boundingBox();
    const badge = await member.getByText('Dead', { exact: true }).boundingBox();
    if (level === null || badge === null) throw new Error('A member card is missing its level or its badge.');
    expect(level.height).toBeLessThan(24);
    expect(badge.y).toBeGreaterThan(level.y + level.height);
  }
  await shot(ann.page, 'party-fallen-phone');
  await ann.page.setViewportSize({ width: 1440, height: 900 });

  // Walking into the guardroom meets the goblins, which autosaves as a meeting. "Before the battle" is only for a
  // battle that opens straight from exploring, which this one doesn't.
  const saves = endSaves(ruth.page);
  const met = "Autosave: Met 2 goblins in the priory on Corvane's Holm, level 1";
  await expect(saves.filter({ hasText: met })).toHaveCount(1);
  await expect(saves.filter({ hasText: /Before the battle/ })).toHaveCount(0);
  await expect(saves.filter({ hasText: /^Autosave: Entered the priory/ })).toHaveCount(1);
  await shot(ruth.page, 'party-fallen-referee');

  // Each restore button names its save (R-301), and the confirmation shows the label as written (R-302).
  await ruth.page
    .getByRole('region', { name: 'Restore a save' })
    .getByRole('button', { name: `Restore ${met}` })
    .click();
  await ruth.page
    .getByRole('alertdialog', { name: `Restore “${met}”?` })
    .getByRole('button', { name: 'Restore', exact: true })
    .click();
  // The saved game is the moment the goblins appeared, so every page is back at the encounter.
  for (const actor of [ruth, sam, ann]) {
    await expect(actor.page.getByRole('heading', { name: 'The party has fallen' })).toHaveCount(0, {
      timeout: 20_000,
    });
    await expect(actor.page.getByRole('banner').getByText(/^(Encounter|Battle)$/)).toBeVisible();
  }
  const restored = await ruth.client.getGame(tableId);
  expect(restored.view.party.every((member) => member.current_hp > 0)).toBe(true);
});

test('a friend sees the way home until victory and reads the ending once', async ({ crew }) => {
  const starter = await crew.person('Sam');
  const jo = await crew.person('Jo');
  const { page } = jo;
  const closing = 'The lantern goes dark.';
  const pattern = { pattern_type: 'dungeon_entered', dungeon_id: REEDS_DUNGEON };
  const quest = {
    id: 'lantern',
    name: 'Find the lantern',
    objectives: [{ id: 'reach', name: 'Reach the chapel', when: { pattern } }],
    narrative: { completion: closing },
    concludes_adventure: true,
    wins_on: 'return',
  };
  const file = AdventureDocument.parse(JSON.parse(adventureFile({ quests: [quest] })));
  const { tableId } = await startGameWithNoReferee({
    starter,
    friends: [jo],
    adventure: { ...file, schema_version: 7 },
  });
  await enterDungeon(starter.client, tableId, REEDS_DUNGEON);
  const instruction = 'The party must return to Sallow End to win.';
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await openGame(page, tableId);
    const story = await openFeed(page);
    await expect(story).toContainText(instruction);
    await expect(story).not.toContainText(closing);
    await page.getByRole('tab', { name: /^Journal/ }).click();
    await page.getByRole('radio', { name: 'Quests' }).click();
    const quests = page.getByRole('region', { name: 'Quests', exact: true });
    await expect(quests.getByText(instruction)).toBeVisible();
    await expect(quests).not.toContainText('No active quests');
  }
  await send(starter.client, tableId, { command_type: 'travel_to_town' });
  await expect(page.getByRole('main')).toContainText(closing);
  const story = await openFeed(page);
  await expect(story).toContainText('The party wins the adventure.');
  await expect(story).not.toContainText(closing);
  await expect(page.getByRole('region', { name: 'Quests', exact: true })).not.toContainText(instruction);
});

// R-303: the victory screen tells the ending in the adventure's own words.
test('after a victory, the end screen tells how the adventure ends in its own words', async ({ crew }) => {
  const ruth = await crew.person('Ruth');
  const sam = await crew.person('Sam');
  const setup = await setupTable({
    referee: ruth,
    players: [sam],
    party: [{ owner: sam, name: 'Flarg', classId: 'fighter' }],
    adventure: tollWithoutMap(),
  });
  const tableId = setup.table.id;
  await enterDungeon(sam.client, tableId, 'bridge');
  await send(ruth.client, tableId, { command_type: 'complete_quest', quest_id: 'open_the_kingsway' });
  await openTable(sam.page, setup.path);
  await expect(sam.page.getByRole('heading', { name: 'Victory', level: 2 })).toBeVisible();
  const closing = 'Two days later the first carts from Staddon come down the Kingsway';
  await expect(sam.page.getByRole('main')).toContainText(closing);
  // The screen has the closing words, so the story beside it says only that the party won.
  const story = await openFeed(sam.page);
  await expect(story).toContainText('The party wins the adventure.');
  await expect(story).not.toContainText(closing);
});

for (const [size, viewport] of [
  ['a desktop', { width: 1440, height: 900 }],
  ['a phone', { width: 390, height: 844 }],
] as const)
  test(`the referee who completes the last quest reads its end once, on ${size}`, async ({ crew }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const setup = await setupTable({
      referee: ruth,
      players: [sam],
      party: [{ owner: sam, name: 'Flarg', classId: 'fighter' }],
      adventure: tollWithoutMap(),
    });
    const { page } = ruth;
    const phone = viewport.width < 1100;
    await enterDungeon(sam.client, setup.table.id, 'bridge');
    await page.setViewportSize(viewport);
    await openTable(page, setup.path);
    const panels = page.getByRole('button', { name: 'Open panels' });
    if (phone) await panels.click();
    const quests = await openRefereeSection(page, 'story');
    const complete = quests.getByRole('button', { name: 'Complete quest' });
    const quest = quests.getByRole('button', { name: /Kingsway/ }).first();
    if (!(await complete.first().isVisible())) await quest.click();
    await complete.first().click();

    const heading = page.getByRole('heading', { name: 'Victory', level: 2 });
    await expect(heading).toBeVisible();
    const closing = 'Two days later the first carts from Staddon come down the Kingsway';
    if (phone) {
      // The drawer lay over the result, and the next Tab went to a button nobody could see.
      await expect(page.getByRole('dialog', { name: 'Panels' })).toHaveCount(0);
      await expect(heading).toBeFocused();
      await page.keyboard.press('Tab');
      const seen = await page.evaluate(() => {
        const box = document.activeElement?.getBoundingClientRect();
        const top = box && document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return top !== null && top !== undefined && document.activeElement?.contains(top) === true;
      });
      expect(seen).toBe(true);
      await panels.click();
    }
    // The drawer of a phone hides the stage from assistive technology, so the element finds it and not the role.
    await expect(page.locator('main')).toContainText(closing);
    if (!phone) {
      const result = quests.getByRole('status').filter({ hasText: 'The party wins the adventure.' });
      await expect(result).toBeVisible();
      await expect(result).not.toContainText(closing);
    }
    const log = await openRefereeSection(page, 'log');
    await log.getByRole('radio', { name: 'All events' }).click();
    await expect(log).toContainText('The party wins the adventure.');
    await expect(log).not.toContainText(closing);
  });

// R-301: each save row's button names its save. R-302: the confirmation shows the save's label as written.
test('the end screen names each save in its restore button and its confirmation as written', async ({
  crew,
}) => {
  const ruth = await crew.person('Ruth');
  const sam = await crew.person('Sam');
  const setup = await setupTable({
    referee: ruth,
    players: [sam],
    party: [{ owner: sam, name: 'Flarg', classId: 'fighter' }],
    adventure: tollWithoutMap(),
  });
  const tableId = setup.table.id;
  await enterDungeon(sam.client, tableId, 'bridge');
  await send(ruth.client, tableId, { command_type: 'complete_quest', quest_id: 'open_the_kingsway' });
  await openTable(ruth.page, setup.path);
  const region = ruth.page.getByRole('region', { name: 'Restore a save' });
  await region.getByRole('button', { name: 'Restore Autosave: Entered Crookback Bridge' }).click();
  await expect(
    ruth.page.getByRole('alertdialog', { name: 'Restore “Autosave: Entered Crookback Bridge”?' }),
  ).toBeVisible();
});

// R-528: the end screen counted every quest in the table's feed, including the previous adventure's.
test('a victory in the table’s second adventure counts only that game’s quests', async ({ crew }) => {
  const ruth = await crew.person('Ruth');
  const sam = await crew.person('Sam');
  const setup = await setupTable({
    referee: ruth,
    players: [sam],
    party: [{ owner: sam, name: 'Flarg', classId: 'fighter' }],
    adventure: tollWithoutMap(),
  });
  const tableId = setup.table.id;
  await enterDungeon(sam.client, tableId, 'bridge');
  await send(ruth.client, tableId, { command_type: 'complete_quest', quest_id: 'open_the_kingsway' });
  await waitForGame(ruth.client, tableId, (game) => game.mode === 'victory', 'the victory');

  // The referee returns the table to its lobby, and the confirmation says what that does to the characters.
  await openTable(ruth.page, setup.path);
  await ruth.page.getByRole('button', { name: 'Return to lobby' }).click();
  const back = ruth.page.getByRole('alertdialog', { name: 'Return to lobby?' });
  await expect(back).toContainText('Characters start a new game with their original sheets.');
  await back.getByRole('button', { name: 'Return to lobby' }).click();
  // The Victory heading is gone while the dialog is still open, so wait for the lobby itself before the next game
  // starts. Starting it earlier gets `game_active`.
  await expect(ruth.page.getByRole('heading', { name: 'Party', level: 2 })).toBeVisible({ timeout: 20_000 });
  await expect(ruth.page.getByRole('heading', { name: 'Victory' })).toHaveCount(0);

  await ruth.client.startGame(tableId, { adventure_id: ADVENTURES.bell, seed: 1981 });
  await enterDungeon(sam.client, tableId, 'priory');
  await send(ruth.client, tableId, { command_type: 'complete_quest', quest_id: 'silence_the_bell' });
  await openTable(sam.page, setup.path);
  await expect(sam.page.getByRole('heading', { name: 'Victory', level: 2 })).toBeVisible();
  await expect(sam.page.getByRole('main')).toContainText('The Drowned Bell');
  await expect(await fact(sam.page, 'Quests completed')).toHaveText('Silence the drowned bell');
});

// R-529: after a total party kill, the referee could complete the quest that ends the adventure without a word.
test('after a total party kill, a referee command that changes the story asks first', async ({ crew }) => {
  const table = await combatTable(crew, { party: 'weak' });
  const { sam, ruth, tableId } = table;
  await walkIntoGuardroom(sam.client, tableId);
  await send(sam.client, tableId, { command_type: 'engage_battle' });
  expect((await fightThroughSdk(table)).mode).toBe('game_over');
  await openTable(ruth.page, table.path);
  await ruth.page.getByRole('tablist', { name: 'Panels' }).getByRole('tab', { name: 'Referee' }).click();
  await ruth.page.getByRole('tab', { name: 'Quests, flags, gates, and triggers' }).click();
  await ruth.page.getByRole('button', { name: 'Complete quest' }).first().click();
  const guard = ruth.page.getByRole('alertdialog', { name: 'Run “Complete a quest” in a finished game?' });
  await expect(guard).toContainText("It changes the game's record.");
  await expect(guard).toContainText('Restore a save to play on.');
  await shot(ruth.page, 'story-guard');
  await guard.getByRole('button', { name: 'Cancel' }).click();
  await expect(guard).toHaveCount(0);
  // Nothing changed: the end screen still lists no quests.
  await expect(await fact(ruth.page, 'Quests completed')).toHaveText('None');
});
