/**
 * An encounter in a game with no referee, from the moment the party meets creatures until it talks, flees, or fights:
 * a person alone, two friends, and the column that has it at each width.
 *
 * Every game has a fixed seed, so each meeting repeats.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test, type Actor } from './support/fixtures';
import {
  combatTable,
  encounterChoices,
  encounterGroups,
  encounterPanel,
  walkIntoGuardroom,
} from './support/combat';
import { gameInThePriory, openGame, startGameWithNoReferee, type GameSetup } from './support/game';
import { dungeonMap, partyActions } from './support/map';
import { REPO_ROOT, SCREENS_DIR } from './support/env';
import { enterDungeon, openTable, send, waitForGame } from './support/table';

test.describe.configure({ mode: 'parallel' });

/** The polite live regions that say something. */
const announced = (page: Page, text: string | RegExp) =>
  page.locator('[aria-live="polite"]').filter({ hasText: text });

/**
 * Takes the party from the priory's entrance to the doorway of the guardroom, opens the screens, and steps in from the
 * first person's screen, where goblins wait.
 */
async function meetGoblins(
  setup: Omit<GameSetup, 'adventure'>,
  viewport?: { width: number; height: number },
) {
  const { tableId, game } = await gameInThePriory(setup);
  const { starter, friends = [] } = setup;
  // Each friend plays one of the characters, from the first in the marching order.
  for (const [index, friend] of friends.entries())
    await starter.client.setSeat(tableId, game.view.party[index]?.id ?? '', friend.user?.id ?? null);
  for (let step = 0; step < 2; step += 1)
    await send(starter.client, tableId, { command_type: 'move_party', direction: 'north' });
  for (const { page } of [starter, ...friends]) {
    if (viewport) await page.setViewportSize(viewport);
    await openGame(page, tableId);
  }
  await dungeonMap(starter.page).focus();
  await starter.page.keyboard.press('ArrowUp');
  await expect(encounterPanel(starter.page)).toBeVisible();
  return { tableId };
}

/** The mode of the game now. */
const modeOf = async ({ client }: Actor, tableId: string) => (await client.getGame(tableId)).mode;

test.describe('alone', () => {
  test('meets goblins, hears who they are, and talks from the keyboard', async ({ crew }) => {
    const wren = await crew.person('Wren');
    const { page } = wren;
    const { tableId } = await meetGoblins({ starter: wren, seed: 5 });

    const panel = encounterPanel(page);
    await expect(panel.getByRole('heading', { name: 'The party meets' })).toBeVisible();
    await expect(encounterGroups(page)).toContainText('Goblins×2');
    await expect(encounterGroups(page)).toContainText('20 feet away');
    // One badge has the mood, and nothing is said beside a choice.
    await expect(panel.getByText('Uncertain', { exact: true })).toHaveCount(1);
    for (const name of ['Talk', 'Wait', 'Flee', 'Fight'])
      await expect(encounterChoices(page).getByRole('button', { name, exact: true })).toBeEnabled();
    await expect(encounterChoices(page).getByRole('listitem')).toHaveCount(4);
    await expect(partyActions(page).getByRole('button', { name: /^(Talk|Fight)/ })).toHaveCount(0);
    // The person who walked in hears whom the party meets, once.
    await expect(announced(page, 'The party meets 2 goblins')).toHaveCount(1);

    await page.keyboard.press('t');
    const speakers = page.getByRole('dialog', { name: 'Choose a speaker' });
    await expect(speakers.getByRole('option').first()).toBeFocused();
    await expect(speakers.getByRole('option').first()).toContainText('Reaction');
    // Alone, no heading says whose characters they are.
    await expect(speakers.getByRole('group')).toHaveCount(0);
    await page.keyboard.press('Enter');
    await expect(panel.getByText('Indifferent', { exact: true })).toBeVisible();
    expect(await modeOf(wren, tableId)).toBe('encounter');
  });

  test('waits, and the result plays above the choices', async ({ crew }) => {
    const wren = await crew.person('Wren');
    const { tableId } = await meetGoblins({ starter: wren, seed: 25 });
    const before = (await wren.client.getGame(tableId)).revision;
    await encounterChoices(wren.page).getByRole('button', { name: 'Wait', exact: true }).click();
    await waitForGame(wren.client, tableId, (game) => game.revision > before, 'the wait to apply');
    await expect(encounterPanel(wren.page).getByText(/^The party waits\. The goblins/)).toBeVisible();
    await expect(encounterPanel(wren.page).getByRole('heading', { name: 'The party meets' })).toBeVisible();
  });

  test('runs with nothing dropped, and focus goes back to the room', async ({ crew }) => {
    const wren = await crew.person('Wren');
    const { page } = wren;
    const { tableId } = await meetGoblins({ starter: wren, seed: 20 });
    await page.keyboard.press('Shift+F');
    const menu = page.getByRole('dialog', { name: 'Flee' });
    await expect(menu.getByRole('option')).toHaveText(['Run', 'Scatter every coin', 'Drop food']);
    await page.keyboard.press('Enter');
    await expect(encounterPanel(page)).toHaveCount(0);
    expect(await modeOf(wren, tableId)).toBe('exploring');
    // The line beside the actions says it, so the stage doesn't say it again.
    await expect(page.locator('[data-status-line]')).toHaveText('The party gets away from the goblins.');
    await expect(announced(page, 'The party gets away from the goblins.')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Gatehouse stair' })).toBeFocused();
  });

  test('drops food for hostile goblins, who give chase', async ({ crew }) => {
    const wren = await crew.person('Wren');
    const { page } = wren;
    const { tableId } = await meetGoblins({ starter: wren, seed: 22 });
    const foodOf = async () =>
      JSON.stringify((await wren.client.getGame(tableId)).view.party.map((member) => member.inventory));
    const before = await foodOf();
    await encounterChoices(page).getByRole('button', { name: 'Flee' }).click();
    await page.getByRole('option', { name: 'Drop food' }).click();
    await expect.poll(foodOf).not.toBe(before);
    // On this seed the goblins aren't tempted, so the party runs from them.
    await expect(encounterPanel(page).getByRole('heading', { name: 'The goblins give chase' })).toBeVisible();
    await expect(encounterPanel(page).getByText('The pursuers are 20 feet behind')).toBeVisible();
    await expect(encounterPanel(page)).toHaveCount(0, { timeout: 30_000 });
    expect(await modeOf(wren, tableId)).toBe('exploring');
  });

  test('scatters every coin for hostile goblins, who stop for it', async ({ crew }) => {
    const wren = await crew.person('Wren');
    const { page } = wren;
    const { tableId } = await meetGoblins({ starter: wren, seed: 22 });
    await encounterChoices(page).getByRole('button', { name: 'Flee' }).click();
    await page.getByRole('option', { name: 'Scatter every coin' }).click();
    await expect(encounterPanel(page)).toHaveCount(0);
    expect(await modeOf(wren, tableId)).toBe('exploring');
  });

  test('fights hostile goblins into a battle', async ({ crew }) => {
    const wren = await crew.person('Wren');
    const { page } = wren;
    const { tableId } = await meetGoblins({ starter: wren, seed: 28 });
    await expect(encounterPanel(page).getByText('Hostile', { exact: true })).toBeVisible();
    await encounterChoices(page).getByRole('button', { name: 'Fight' }).click();
    await expect(encounterPanel(page)).toHaveCount(0);
    expect(await modeOf(wren, tableId)).toMatch(/^(battle|tactical)$/);
  });

  for (const [who, seed, title] of [
    ['the party', 21, 'The goblins surprise the party'],
    ['the goblins', 24, 'The goblins are surprised'],
    ['both sides', 35, 'Both sides are surprised'],
  ] as const) {
    test(`one line says that the meeting surprises ${who}`, async ({ crew }) => {
      const wren = await crew.person('Wren');
      await meetGoblins({ starter: wren, seed });
      await expect(encounterPanel(wren.page).getByText(title, { exact: true })).toBeVisible();
      await expect(encounterPanel(wren.page).getByText(/surprise/)).toHaveCount(1);
    });
  }

  for (const [width, height] of [
    [1440, 900],
    [1100, 800],
    [770, 900],
    [700, 800],
    [390, 844],
  ] as const) {
    test(`at ${width} px the choices are in reach and the map's bar is clear`, async ({ crew }) => {
      const wren = await crew.person('Wren');
      const { page } = wren;
      await meetGoblins({ starter: wren, seed: 21 }, { width, height });
      for (const name of ['Talk', 'Wait', 'Flee', 'Fight'])
        await expect(encounterChoices(page).getByRole('button', { name, exact: true })).toBeInViewport({
          ratio: 1,
        });
      const bar = page.getByRole('button', { name: 'Map', exact: true });
      if (width >= 640) {
        const panel = await encounterPanel(page).boundingBox();
        const map = await dungeonMap(page).boundingBox();
        expect((panel?.x ?? 0) + (panel?.width ?? 0)).toBeLessThanOrEqual((map?.x ?? 0) + 1);
        await bar.click({ trial: true });
      }
      await page.waitForTimeout(600);
      await page.screenshot({ path: `${SCREENS_DIR}/encounter-${width}.png` });
    });
  }
});

/** The Drowned Bell with undead, beasts, and a chief in the guardroom, five groups in all. */
function crowdedBell(): unknown {
  const file = JSON.parse(readFileSync(join(REPO_ROOT, 'adventures', 'the-drowned-bell.json'), 'utf8')) as {
    payload: {
      name: string;
      dungeons: Array<{
        levels: Array<{ areas: Array<{ id: string; encounter: { monsters: unknown[] } }> }>;
      }>;
    };
  };
  file.payload.name = 'The Crowded Bell';
  const guardroom = file.payload.dungeons[0]?.levels[0]?.areas.find((area) => area.id === 'guardroom');
  if (guardroom === undefined) throw new Error('The adventure has no guardroom.');
  guardroom.encounter.monsters = [
    ['skeleton', 3],
    ['zombie', 2],
    ['gashnak', 1],
    ['centipede_giant', 2],
    ['toad_giant', 3],
  ].map(([template_id, count_fixed]) => ({ template_id, count_fixed, count_dice: null }));
  return file;
}

for (const [width, height] of [
  [1100, 600],
  [390, 667],
] as const) {
  test(`with five groups at ${width} by ${height}, the choices stay in view, and a cleric turns the undead`, async ({
    crew,
  }) => {
    const wren = await crew.person('Wren');
    const { page } = wren;
    const { adventure } = await wren.client.addPlayableAdventure(crowdedBell());
    // The party's seed gives it a cleric.
    const { tableId } = await startGameWithNoReferee({
      starter: wren,
      adventure: adventure.id,
      partySeed: 2,
      seed: 1,
    });
    await enterDungeon(wren.client, tableId, 'priory');
    await walkIntoGuardroom(wren.client, tableId);
    await page.setViewportSize({ width, height });
    await openGame(page, tableId);

    const panel = encounterPanel(page);
    await expect(encounterGroups(page).getByRole('listitem')).toHaveCount(5);
    await expect(panel.getByRole('heading', { name: 'The party meets' })).toBeInViewport({ ratio: 1 });
    for (const name of ['Talk', 'Wait', 'Flee', 'Fight', 'Turn undead'])
      await expect(encounterChoices(page).getByRole('button', { name, exact: true })).toBeInViewport({
        ratio: 1,
      });
    // The groups scroll, with the keyboard too.
    await expect(panel.getByRole('group', { name: 'The party meets' })).toHaveAttribute('tabindex', '0');

    const before = (await wren.client.getGame(tableId)).revision;
    await encounterChoices(page).getByRole('button', { name: 'Turn undead' }).focus();
    await page.keyboard.press('Enter');
    await waitForGame(wren.client, tableId, (game) => game.revision > before, 'the turning to apply');
  });
}

test('two friends: either one chooses, and the other screen follows', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const ben = await crew.person('Ben');
  const { tableId } = await meetGoblins({ starter: wren, friends: [ben], seed: 5 });
  await expect(encounterPanel(ben.page)).toBeVisible();
  await expect(announced(ben.page, 'The party meets 2 goblins')).toHaveCount(1);

  // Ben talks, and Wren's badge follows.
  await encounterChoices(ben.page).getByRole('button', { name: 'Talk' }).click();
  const speakers = ben.page.getByRole('dialog', { name: 'Choose a speaker' });
  // His own character comes first, and Wren's are under Wren's name.
  await expect(speakers.getByRole('group')).toHaveCount(2);
  await expect(speakers.getByRole('group', { name: 'Your characters' }).getByRole('option')).toHaveCount(1);
  await expect(speakers.getByRole('group', { name: 'Wren' }).getByRole('option')).toHaveCount(2);
  await ben.page.screenshot({ path: `${SCREENS_DIR}/encounter-friends-talk.png` });
  await speakers.getByRole('option').first().click();
  await expect(encounterPanel(wren.page).getByText('Indifferent', { exact: true })).toBeVisible();
  await expect(encounterPanel(ben.page).getByText('Indifferent', { exact: true })).toBeVisible();

  // Wren fights, and Ben is in the battle.
  await encounterChoices(wren.page).getByRole('button', { name: 'Fight' }).click();
  await expect(encounterPanel(ben.page)).toHaveCount(0);
  expect(await modeOf(ben, tableId)).toMatch(/^(battle|tactical)$/);
});

test('at a table with a referee, the encounter has the referee tools beside the map at each width', async ({
  crew,
}) => {
  const { sam, ruth, tableId, path } = await combatTable(crew);
  await walkIntoGuardroom(sam.client, tableId);
  for (const width of [1440, 1100, 770, 700]) {
    await ruth.page.setViewportSize({ width, height: 800 });
    await openTable(ruth.page, path);
    const panel = encounterPanel(ruth.page);
    await expect(panel.getByText('Referee lens')).toBeVisible();
    // The column opens for the encounter, and the composer in it has its full height.
    const composer = await ruth.page.getByRole('textbox', { name: 'Message the table' }).boundingBox();
    expect(composer?.height).toBeGreaterThan(30);
    // The story stays at its newest line as the tools take their height.
    const newest = ruth.page.getByRole('button', { name: 'Newest' });
    if (await newest.isVisible()) await newest.click();
    await expect(newest).toHaveCount(0);
    await panel.getByText('Monsters and referee tools').click();
    await expect(panel.getByRole('button', { name: 'Show more' })).toHaveCount(0);
    await expect(newest).toHaveCount(0);
    await panel.getByRole('button', { name: 'End in parley' }).scrollIntoViewIfNeeded();
    await expect(panel.getByRole('button', { name: 'End in parley' })).toBeInViewport();
    // The choices stay at the foot, whatever the tools' height, and the map's bar is clear.
    await expect(encounterChoices(ruth.page).getByRole('button', { name: 'Fight' })).toBeInViewport({
      ratio: 1,
    });
    await ruth.page.getByRole('button', { name: 'Map', exact: true }).click({ trial: true });
    await ruth.page.screenshot({ path: `${SCREENS_DIR}/encounter-referee-${width}.png` });
  }
});
