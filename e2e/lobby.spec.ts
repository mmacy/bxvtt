/**
 * First run and the lobby: picking a name, creating a table, inviting a player, presence, roles, the roster and
 * marching order, the adventure choice, the table settings, and starting the game.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { REPO_ROOT } from './support/env';
import { expect, test } from './support/fixtures';
import { screenshot } from './support/referee';
import { stagedTable } from './support/states';
import { expectSiteInfo } from './support/site-info';
import { createCharacter, openTable, placeParty } from './support/table';

test.describe('first run and lobby', () => {
  test('a new visitor picks a name and creates a table', async ({ crew }) => {
    const ruth = await crew.person('Ruth', { signedIn: false });
    const { page } = ruth;
    await page.goto('/');
    const form = page.getByRole('form', { name: 'Choose your name' });
    await expect(form).toBeVisible();

    // An empty name can't continue.
    await form.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByRole('textbox', { name: 'Your name' })).toHaveAttribute('aria-invalid', 'true');

    await page.getByRole('textbox', { name: 'Your name' }).fill('Ruth');
    await form.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByRole('heading', { name: 'Your tables', level: 1 })).toBeVisible();
    // The name has no stray space before the comma (R-101).
    await expect(page.getByRole('button', { name: 'Ruth, your profile', exact: true })).toBeVisible();
    await expectSiteInfo(page);

    await page.getByRole('textbox', { name: 'Table name' }).fill('Thursday at the bell');
    await page.getByRole('button', { name: 'Create table' }).click();
    await expect(page).toHaveURL(/\/tables\/tbl_/);
    await expect(page.getByRole('heading', { name: 'Thursday at the bell', level: 1 })).toBeVisible();
    await expect(page.getByText('1 of 1 online')).toBeVisible();
    await expectSiteInfo(page);

    // The name survives a reload, and the table is on the home page.
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Thursday at the bell', level: 1 })).toBeVisible();
    await page.getByRole('link', { name: 'Your tables' }).click();
    await expect(page.getByRole('link', { name: /Thursday at the bell/ })).toBeVisible();
  });

  test('the lobby fits a phone-width screen', async ({ crew }) => {
    // R-104: the header used to push the lobby wider than the screen.
    const ruth = await crew.person('Ruth', { viewport: { width: 390, height: 844 } });
    const table = await ruth.client.createTable({ name: 'Phone width' });
    await openTable(ruth.page, `/tables/${table.id}`);
    await expect(ruth.page.getByRole('heading', { name: 'Phone width', level: 1 })).toBeVisible();
    expect(await ruth.page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });

  test('a player joins with the invite link and both see each other', async ({ crew }) => {
    const ruth = await crew.person('Ruth');
    const table = await ruth.client.createTable({ name: 'Invite test' });
    await ruth.page.goto(`/tables/${table.id}`);
    const invite = ruth.page.getByRole('textbox', { name: 'Invite link' });
    await expect(invite).toHaveValue(new RegExp(`/join/${table.invite_code}$`));
    const link = await invite.inputValue();

    const sam = await crew.person('Sam', { signedIn: false });
    await sam.page.goto(link);
    await expect(sam.page.getByRole('form', { name: "You're invited to a table" })).toBeVisible();
    await sam.page.getByRole('textbox', { name: 'Your name' }).fill('Sam');
    await sam.page.getByRole('button', { name: 'Join table' }).click();
    await expect(sam.page).toHaveURL(new RegExp(`/tables/${table.id}$`));
    await expect(sam.page.getByRole('heading', { name: 'Invite test', level: 1 })).toBeVisible();

    // Presence reaches both without a reload.
    await expect(ruth.page.getByText('2 of 2 online')).toBeVisible();
    await expect(sam.page.getByText('2 of 2 online')).toBeVisible();
    const ruthsList = ruth.page.getByRole('heading', { name: 'People at the table' }).locator('xpath=../..');
    await expect(ruthsList.getByRole('listitem').filter({ hasText: 'Sam' })).toContainText('Player');

    // A player sees no invite controls, no table settings, and no member actions, and reads the table's rules.
    await expect(sam.page.getByRole('heading', { name: 'Invite players' })).toHaveCount(0);
    await expect(sam.page.getByRole('textbox', { name: 'Invite link' })).toHaveCount(0);
    await expect(sam.page.getByRole('button', { name: 'Replace invite link' })).toHaveCount(0);
    await expect(sam.page.getByRole('button', { name: 'Table settings' })).toHaveCount(0);
    await expect(sam.page.getByRole('button', { name: /Actions for/ })).toHaveCount(0);
    await expect(sam.page.getByRole('heading', { name: 'Table settings' })).toBeVisible();
    await expect(sam.page.getByRole('button', { name: 'Change settings' })).toHaveCount(0);

    // When Sam closes the tab, Ruth sees him go away.
    await sam.page.close();
    await expect(ruth.page.getByText('1 of 2 online')).toBeVisible();
  });

  test('a stale invite link stops working after the referee makes a new one', async ({ crew }) => {
    const ruth = await crew.person('Ruth');
    const table = await ruth.client.createTable({ name: 'New link' });
    await ruth.page.goto(`/tables/${table.id}`);
    await ruth.page.getByRole('button', { name: 'Replace invite link' }).click();
    const confirm = ruth.page.getByRole('alertdialog', { name: 'Replace invite link?' });
    await confirm.getByRole('button', { name: 'Replace invite link' }).click();
    await expect(confirm).toHaveCount(0);
    await expect(ruth.page.getByRole('textbox', { name: 'Invite link' })).not.toHaveValue(
      new RegExp(table.invite_code),
    );

    const sam = await crew.person('Sam');
    crew.allowIssues(/404|Not Found/);
    await sam.page.goto(`/join/${table.invite_code}`);
    await expect(
      sam.page
        .getByRole('alert')
        .or(sam.page.getByText(/doesn't work|no longer|isn't valid/i))
        .first(),
    ).toBeVisible();
    await expectSiteInfo(sam.page);
  });

  test('the referee promotes and demotes a member, and the player sees the change', async ({ crew }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const table = await ruth.client.createTable({ name: 'Roles' });
    await sam.client.joinTable(table.invite_code);
    await ruth.page.goto(`/tables/${table.id}`);
    await sam.page.goto(`/tables/${table.id}`);
    await expect(sam.page.getByRole('button', { name: 'Start game' })).toHaveCount(0);

    await ruth.page.getByRole('button', { name: 'Actions for Sam' }).click();
    await ruth.page.getByRole('menuitem', { name: 'Make referee' }).click();
    // Sam now sees the referee's controls without a reload.
    await expect(sam.page.getByRole('button', { name: 'Replace invite link' })).toBeVisible();
    await expect(sam.page.getByRole('button', { name: 'Actions for Ruth' })).toBeVisible();

    await ruth.page.getByRole('button', { name: 'Actions for Sam' }).click();
    await ruth.page.getByRole('menuitem', { name: 'Make player' }).click();
    await expect(sam.page.getByRole('button', { name: 'Replace invite link' })).toHaveCount(0);

    // The last referee can't step down.
    await ruth.page.getByRole('button', { name: 'Actions for Ruth' }).click();
    await expect(ruth.page.getByRole('menuitem', { name: 'Make player' })).toBeDisabled();
    await ruth.page.keyboard.press('Escape');
  });

  test('the referee deletes the table, and a player at it returns to the table list', async ({ crew }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const table = await ruth.client.createTable({ name: 'Doomed table' });
    await sam.client.joinTable(table.invite_code);
    await openTable(ruth.page, `/tables/${table.id}`);
    await openTable(sam.page, `/tables/${table.id}`);
    await expect(sam.page.getByText('2 of 2 online')).toBeVisible();

    // A player can leave but not delete.
    await sam.page.getByRole('button', { name: 'Table menu' }).click();
    await expect(sam.page.getByRole('menuitem', { name: 'Leave table' })).toBeVisible();
    await expect(sam.page.getByRole('menuitem', { name: 'Delete table' })).toHaveCount(0);
    await sam.page.keyboard.press('Escape');

    await ruth.page.getByRole('button', { name: 'Table menu' }).click();
    await ruth.page.getByRole('menuitem', { name: 'Delete table' }).click();
    const confirm = ruth.page.getByRole('alertdialog', { name: 'Delete table?' });
    await expect(confirm).toContainText('This permanently deletes Doomed table for everyone');
    await confirm.getByRole('button', { name: 'Delete table' }).click();

    // Both land on the table list, which no longer has the table, and Sam learns who deleted it.
    for (const page of [ruth.page, sam.page]) {
      await expect(page).toHaveURL(/\/$/);
      await expect(page.getByRole('heading', { name: 'Your tables', level: 1 })).toBeVisible();
      await expect(page.getByRole('link', { name: /Doomed table/ })).toHaveCount(0);
    }
    await expect(
      sam.page.getByRole('status').filter({ hasText: 'Ruth, the referee, deleted Doomed table' }),
    ).toBeVisible();
    await expect(ruth.page.getByText('the referee, deleted')).toHaveCount(0);
  });

  test('players bring characters, the referee orders the party, and the order reaches everyone', async ({
    crew,
  }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const table = await ruth.client.createTable({ name: 'Marching order' });
    await sam.client.joinTable(table.invite_code);
    await createCharacter(sam.client, { name: 'Flarg', classId: 'fighter' }, table.id);
    await createCharacter(sam.client, { name: 'Tinks', classId: 'thief' }, table.id);
    await createCharacter(ruth.client, { name: 'Clarence', classId: 'cleric' }, table.id);

    await ruth.page.goto(`/tables/${table.id}`);
    await sam.page.goto(`/tables/${table.id}`);

    const mine = sam.page.getByRole('region', { name: 'Your other characters' });
    await mine
      .getByRole('listitem')
      .filter({ hasText: 'Flarg' })
      .getByRole('button', { name: 'Add to party' })
      .click();
    await mine
      .getByRole('listitem')
      .filter({ hasText: 'Tinks' })
      .getByRole('button', { name: 'Add to party' })
      .click();
    await ruth.page
      .getByRole('region', { name: 'Your other characters' })
      .getByRole('listitem')
      .filter({ hasText: 'Clarence' })
      .getByRole('button', { name: 'Add to party' })
      .click();

    const order = (page: typeof ruth.page) =>
      page.getByRole('list', { name: 'Party in marching order' }).getByRole('listitem');
    await expect(order(ruth.page)).toHaveCount(3);
    await expect(order(sam.page)).toHaveCount(3);
    await expect(order(ruth.page).nth(0)).toContainText('Flarg');
    await expect(sam.page.getByText('3 in marching order')).toBeVisible();
    // Sam's cards carry the Yours badge, and the referee's card names her.
    await expect(order(sam.page).filter({ hasText: 'Flarg' })).toContainText('Yours');
    await expect(order(sam.page).filter({ hasText: 'Clarence' })).toContainText('Ruth');
    await expect(order(sam.page).filter({ hasText: 'Clarence' })).not.toContainText('Yours');
    await expect(order(ruth.page).filter({ hasText: 'Flarg' })).toContainText('Sam');
    await expect(order(sam.page).filter({ hasText: '(you)' })).toHaveCount(0);

    // The referee moves Clarence to the front. Sam sees the new order.
    await ruth.page.getByRole('button', { name: 'Move Clarence forward' }).click();
    await ruth.page.getByRole('button', { name: 'Move Clarence forward' }).click();
    await expect(order(ruth.page).nth(0)).toContainText('Clarence');
    await expect(order(sam.page).nth(0)).toContainText('Clarence');
    await expect(order(sam.page).nth(2)).toContainText('Tinks');

    // A player can take their own character out, but can't reorder.
    await expect(sam.page.getByRole('button', { name: /Move .* forward/ })).toHaveCount(0);
    await sam.page.getByRole('button', { name: 'Remove Tinks from party' }).click();
    await expect(order(ruth.page)).toHaveCount(2);
    await expect(mine.getByRole('listitem').filter({ hasText: 'Tinks' })).toBeVisible();
  });

  test('a player deletes their profile from the lobby, and the referee sees them leave', async ({ crew }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const table = await ruth.client.createTable({ name: 'Farewell' });
    await sam.client.joinTable(table.invite_code);
    const flarg = await createCharacter(sam.client, { name: 'Flarg', classId: 'fighter' }, table.id);
    await sam.client.addToRoster(table.id, flarg.id);
    const solo = await sam.client.createTable({ name: 'Sam alone' });
    await openTable(ruth.page, `/tables/${table.id}`);
    await openTable(sam.page, `/tables/${table.id}`);
    await expect(ruth.page.getByText('2 of 2 online')).toBeVisible();

    await sam.page.getByRole('button', { name: 'Sam, your profile' }).click();
    await sam.page.getByRole('button', { name: 'Delete profile' }).click();
    const confirm = sam.page.getByRole('alertdialog', { name: 'Delete your profile?' });
    await expect(confirm.getByRole('list', { name: 'Tables that are deleted' })).toContainText('Sam alone');
    await expect(confirm.getByRole('list', { name: 'Tables you leave' })).toContainText('Farewell');
    await screenshot(sam.page, 'delete-profile-confirm');
    await confirm.getByRole('button', { name: 'Delete profile' }).click();

    // Sam lands on the first-run form with no notice and no name to reuse.
    await expect(sam.page).toHaveURL(/\/$/);
    await expect(sam.page.getByRole('form', { name: 'Choose your name' })).toBeVisible();
    await expect(sam.page.getByRole('textbox', { name: 'Your name' })).toHaveValue('');
    await expect(sam.page.getByText('Choose your name to continue')).toHaveCount(0);
    expect(await sam.page.evaluate(() => localStorage.getItem('bxvtt.identity'))).toBeNull();

    // Ruth sees Sam and Flarg go, and Sam's own table is gone.
    await expect(ruth.page.getByText('1 of 1 online')).toBeVisible();
    await expect(
      ruth.page.getByRole('list', { name: 'Party in marching order' }).getByRole('listitem'),
    ).toHaveCount(0);
    const tables = await ruth.client.listTables();
    expect(tables.items.map((item) => item.id)).not.toContain(solo.id);
    await screenshot(ruth.page, 'delete-profile-referee-lobby');
  });

  test('the referee chooses each adventure and changes the settings', async ({ crew }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const table = await ruth.client.createTable({ name: 'Settings' });
    await sam.client.joinTable(table.invite_code);
    await ruth.page.goto(`/tables/${table.id}`);
    await sam.page.goto(`/tables/${table.id}`);

    const adventures = ruth.page.getByRole('radiogroup', { name: 'Adventure' });
    const start = ruth.page
      .locator('section')
      .filter({ has: ruth.page.getByRole('heading', { name: 'Start game', level: 2 }) });
    for (const name of [
      'The Barrow of the Forgotten King',
      'The Toll at Crookback Bridge',
      'The Drowned Bell',
    ]) {
      await adventures.getByRole('radio', { name: new RegExp(`^${name}`) }).check();
      await expect(adventures.getByRole('radio', { name: new RegExp(`^${name}`) })).toBeChecked();
      await expect(start.getByText(name, { exact: true })).toBeVisible();
    }
    // A player never sees the referee's choice before the game starts.
    await expect(sam.page.getByRole('radiogroup', { name: 'Adventure' })).toHaveCount(0);

    // The settings dialog opens at "Running the table" from its tab.
    const openSettings = async () => {
      await ruth.page.getByRole('button', { name: 'Change settings' }).click();
      const dialog = ruth.page.getByRole('dialog', { name: 'Table settings' });
      await dialog.getByRole('tab', { name: 'Running the table' }).click();
      return dialog;
    };
    let settings = await openSettings();

    // The caller can be any member, and starts as no caller.
    const caller = settings.getByRole('combobox', { name: 'Caller' });
    await expect(caller).toHaveText('No caller');
    await caller.click();
    await ruth.page.getByRole('option', { name: 'Sam' }).click();
    await expect
      .poll(async () => (await ruth.client.getTable(table.id)).settings.caller_user_id)
      .toBe(sam.id);

    // Settings save and reach the player's copy of the table.
    await settings.getByRole('radio', { name: 'Anyone with a character' }).click();
    await expect(settings.getByRole('radio', { name: 'Anyone with a character' })).toBeChecked();
    await settings.getByRole('switch', { name: 'Resolve rounds automatically' }).click();
    await expect(settings.getByRole('switch', { name: 'Resolve rounds automatically' })).not.toBeChecked();
    await expect
      .poll(async () => (await sam.client.getTable(table.id)).settings)
      .toMatchObject({ party_control: 'anyone', auto_resolve: false });
    // While anyone moves the party, the caller can still act for it, so the select stays open.
    await expect(caller).toBeEnabled();
    await expect(caller).toHaveText('Sam');

    await ruth.page.reload();
    settings = await openSettings();
    await expect(settings.getByRole('combobox', { name: 'Caller' })).toContainText('Sam');
    await expect(settings.getByRole('radio', { name: 'Anyone with a character' })).toBeChecked();
  });

  test('the referee starts the game and everyone moves to the play screen', async ({ crew }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const table = await ruth.client.createTable({ name: 'Start' });
    await sam.client.joinTable(table.invite_code);
    const flarg = await createCharacter(sam.client, { name: 'Flarg', classId: 'fighter' }, table.id);
    const clarence = await createCharacter(ruth.client, { name: 'Clarence', classId: 'cleric' }, table.id);
    await sam.client.addToRoster(table.id, flarg.id);
    await ruth.client.addToRoster(table.id, clarence.id);
    await ruth.seedGameStart(1981);

    await ruth.page.goto(`/tables/${table.id}`);
    await sam.page.goto(`/tables/${table.id}`);
    const start = ruth.page.getByRole('button', { name: 'Start game' });
    await expect(start).toBeEnabled();
    await ruth.page
      .getByRole('radiogroup', { name: 'Adventure' })
      .getByRole('radio', { name: /^The Toll at Crookback Bridge/ })
      .check();
    await start.click();

    for (const page of [ruth.page, sam.page]) {
      await expect(page.getByRole('main').getByRole('heading', { name: 'Wethercote', level: 2 })).toBeVisible(
        {
          timeout: 20_000,
        },
      );
      await expect(page.getByRole('banner').getByText('In town')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Start game' })).toHaveCount(0);
    }
    // Sam owns the first seat, so he is the caller.
    await expect.poll(async () => (await sam.client.getGame(table.id)).caller_user_id).toBe(sam.id);
  });

  test('the referee uploads an adventure, and a broken document lists its problems', async ({
    crew,
  }, testInfo) => {
    const ruth = await crew.person('Ruth');
    const table = await ruth.client.createTable({ name: 'Uploads' });
    await ruth.page.goto(`/tables/${table.id}`);

    const broken = testInfo.outputPath('broken.json');
    writeFileSync(
      broken,
      JSON.stringify({ kind: 'adventure', schema_version: 4, payload: { name: 'Half a map' } }),
    );
    const document = JSON.parse(
      readFileSync(resolve(REPO_ROOT, 'adventures/the-toll-bridge.json'), 'utf8'),
    ) as {
      payload: {
        name: string;
        referee_sections?: unknown[];
        roster?: unknown[];
        dungeons: { levels: { areas: { referee_notes?: string }[] }[] }[];
      };
    };
    document.payload.name = 'The Toll, our copy';
    // The test writes all the referee text in its copy, so the count line doesn't follow the sample's text.
    document.payload.referee_sections = [
      { kind: 'background', title: 'The toll', text: 'The bandits took the tower in spring.' },
      { kind: 'running', title: 'The bridge', text: 'The bandits ask a silver piece a head.' },
    ];
    document.payload.roster = [
      { id: 'tollkeeper', name: 'The tollkeeper', kind: 'npc', referee_notes: 'He wants out.' },
      { id: 'bandits', name: 'The bandits', kind: 'faction', referee_notes: 'Twelve of them.' },
      { id: 'carters', name: 'The carters', kind: 'faction', referee_notes: 'They pay late.' },
    ];
    const rooms = document.payload.dungeons.flatMap((dungeon) =>
      dungeon.levels.flatMap((level) => level.areas),
    );
    expect(rooms.length).toBeGreaterThan(1);
    for (const room of rooms) room.referee_notes = '';
    const [firstRoom] = rooms;
    if (firstRoom !== undefined) firstRoom.referee_notes = 'The guard is asleep.';
    const good = testInfo.outputPath('good.json');
    writeFileSync(good, JSON.stringify(document));

    const choose = async (path: string) => {
      const chooser = ruth.page.waitForEvent('filechooser');
      await ruth.page.getByRole('button', { name: 'Upload an adventure' }).click();
      await (await chooser).setFiles(path);
    };

    await choose(broken);
    const refused = ruth.page.getByRole('alert').filter({ hasText: "This file isn't a valid adventure" });
    await expect(
      refused.getByText('broken.json has problems. Fix the file, or ask its author for a corrected copy.'),
    ).toBeVisible();
    await expect(refused.getByRole('list', { name: 'Problems' }).getByRole('listitem')).toHaveText([
      'Town: Field required',
      'Dungeons: Field required',
    ]);
    await expect(refused.getByRole('button', { name: 'Full message' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );

    await choose(good);
    const valid = ruth.page
      .getByRole('status')
      .filter({ hasText: 'The Toll, our copy is a valid adventure' });
    await expect(valid).toBeVisible();
    await expect(
      valid.getByText(`Referee text: 2 sections, 1 NPC, 2 factions, notes on 1 of ${rooms.length} rooms.`),
    ).toBeVisible();
    await ruth.page.getByRole('button', { name: 'Add adventure' }).click();
    const radio = ruth.page
      .getByRole('radiogroup', { name: 'Adventure' })
      .getByRole('radio', { name: /^The Toll, our copy/ });
    await expect(radio).toBeVisible();
    await expect(radio).toContainText('Uploaded');
  });

  test('a problem line with a long unbroken word wraps inside the banner at 1440 and 390 px', async ({
    crew,
  }, testInfo) => {
    const ruth = await crew.person('Ruth', { viewport: { width: 1440, height: 900 } });
    const table = await ruth.client.createTable({ name: 'Long words' });
    await ruth.page.goto(`/tables/${table.id}`);
    const document = JSON.parse(
      readFileSync(resolve(REPO_ROOT, 'adventures/the-toll-bridge.json'), 'utf8'),
    ) as {
      payload: {
        dungeons: { levels: { wandering: Record<string, unknown>; areas: Record<string, unknown>[] }[] }[];
      };
    };
    const level = document.payload.dungeons[0]?.levels[0];
    if (level === undefined) throw new Error('The sample has no level.');
    // bxapi quotes the table's ID in its message, which it cuts at 256 characters, and the room's name prints
    // in the place, cut at 80.
    level.wandering = {
      ...level.wandering,
      table: { id: 't'.repeat(400), label: 'T', min_level: 1, rows: [] },
    };
    const [room] = level.areas;
    if (room !== undefined) {
      room.name = 'r'.repeat(200);
      room.referee_notes = 5;
    }
    const path = testInfo.outputPath('long-words.json');
    writeFileSync(path, JSON.stringify(document));
    const chooser = ruth.page.waitForEvent('filechooser');
    await ruth.page.getByRole('button', { name: 'Upload an adventure' }).click();
    await (await chooser).setFiles(path);
    const banner = ruth.page.getByRole('alert').filter({ hasText: "This file isn't a valid adventure" });
    await expect(banner.getByRole('listitem')).toHaveCount(2);
    for (const width of [1440, 390]) {
      await ruth.page.setViewportSize({ width, height: 900 });
      const fits = await banner.evaluate((node) => {
        const container = node.parentElement;
        if (container === null) return false;
        const page = node.ownerDocument.documentElement;
        return (
          node.getBoundingClientRect().right <= container.getBoundingClientRect().right + 1 &&
          page.scrollWidth <= page.clientWidth
        );
      });
      expect(fits, `the banner fits at ${width} px`).toBe(true);
    }
  });

  test('the referee continues from a save, and everyone lands in the saved game', async ({ crew }) => {
    const staged = await stagedTable(crew, 'exploring');
    const { ruth, sam, tableId } = staged;
    await openTable(ruth.page, staged.path);
    await openTable(sam.page, staged.path);

    // Play a little: the party walks into the priory's entrance hall.
    const saved = await placeParty(ruth.client, tableId, { dungeon: 'priory', level: 1, x: 17, y: 12 });
    await expect(ruth.page.getByRole('application', { name: /^Dungeon map/ })).toBeVisible();

    // Ruth saves the game from the table menu.
    await ruth.page.getByRole('button', { name: 'Table menu' }).click();
    await ruth.page.getByRole('menuitem', { name: 'Saves', exact: true }).click();
    const saves = ruth.page.getByRole('dialog', { name: 'Saves' });
    await saves.getByRole('textbox', { name: 'Save label' }).fill('In the chapel');
    await saves.getByRole('button', { name: 'Save game' }).click();
    await expect(saves.getByRole('list', { name: 'Saved games' })).toContainText('In the chapel');
    await saves.getByRole('button', { name: 'Close' }).click();

    // The party moves on after the save, so the save and the latest state differ.
    await placeParty(ruth.client, tableId, { dungeon: 'priory', level: 1, x: 14, y: 23 });

    await ruth.page.getByRole('button', { name: 'Table menu' }).click();
    await ruth.page.getByRole('menuitem', { name: 'Return to lobby' }).click();
    const returning = ruth.page.getByRole('alertdialog', { name: 'Return to lobby?' });
    // The dialog says what returning does to the characters (R-530).
    await expect(returning).toContainText('A new game starts the characters from their first sheets');
    await returning.getByRole('button', { name: /lobby/i }).click();
    for (const page of [ruth.page, sam.page]) {
      await expect(page.getByRole('heading', { name: 'Party', level: 2 })).toBeVisible({ timeout: 20_000 });
    }

    // Sam learns that a new game starts the characters afresh and that the referee can continue. Only Ruth gets
    // the button.
    await expect(
      sam.page.getByText(
        /from earlier games\. Starting a new game resets characters to their initial sheets/,
      ),
    ).toBeVisible();
    await expect(sam.page.getByText(/Ask the referee to continue from a save/)).toBeVisible();
    await expect(sam.page.getByRole('button', { name: 'Continue from a save' })).toHaveCount(0);
    // Sam reaches the saves from the lobby's table menu.
    await sam.page.getByRole('button', { name: 'Table menu' }).click();
    await sam.page.getByRole('menuitem', { name: 'Saves', exact: true }).click();
    const samSaves = sam.page.getByRole('dialog', { name: 'Saves' });
    await expect(samSaves.getByRole('list', { name: 'Saved games' })).toContainText('In the chapel');
    await sam.page.keyboard.press('Escape');
    await expect(samSaves).toHaveCount(0);
    await ruth.page.getByRole('button', { name: 'Continue from a save' }).click();
    const lobbySaves = ruth.page.getByRole('dialog', { name: 'Continue from a save' });
    await expect(lobbySaves.getByRole('textbox', { name: 'Save label' })).toHaveCount(0);
    // In the lobby, no save is badged "Earlier game" (R-111), and the autosave line opens the table settings,
    // which the lobby renders too (R-103).
    await expect(lobbySaves.getByText('Earlier game', { exact: true })).toHaveCount(0);
    await expect(lobbySaves.getByRole('button', { name: 'Change', exact: true })).toHaveCount(0);
    await lobbySaves.getByRole('button', { name: 'Table settings' }).click();
    const settings = ruth.page.getByRole('dialog', { name: 'Table settings' });
    await expect(settings.getByRole('switch', { name: 'Save automatically' })).toBeVisible();
    await ruth.page.keyboard.press('Escape');
    await expect(settings).toHaveCount(0);
    await expect(lobbySaves).toBeVisible();
    await lobbySaves.getByRole('button', { name: 'Restore In the chapel' }).click();
    const confirm = ruth.page.getByRole('alertdialog', { name: 'Restore “In the chapel”?' });
    await expect(confirm).toContainText('with the saved party rather than the lobby roster');
    await confirm.getByRole('button', { name: 'Restore' }).click();

    // Both people leave the lobby for the saved moment: exploring the priory, where the party stood.
    for (const page of [ruth.page, sam.page]) {
      await expect(page.getByRole('banner').getByText('Exploring')).toBeVisible({ timeout: 20_000 });
      await expect(page.getByRole('application', { name: /^Dungeon map/ })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Start game' })).toHaveCount(0);
    }
    const game = await sam.client.getGame(tableId);
    expect(game.mode).toBe('exploring');
    expect(game.view.location).toEqual(saved.view.location);
    expect(game.view.party.map((member) => member.name)).toEqual(['Flarg', 'Tinks', 'Clarence', 'Mazpar']);
    // Sam still plays his own characters.
    await expect(
      sam.page
        .getByRole('list', { name: 'Marching order' })
        .getByRole('button', { name: 'Flarg', exact: true }),
    ).toHaveAccessibleDescription(/^yours, /);
  });
});
