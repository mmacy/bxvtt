/**
 * The table settings as a file and as a referee's default: a referee saves a table's settings to a file and loads
 * it into another table, sees why a file that isn't a settings file won't load, saves a table's settings as the
 * default for tables they create later, creates a table that starts from it, and clears it from the home page. The
 * table name saves as the other settings do.
 */
import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { expect, test } from './support/fixtures';
import { openTable } from './support/table';

/** Opens the lobby's table settings dialog at a tab. */
async function openSettings(page: Page, tab: 'Running the table' | 'Creating characters' | 'Rules of play') {
  await page.getByRole('button', { name: 'Change settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Table settings' });
  await dialog.getByRole('tab', { name: tab }).click();
  return dialog;
}

test.describe('table settings files and defaults', () => {
  test('a referee saves the settings to a file and loads them into a second table', async ({
    crew,
  }, testInfo) => {
    const ruth = await crew.person('Ruth');
    const first = await ruth.client.createTable({ name: 'Thursday: the bell?' });
    await ruth.client.updateTable(first.id, {
      settings: {
        party_control: 'anyone',
        autosave: false,
        ability_score_rerolls: 3,
        ruleset: { ability_score_method: '4d6_drop_lowest', weapon_reload: true },
      },
    });
    const second = await ruth.client.createTable({ name: 'Second table' });

    await openTable(ruth.page, `/tables/${first.id}`);
    const firstSettings = await openSettings(ruth.page, 'Running the table');
    const download = ruth.page.waitForEvent('download');
    await firstSettings.getByRole('button', { name: 'Save to file' }).click();
    const file = await download;
    // The characters a file name can't hold become spaces.
    expect(file.suggestedFilename()).toBe('Thursday  the bell settings.json');
    const path = testInfo.outputPath('thursday settings.json');
    await file.saveAs(path);
    const saved = JSON.parse(await readFile(path, 'utf8')) as { format: string; settings: object };
    expect(saved.format).toBe('bxvtt-table-settings');
    expect(saved.settings).not.toHaveProperty('caller_user_id');

    await openTable(ruth.page, `/tables/${second.id}`);
    const settings = await openSettings(ruth.page, 'Running the table');
    await settings.locator('input[type="file"]').setInputFiles(path);
    const confirm = ruth.page.getByRole('alertdialog', { name: "Replace this table's settings?" });
    await expect(confirm).toContainText(
      "The settings in thursday settings.json replace this table's settings, except the table name and the caller.",
    );
    await confirm.getByRole('button', { name: 'Load settings' }).click();
    await expect(ruth.page.getByText('Loaded thursday settings.json').first()).toBeVisible();
    await expect(settings.getByRole('radio', { name: /Anyone with a character/ })).toBeChecked();
    await expect(settings.getByRole('switch', { name: 'Save automatically' })).not.toBeChecked();
    const loaded = (await ruth.client.getTable(second.id)).settings;
    const original = (await ruth.client.getTable(first.id)).settings;
    expect(loaded).toEqual(original);
    // The table keeps its own name.
    await expect(settings.getByRole('textbox', { name: 'Table name' })).toHaveValue('Second table');
  });

  test('the table name saves when the dialog closes, with no button of its own', async ({ crew }) => {
    const ruth = await crew.person('Ruth');
    const table = await ruth.client.createTable({ name: 'Old name' });
    await openTable(ruth.page, `/tables/${table.id}`);
    const settings = await openSettings(ruth.page, 'Running the table');
    await expect(settings).toHaveAccessibleDescription('Changes save to this table as you make them.');
    await expect(settings.getByRole('button', { name: /Rename/ })).toHaveCount(0);
    await settings.getByRole('textbox', { name: 'Table name' }).fill('New name');
    await ruth.page.keyboard.press('Escape');
    await expect(settings).toHaveCount(0);
    await expect(ruth.page.getByRole('heading', { name: 'New name', level: 1 })).toBeVisible();
    expect((await ruth.client.getTable(table.id)).name).toBe('New name');
  });

  test("a file that isn't a settings file changes nothing, and the dialog says why", async ({ crew }) => {
    const ruth = await crew.person('Ruth');
    const table = await ruth.client.createTable({ name: 'Wrong file' });
    const before = (await ruth.client.getTable(table.id)).settings;
    await openTable(ruth.page, `/tables/${table.id}`);
    const settings = await openSettings(ruth.page, 'Creating characters');
    await settings.locator('input[type="file"]').setInputFiles({
      name: 'bell.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ kind: 'adventure', name: 'The Drowned Bell' })),
    });
    const banner = settings.getByRole('alert');
    await expect(banner).toContainText("Couldn't load bell.json");
    await expect(banner).toContainText("It isn't a bxvtt table settings file.");
    await expect(ruth.page.getByRole('alertdialog')).toHaveCount(0);
    await banner.getByRole('button', { name: 'Dismiss' }).click();
    await expect(banner).toHaveCount(0);
    expect((await ruth.client.getTable(table.id)).settings).toEqual(before);
  });

  test('a referee makes the settings the default, creates a table from it, and clears it', async ({
    crew,
  }) => {
    const ruth = await crew.person('Ruth');
    const table = await ruth.client.createTable({ name: 'Template' });
    await ruth.client.updateTable(table.id, {
      settings: { sub_par_restart: true, ruleset: { max_hp_at_first_level: true, combat_mode: 'tactical' } },
    });
    await openTable(ruth.page, `/tables/${table.id}`);
    const settings = await openSettings(ruth.page, 'Running the table');
    await settings.getByRole('button', { name: 'Save as my default' }).click();
    await expect(settings.getByText('Your default', { exact: true })).toBeVisible();
    await expect(settings.getByRole('button', { name: 'Save as my default' })).toHaveCount(0);
    await expect(
      settings.getByText('You can clear your default on the home page.', { exact: false }),
    ).toBeVisible();
    // The button went, so focus moves to Load from file.
    await expect(settings.getByRole('button', { name: 'Load from file' })).toBeFocused();
    await ruth.page.keyboard.press('Escape');
    const panel = ruth.page
      .getByRole('heading', { name: 'Table settings' })
      .locator('xpath=ancestor::section[1]');
    await expect(panel.getByText('Your default', { exact: true })).toBeVisible();

    // The home page says a new table starts from the default, and the new table does.
    await ruth.page.goto('/');
    await ruth.page.getByRole('button', { name: 'Create a table' }).click();
    await expect(ruth.page.getByText('The table starts with your default settings.')).toBeVisible();
    await ruth.page.getByRole('textbox', { name: 'Table name' }).fill('From the default');
    await ruth.page.getByRole('button', { name: 'Create table' }).click();
    await expect(ruth.page.getByRole('heading', { name: 'From the default', level: 1 })).toBeVisible();
    const created = ruth.page
      .getByRole('heading', { name: 'Table settings' })
      .locator('xpath=ancestor::section[1]');
    await expect(created.getByText('Your default', { exact: true })).toBeVisible();
    await expect(created.getByRole('region', { name: 'Creating characters' })).toContainText(
      'Can start over',
    );
    await expect(created.getByRole('region', { name: 'Rules of play' })).toContainText('On a grid');
    // A setting that changes ends the match.
    const newSettings = await openSettings(ruth.page, 'Running the table');
    await newSettings.getByRole('switch', { name: 'Save automatically' }).click();
    await expect(newSettings.getByRole('button', { name: 'Save as my default' })).toBeVisible();
    await ruth.page.keyboard.press('Escape');
    await expect(created.getByText('Your default', { exact: true })).toHaveCount(0);

    // Clearing the default asks first, and the note goes away.
    await ruth.page.goto('/');
    await ruth.page.getByRole('button', { name: 'Create a table' }).click();
    await ruth.page.getByRole('button', { name: 'Clear default' }).click();
    const confirm = ruth.page.getByRole('alertdialog', { name: 'Clear your default settings?' });
    await expect(confirm).toContainText(
      'New tables you create will start with the standard settings. Tables you already created keep theirs.',
    );
    await confirm.getByRole('button', { name: 'Clear default' }).click();
    await expect(ruth.page.getByText('The table starts with your default settings.')).toHaveCount(0);
    await expect(ruth.page.getByRole('button', { name: 'Clear default' })).toHaveCount(0);
    await expect(ruth.page.getByRole('textbox', { name: 'Table name' })).toBeFocused();
    expect(await ruth.client.getTableDefaults()).toEqual({ defaults: null });
    // A table made before keeps its settings.
    expect((await ruth.client.getTable(table.id)).settings.sub_par_restart).toBe(true);
  });
});
