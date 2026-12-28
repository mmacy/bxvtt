import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AdventureDocument } from '@bxvtt/shared/protocol';
import type { Locator, Page } from '@playwright/test';
import { boardOf } from './support/combat';
import { REPO_ROOT } from './support/env';
import { expect, test, type Crew } from './support/fixtures';
import { choose, openQuickAction, openRefereeSection } from './support/referee';
import { openTable, send, setupTable } from './support/table';

const marsh = readFileSync(resolve(REPO_ROOT, 'apps/server/test/fixtures/marsh.adventure.json'), 'utf8');
const forest = marsh
  .replace('"swamp"', '"forest"')
  .replace('"0101"', '"0304"')
  .replace('"SSSSSSS"', '"SSSSSSW"')
  .replace('"P": "clear"', '"P": "clear", "W":"water"');

async function table(crew: Crew, fight = false) {
  const ref = await crew.person('Ruth', { playbackSpeed: 'fastest', suggestActions: false });
  const player = await crew.person('Sam', { playbackSpeed: 'fastest', suggestActions: false });
  const {
    table: { id },
    path,
  } = await setupTable({
    referee: ref,
    players: [player],
    start: false,
    party: fight
      ? [
          { owner: player, name: 'Wren', classId: 'fighter' },
          { owner: player, name: 'Maud', classId: 'magic_user' },
          { owner: player, name: 'Osk', classId: 'fighter' },
          { owner: player, name: 'Corin', classId: 'cleric' },
        ]
      : [
          {
            owner: player,
            name: 'Wren',
            classId: 'fighter',
            seed: 11,
            buy: ['leather', 'sword'],
            equip: ['leather', 'sword'],
          },
        ],
    settings: { ruleset: { combat_mode: 'tactical', individual_initiative: true }, auto_resolve: false },
  });
  const adventure = await ref.client.uploadAdventure(
    id,
    JSON.parse(fight ? marsh : forest) as AdventureDocument,
  );
  await ref.client.startGame(id, { adventure_id: adventure.id, seed: fight ? 5 : 13 });
  await send(ref.client, id, { command_type: 'set_out' });
  return { page: ref.page, ref: ref.client, player, id, path };
}

const map = (page: Page) => page.getByRole('application', { name: /^Map of/ });
const inspect = async (page: Page) => {
  await map(page).press('Shift+F10');
  await page.getByRole('menuitem', { name: 'Inspect' }).click();
};
const field = (container: Locator, name: string) => container.getByRole('spinbutton', { name, exact: true });
const button = (container: Locator | Page, name: string) =>
  container.getByRole('button', { name, exact: true });

test('the referee follows a lost party and corrects the map', async ({ crew }, info) => {
  const { page, ref, player, id, path } = await table(crew);
  await openTable(page, path);
  await openTable(player.page, path);
  const now = await openRefereeSection(page, 'now');
  const travel = now.getByRole('region', { name: 'Travel' });
  await expect(travel).toContainText('The party · Hex 0404');
  await expect(travel).toContainText('Marching days · 0');
  await expect(travel).toContainText('Foraging rolls due · 0');
  await expect(travel).not.toContainText(/Time marched|Encounter check|Course roll|Believed/);
  await expect(map(page)).toHaveAccessibleName('Map of The Grey Marsh, referee map');
  await map(page).press('ArrowRight');
  await inspect(page);
  await expect(page.getByRole('dialog').getByText('Encounter table · The reeds')).toBeVisible();
  await page.keyboard.press('Escape');
  for (const key of ['ArrowRight', 'ArrowUp', 'ArrowUp', 'ArrowUp']) await map(page).press(key);
  await inspect(page);
  await expect(page.getByRole('dialog')).toContainText('The Crypt of Names, uncharted entrance');
  await page.keyboard.press('Escape');
  await map(page).press('Escape');
  await button(page, 'Map').click();
  await page.getByRole('menuitemcheckbox', { name: 'Encounter zones' }).click();
  await page.screenshot({ path: info.outputPath('country.png') });

  const lost = await send(ref, id, { command_type: 'travel', direction: 'north' });
  expect(lost.referee?.journey).toMatchObject({ at: '0304', reckoned: '0403' });
  await expect(travel.getByText('Lost', { exact: true })).toHaveCount(1);
  await expect(travel).toContainText('Believed · Hex 0403');
  const block = page.locator('[data-hex-block]');
  await expect(block).toContainText('Hex 0304');
  await expect(block).toContainText('The Heron Stone');
  await expect(page.getByRole('button', { name: 'Ping', exact: true, disabled: false })).toHaveCount(0);
  await expect(block).not.toContainText(/0403|Believed/);
  await expect(player.page.locator('[data-hex-block]')).toContainText('Hex 0403');
  await expect(player.page.locator('[data-hex-block]')).toContainText('The Heron Stone');
  await page.screenshot({ path: info.outputPath('lost-1440.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('[data-hex-place]')).toContainText('0304');
  await page.screenshot({ path: info.outputPath('lost-390.png') });
  await page.setViewportSize({ width: 1440, height: 900 });
  await map(page).press('Escape');
  await inspect(page);
  await expect(page.getByRole('dialog').getByText('Charted as hex 0403')).toBeVisible();
  await page.keyboard.press('Escape');
  await map(page).press('ArrowRight');
  await map(page).press('ArrowUp');
  await inspect(page);
  await expect(page.getByRole('dialog').getByText("The party thinks it's here.")).toBeVisible();
  await expect(page.getByRole('dialog')).not.toContainText('The Heron Stone');
  const lens = page.getByRole('switch', { name: 'Referee lens' });
  await lens.click();
  await expect(map(page)).toHaveAccessibleName('Map of The Grey Marsh');
  await expect(page.getByText("The party thinks it's here.")).toHaveCount(0);
  await expect(block).toContainText('Hex 0403');
  await inspect(page);
  await expect(page.getByRole('dialog')).toContainText('The Heron Stone');
  await lens.click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(block).toContainText('Hex 0304');

  const place = await openQuickAction(page, 'Place the party');
  await place.getByRole('radio', { name: 'Hex' }).click();
  const hex = place.getByRole('textbox', { name: 'Hex' });
  await hex.fill('0304');
  await button(place, 'Place party').click();
  await expect(player.page.locator('[data-hex-block]')).toContainText('Hex 0304');
  await hex.fill('0701');
  await button(place, 'Place party').click();
  await expect(place).toContainText("The party can't stand on that hex.");
  await button(place, 'Pick on map').click();
  await expect(map(page)).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expect(hex).toHaveValue('0303');
  await button(place, 'Place party').click();
  await expect(block).toContainText('Hex 0303');
  await map(page).press('ArrowUp');
  await map(page).press('Shift+F10');
  await page.getByRole('menuitem', { name: 'Place party here' }).click();
  await expect(block).toContainText('Hex 0302');
  await place.getByRole('radio', { name: 'Town' }).click();
  await choose(page, place.getByRole('combobox', { name: 'Town' }), 'Rushford');
  await button(place, 'Place party').click();
  await expect.poll(async () => (await ref.getGame(id)).view.travel?.at).toBe('0407');

  const commands = await openRefereeSection(page, 'commands');
  await commands.getByRole('button', { name: /^Place the party/ }).click();
  await commands.getByRole('radio', { name: 'Hex' }).click();
  await button(commands, 'Pick on map').click();
  await expect(page.getByRole('dialog').getByRole('application', { name: /referee map/ })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expect(commands.getByRole('textbox', { name: 'Hex' })).toHaveValue('0406');
  await button(commands, 'Place party').click();
  await expect(block).toContainText('Hex 0406');
});

test('the referee plans a march, rolls and brings wandering monsters into play', async ({ crew }, info) => {
  const { page, ref, id, path } = await table(crew);
  // Supply seeds to the real generators, including the city roll for a fighter and six followers.
  await page.route('**/generate/*', async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    await route.continue({
      postData: JSON.stringify({ ...body, seed: body.terrain === 'city' ? 23 : (body.seed ?? 5) }),
    });
  });
  await openTable(page, path);
  const panel = await openRefereeSection(page, 'tables');
  const open = async (name: string) => {
    await button(panel, 'Open ' + name.toLowerCase()).click();
    const dialog = page.getByRole('dialog', { name, exact: true });
    await expect(dialog).toBeVisible();
    return dialog;
  };
  const planner = await open('March planner');
  await choose(page, planner.getByRole('combobox', { name: 'Terrain' }), 'Forest');
  await field(planner, "Slowest member's rate").fill('60');
  await field(planner, 'Marching for').fill('4');
  await button(planner, 'Calculate').click();
  await expect(planner).toContainText('6 hours to leave the hex. 67% crossed after 4 hours.');
  await page.screenshot({ path: info.outputPath('planner.png') });
  crew.allowIssues(/status of 422.*\/rules\/wilderness\/march\?.*rounds=3240/);
  await field(planner, 'Marching for').fill('9');
  await button(planner, 'Calculate').click();
  await expect(planner).toContainText('The party would leave this hex before the march ends.');
  await expect(planner).not.toContainText(/rounds|6 hours to leave/);
  await expect(field(planner, 'Marching for')).toHaveValue('9');
  await field(planner, 'Marching for').fill('4');
  crew.allowIssues(/status of 422.*\/rules\/wilderness\/march\?.*crossed=518400/);
  await field(planner, 'Already crossed').fill('100');
  await button(planner, 'Calculate').click();
  await expect(planner).toContainText('The party has already crossed this hex.');
  await button(planner, 'Close').click();
  const rolls = await open('Wilderness roll');
  for (const [kind, expected] of [
    ['Losing direction', /Left|Right|Straight ahead/],
    ['Foraging', /food/i],
    ['Encounter check hour', /\d+:00/],
    ['Encounter check', /encounter/i],
    ['Encounter distance', /feet/],
    ['Evasion', /Escaped|Pursued/],
    ['Catching up', /caught/i],
    ['Direction of flight', /Roll \d+/],
  ] as const) {
    await choose(page, rolls.getByRole('combobox', { name: 'Kind' }), new RegExp('^' + kind + '$'));
    if (kind === 'Encounter check') await field(rolls, 'Chances in six').fill('3');
    if (kind === 'Evasion') {
      await field(rolls, 'Number fleeing').fill('4');
      await field(rolls, 'Number of pursuers').fill('6');
      await field(rolls, 'Fleeing rate').fill('60');
      await field(rolls, 'Pursuit rate').fill('120');
      await expect(rolls).not.toContainText('%');
    }
    if (kind === 'Encounter check' || kind === 'Evasion') await page.keyboard.press('Tab');
    await button(rolls, 'Roll').click();
    await expect(rolls.getByRole('status')).toContainText(expected);
  }
  await button(rolls, 'Close').click();
  const wandering = await open('Wandering monsters');
  await choose(page, wandering.getByRole('combobox', { name: 'Terrain' }), 'City');
  await button(wandering, 'Show table').click();
  const list = page.getByRole('dialog', { name: /Wandering monsters · / });
  await expect(list.getByRole('table').first()).toBeVisible();
  await button(list, 'Close').click();
  await button(wandering, 'Roll').click();
  await button(wandering, 'Roll the party').click();
  await expect(wandering.getByRole('row')).toHaveCount(8);
  await expect(wandering).toContainText('Their treasure');
  await choose(page, wandering.getByRole('combobox', { name: 'Source' }), 'Dungeon level');
  await button(wandering, 'Show table').click();
  await expect(list.getByRole('table')).toBeVisible();
  await button(list, 'Close').click();
  await button(wandering, 'Close').click();
  await send(ref, id, { command_type: 'place_party', location: { kind: 'wilderness' }, hex: '0304' });
  await open('Wandering monsters');
  await expect(wandering.getByRole('combobox', { name: 'Source' })).toContainText("This hex's zone");
  await button(wandering, 'Show table').click();
  await expect(list).toContainText('Eel sellers');
  await button(list, 'Close').click();
  await button(wandering, 'Roll').click();
  await button(wandering, 'Add monsters').click();
  await expect(wandering.getByRole('textbox', { name: /How many monsters/ })).toHaveValue(/d/);
  await field(wandering, 'Distance in feet').fill('400');
  await button(wandering, 'Add monsters').click();
  await expect.poll(async () => (await ref.getGame(id)).view.encounter).not.toBeNull();
});

for (const range of [false, true]) {
  test(
    'supply a field ' + (range ? 'after two rounds by range' : 'during an encounter'),
    async ({ crew }, info) => {
      const { page, ref, player, id, path } = await table(crew, true);
      const game = await send(ref, id, {
        command_type: 'spawn_monsters',
        template_id: range ? 'skeleton' : 'orc',
        count_fixed: 3,
        distance_feet: range ? 300 : 90,
        stance: range ? 'attacks' : 'uncertain',
      });
      expect(game.mode).toBe(range ? 'battle' : 'encounter');
      if (range) {
        await ref.resolveRound(id, true);
        expect((await ref.resolveRound(id, true)).game.mode).toBe('battle');
      }
      await openTable(page, path);
      await openTable(player.page, path);
      const actions = await openRefereeSection(page, 'actions');
      const ground = actions.getByRole('region', { name: 'Battlefield' });
      const set = button(ground, 'Set the battlefield');
      const submit = button(ground, 'Set battlefield');
      await expect(ground).toContainText('Open ground');
      await set.click();
      await field(ground, 'Width').fill('20');
      await field(ground, 'Height').fill('12');
      const coords = ground.getByRole('spinbutton', { name: /^(Column|Row)/ });
      for (const [i, value] of ['3', '6', '16', '6'].entries()) await coords.nth(i + 2).fill(value);
      await submit.click();
      await expect(ground).toContainText('20 by 12 squares');
      await player.client.getGame(id);
      if (range) expect((await ref.resolveRound(id, true)).game.mode).toBe('tactical');
      else await send(ref, id, { command_type: 'engage_battle' });
      await expect(boardOf(player.page)).toBeVisible({ timeout: 30000 });
      const width = async () => (await player.client.getGame(id)).view.encounter?.tactical?.width;
      await expect.poll(width).toBe(20);
      await expect(player.page.getByRole('region', { name: 'Battlefield', exact: true })).toBeVisible();
      await openRefereeSection(page, 'actions');
      await set.click();
      await expect(field(ground, 'Width')).toHaveValue('20');
      await expect(coords.nth(4)).toHaveValue('16');
      await field(ground, 'Width').fill('21');
      await submit.click();
      await expect.poll(width).toBe(21);
      await expect(ground).toContainText('21 by 12 squares');
      await expect(
        player.page.getByText('The referee lays out the battlefield again.').first(),
      ).toBeVisible();
      expect((await player.client.openTacticalRound(id)).accepted).toBe(true);
      await openRefereeSection(page, 'actions');
      await set.click();
      await field(ground, 'Width').fill('22');
      await submit.click();
      await expect(ground).toContainText('A round on the grid has begun.');
      await expect(field(ground, 'Width')).toHaveValue('22');
      expect(await width()).toBe(21);
      await page.screenshot({ path: info.outputPath('battlefield.png') });
    },
  );
}
