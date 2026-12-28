import type { Page } from '@playwright/test';
import marsh from '../apps/server/test/fixtures/marsh.adventure.json' with { type: 'json' };
import { expect, test } from './support/fixtures';

async function chooseFile(page: Page, action: string, document: unknown) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: action }).press('Enter');
  const file = await chooser;
  await file.setFiles({
    name: 'marsh.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(document)),
  });
}

async function expectNoOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

test('a referee sees the home town and listed dungeons on a map with no name', async ({ crew }) => {
  const { page, client } = await crew.person('Ruth');
  const table = await client.createTable({ name: 'The marsh' });
  const unnamed = structuredClone(marsh);
  unnamed.payload.setting.name = '';
  await client.uploadAdventure(table.id, unnamed);
  await page.goto(`/tables/${table.id}`);
  const card = page.getByRole('radio', { name: 'Across the Marsh Uploaded', exact: true });
  await expect(card.getByText('Alder')).toBeVisible();
  await expect(card.getByText('The Long Hall')).toBeVisible();
  await expect(card).toHaveAccessibleDescription('Alder A town on stilts. The Long Hall');
  await expect(card.getByText('Map', { exact: true })).toHaveCount(0);
});

test('long names wrap and the town description expands on selection at 390px', async ({ crew }) => {
  const { page, client } = await crew.person('Ruth', { viewport: { width: 390, height: 844 } });
  const table = await client.createTable({ name: 'The marsh' });
  const file = structuredClone(marsh);
  const { setting, dungeons, placement } = file.payload;
  const home = setting.towns.find(({ id }) => id === placement.town);
  const hall = dungeons.find(({ id }) => id === 'hall');
  if (!home || !hall) throw new Error('The marsh needs a home town and a hall.');
  file.payload.name = 'A'.repeat(46);
  home.town.name = 'T'.repeat(46);
  hall.name = 'D'.repeat(46);
  home.town.description = 'The houses stand on stilts above the marsh. '.repeat(6).trim();
  await client.uploadAdventure(table.id, file);
  await page.goto(`/tables/${table.id}`);
  const card = page.getByRole('radio', { name: `${file.payload.name} Uploaded Map`, exact: true });
  await expect(card).not.toBeChecked();
  for (const name of [file.payload.name, home.town.name, hall.name]) {
    await expect(card.getByText(name, { exact: true })).toBeVisible();
  }
  const description = card.getByText(home.town.description);
  const lines = () =>
    description.evaluate((node) =>
      Math.round(node.clientHeight / parseFloat(getComputedStyle(node).lineHeight)),
    );
  expect(await lines()).toBe(2);
  await expectNoOverflow(page);
  await card.press('Space');
  await expect(card).toBeChecked();
  expect(await lines()).toBeGreaterThan(2);
  expect(await description.evaluate((node) => node.clientHeight === node.scrollHeight)).toBe(true);
  await expectNoOverflow(page);

  home.town.description = 'W'.repeat(46);
  await page.goto('/');
  await chooseFile(page, 'Add an adventure', file);
  await expect(page.getByRole('heading', { name: home.town.name, exact: true })).toBeVisible();
  await expect(page.getByText(home.town.description, { exact: true })).toBeVisible();
  await expectNoOverflow(page);
});

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
]) {
  test(`a member sees the map and home town before play at ${viewport.width}px`, async ({ crew }) => {
    const { page } = await crew.person('Alice', { viewport });
    await page.goto('/');
    await chooseFile(page, 'Add an adventure', marsh);
    await expect(page.getByRole('heading', { name: 'Across the Marsh' })).toBeVisible();
    const about = page.getByRole('region', { name: 'About' });
    await expect(about).toContainText('Map · The Grey Marsh');
    await expect(page.getByRole('heading', { name: 'Alder' })).toBeVisible();
    await expect(page.getByText('A town on stilts.')).toBeVisible();
    await expect(page.getByText('Some gaps', { exact: true })).toBeVisible();
    await expect(page.getByText('1 thing needs a referee.', { exact: true })).toBeVisible();
    await expect(page.locator('body')).not.toContainText(
      /Anytown|Rushford|punt yard|Heron Stone|dungeon|Long Hall|Sunken Vault|Crypt of Names|0404/i,
    );
    await expect(page.locator('canvas')).toHaveCount(0);
    await expectNoOverflow(page);
    await page.getByRole('button', { name: 'Play', exact: true }).press('Enter');
    await expect(page).toHaveURL(/\/tables\/tbl_/);
  });

  test(`the referee sees only listed entrances at ${viewport.width}px`, async ({ crew }) => {
    const { page, client } = await crew.person('Ruth', { viewport });
    const table = await client.createTable({ name: 'The marsh' });
    await client.uploadAdventure(table.id, marsh);
    const hidden = structuredClone(marsh);
    hidden.payload.name = 'Beyond the marsh';
    hidden.payload.placement.dungeons.hall.charted = false;
    await client.uploadAdventure(table.id, hidden);
    const player = await crew.person('Sam', { viewport });
    await player.client.joinTable(table.invite_code);
    expect((await player.client.listAdventures(table.id)).items).toEqual([]);
    await page.goto(`/tables/${table.id}`);
    const listed = page.getByRole('radio', { name: 'Across the Marsh Uploaded Map', exact: true });
    await listed.press('Space');
    await expect(listed).toBeChecked();
    for (const text of ['Map', 'Alder', 'A town on stilts.', 'The Long Hall']) {
      await expect(listed.getByText(text, { exact: true })).toBeVisible();
    }
    await expect(listed).toHaveAccessibleDescription(/Alder.*A town on stilts.*The Long Hall/);
    await expect(listed).not.toContainText(
      /Sunken Vault|Crypt of Names|Rushford|punt yard|Heron Stone|0404/i,
    );
    await expectNoOverflow(page);
    const unlisted = page.getByRole('radio', { name: 'Beyond the marsh Uploaded Map', exact: true });
    await unlisted.press('Enter');
    await expect(unlisted).toBeChecked();
    await expect(unlisted.getByText('Map', { exact: true })).toBeVisible();
    await expect(unlisted).toHaveAccessibleDescription('Alder A town on stilts.');
    await expect(unlisted).not.toContainText(/dungeon|Long Hall|Sunken Vault|Crypt of Names/i);
    await expectNoOverflow(page);
  });

  test(`a referee reads the reason for an invalid entrance at ${viewport.width}px`, async ({ crew }) => {
    const { page, client } = await crew.person('Ruth', { viewport });
    const table = await client.createTable({ name: 'The marsh' });
    await page.goto(`/tables/${table.id}`);
    const invalid = structuredClone(marsh);
    const { region } = invalid.payload.setting;
    Object.assign(region.legend, { W: 'water' });
    region.rows[0] = 'SSSSSSW';
    invalid.payload.placement.dungeons.hall.at = '0701';
    await chooseFile(page, 'Upload an adventure', invalid);
    const refusal = page.getByRole('alert').filter({ hasText: "site of dungeon 'hall': on water: 0701" });
    await expect(refusal).toBeVisible();
    await expect(refusal.getByRole('button', { name: 'Full message' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    await expect(page.getByRole('button', { name: 'Add adventure' })).toHaveCount(0);
    await expectNoOverflow(page);
  });
}
