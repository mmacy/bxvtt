/**
 * Rolling a dungeon in the lobby: the fast path, the extra choices, an unread dungeon and reading it later, an
 * unread game's lens, the stocking in the referee's key and current location, a player's refusals, a refused roll,
 * the unknown fields of a checked file, and the map of the level beside the stocking.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { isProblem } from '@bxvtt/shared/client';
import type { RolledDungeon, StockingRoom } from '@bxvtt/shared/protocol';
import { REPO_ROOT } from './support/env';
import { expect, test } from './support/fixtures';
import { openRefereeSection, screenshot } from './support/referee';
import { scenePanel } from './support/map';
import { createCharacter, placeParty } from './support/table';
import { stockingLeaks as leaks } from '../apps/server/test/stocking-markers';

/** Opens the roll dialog from the lobby's adventure panel. */
async function openRoll(page: Page) {
  await page.getByRole('button', { name: 'Roll a dungeon' }).click();
  const dialog = page.getByRole('dialog', { name: 'Roll a dungeon' });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** The payload of a rolled dungeon's document, with what these tests read. */
function payloadOf(rolled: RolledDungeon) {
  return (
    rolled.document as unknown as {
      payload: {
        name: string;
        dungeons: Array<{
          id: string;
          levels: Array<{ number: number; areas: Array<{ id: string; cells: number[][] }> }>;
        }>;
      };
    }
  ).payload;
}

/** Rolls a medium dungeon from the lobby and returns its stocking step and the roll. */
async function rollMedium(page: Page) {
  const dialog = await openRoll(page);
  await dialog.getByRole('textbox', { name: 'Town' }).fill('Hollin');
  await dialog.getByRole('button', { name: 'Show more' }).click();
  await dialog.getByRole('radio', { name: 'Medium' }).click();
  const rolled = page.waitForResponse((response) => response.url().endsWith('/adventures/roll'));
  await dialog.getByRole('button', { name: 'Roll and read' }).click();
  const dungeon = (await (await rolled).json()) as RolledDungeon;
  const step = page.getByRole('dialog', { name: payloadOf(dungeon).name });
  await expect(step).toBeVisible();
  return { step, dungeon };
}

/** The area id of a room on the first level, by name. */
function areaIdOf(dungeon: RolledDungeon, name: string): string {
  const room = dungeon.stocking.levels[0]?.rooms.find((candidate) => candidate.name === name);
  if (room === undefined) throw new Error(`No room ${name}.`);
  return room.area_id;
}

/**
 * The name of the room under the centre of the map, from the hover tooltip, which names the room under the pointer.
 * The pointer moves a pixel each time, so the map sees a move.
 */
async function roomAtCentre(page: Page, step: Locator, nudge: number): Promise<string> {
  const box = await step.getByRole('application').boundingBox();
  if (box === null) return '';
  await page.mouse.move(box.x + box.width / 2 + (nudge % 2), box.y + box.height / 2);
  const tooltip = step.getByRole('tooltip');
  if (!(await tooltip.isVisible())) return '';
  return ((await tooltip.locator('div').first().textContent()) ?? '').trim();
}

/** Polls until the room under the centre of the map has the name. The tooltip names a rolled room `Room 1-4`. */
async function expectCentredOn(page: Page, step: Locator, name: string) {
  let nudge = 0;
  await expect.poll(() => roomAtCentre(page, step, (nudge += 1))).toBe(`Room ${name}`);
}

/**
 * The map's picture once it stops changing. A room comes under the centre before the pan to it ends, and the map paints
 * its tiles over several frames, so this waits until the camera and the canvas are the same for 10 frames in a row. The
 * outline's transform follows the camera in fractions of a pixel, which shows a pan that the canvas rounds away.
 */
async function stillPicture(step: Locator): Promise<string> {
  let picture: string | null = null;
  await expect
    .poll(async () => {
      picture = await step.evaluate(async (element) => {
        const look = () => ({
          camera: element.querySelector('svg[data-outlined-area] g')?.getAttribute('transform'),
          canvas: element.querySelector<HTMLCanvasElement>('canvas[role="application"]')?.toDataURL(),
        });
        const first = look();
        if (!first.camera || !first.canvas) return null;
        for (let frame = 0; frame < 10; frame += 1) {
          await new Promise((next) => requestAnimationFrame(next));
          const now = look();
          if (now.camera !== first.camera || now.canvas !== first.canvas) return null;
        }
        return first.canvas;
      });
      return picture !== null;
    })
    .toBe(true);
  return picture ?? '';
}

/** Reads or sets the dialog body's scroll position, from any element inside it. */
function scrollTopOf(inside: Locator, set?: number): Promise<number> {
  return inside.evaluate((element, value) => {
    let node: HTMLElement | null = element as HTMLElement;
    while (node && !(node.scrollHeight > node.clientHeight && getComputedStyle(node).overflowY === 'auto'))
      node = node.parentElement;
    if (!node) return -1;
    if (value !== undefined) node.scrollTop = value;
    return node.scrollTop;
  }, set);
}

test.describe('roll a dungeon', () => {
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 640, height: 900 },
    { width: 390, height: 844 },
  ]) {
    test(`the referee types a town, presses Enter, reads the stocking, and adds it at ${viewport.width}`, async ({
      crew,
    }) => {
      const ruth = await crew.person('Ruth', { viewport });
      const table = await ruth.client.createTable({ name: 'Fast roll' });
      await ruth.page.goto(`/tables/${table.id}`);
      const dialog = await openRoll(ruth.page);
      // Both roll buttons wait for a town.
      await expect(dialog.getByRole('button', { name: 'Roll and read' })).toHaveAttribute(
        'aria-disabled',
        'true',
      );
      await expect(dialog.getByRole('textbox', { name: 'Town' })).toBeFocused();
      await dialog.getByRole('textbox', { name: 'Town' }).fill('Hollin');
      const rolled = ruth.page.waitForResponse((response) => response.url().endsWith('/adventures/roll'));
      await ruth.page.keyboard.press('Enter');
      const dungeon = (await (await rolled).json()) as RolledDungeon;
      const name = payloadOf(dungeon).name;
      expect(name).toBe(dungeon.stocking.setting.name);

      const step = ruth.page.getByRole('dialog', { name });
      await expect(step).toBeVisible();
      // The title already names the setting, so no setting line repeats it.
      await expect(
        step.getByRole('paragraph').filter({ hasText: new RegExp(`^${dungeon.stocking.setting.name}$`) }),
      ).toHaveCount(0);
      const rooms = dungeon.stocking.levels[0]?.rooms ?? [];
      await expect(step.getByText(new RegExp(`^${rooms.length} rooms: `))).toBeVisible();
      if (viewport.width >= 640) {
        await expect(step.getByRole('table').getByRole('row')).toHaveCount(rooms.length + 1);
        // The map sits beside the rooms on a wide screen and above them on a narrow one.
        const map = await step.getByRole('application', { name: 'Map of level 1' }).boundingBox();
        const roomTable = await step.getByRole('table').boundingBox();
        if (map === null || roomTable === null) throw new Error('The map or the table has no box.');
        if (viewport.width >= 1100) expect(map.x + map.width).toBeLessThanOrEqual(roomTable.x);
        else expect(map.y + map.height).toBeLessThanOrEqual(roomTable.y);
      } else {
        await expect(step.getByRole('tab', { name: 'Rooms' })).toHaveAttribute('aria-selected', 'true');
        await expect(step.getByRole('list', { name: 'Level 1' }).getByRole('listitem')).toHaveCount(
          rooms.length,
        );
      }
      await step.getByRole('button', { name: 'Add to table' }).click();
      await expect(step).toHaveCount(0);
      // Focus is already back on the button that opened the dialog when the dialog is gone, as after Add unread.
      // A single read, not a retrying one, so focus that sits on the page for a moment fails the test.
      expect(await ruth.page.evaluate(() => document.activeElement?.textContent?.trim())).toBe(
        'Roll a dungeon',
      );
      const card = ruth.page
        .getByRole('radiogroup', { name: 'Adventure' })
        .getByRole('radio', { name: new RegExp(`^${name}`) });
      await expect(card).toBeChecked();
      await expect(card).toContainText('Random');
      await expect(card).toContainText('For characters of level 1');
      expect(await ruth.page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        viewport.width,
      );
    });
  }

  test('the referee picks a size, a level, and a setting, changes them, and rolls again', async ({
    crew,
  }) => {
    const ruth = await crew.person('Ruth');
    const table = await ruth.client.createTable({ name: 'More choices' });
    await ruth.page.goto(`/tables/${table.id}`);
    const dialog = await openRoll(ruth.page);
    await dialog.getByRole('textbox', { name: 'Town' }).fill('Hollin');
    await dialog.getByRole('button', { name: 'Show more' }).click();
    await expect(dialog.getByRole('button', { name: 'Show more' })).toHaveCount(0);
    await dialog.getByRole('radio', { name: 'Medium' }).click();
    await dialog.getByRole('spinbutton', { name: 'Dungeon level' }).fill('2');
    await dialog.getByRole('combobox', { name: 'Setting' }).click();
    await ruth.page.getByRole('option', { name: 'Temple' }).click();
    await dialog.getByRole('button', { name: 'Roll and read' }).click();

    const step = ruth.page.getByRole('dialog', { name: 'Temple' });
    await expect(step).toBeVisible();
    const levels = step.getByRole('radiogroup', { name: 'Level' });
    await expect(levels.getByRole('radio')).toHaveText(['Level 2', 'Level 3']);
    // The title names the setting, so no setting line repeats it.
    await expect(step.getByRole('paragraph').filter({ hasText: /^Temple$/ })).toHaveCount(0);

    await step.getByRole('button', { name: 'Change' }).click();
    const form = ruth.page.getByRole('dialog', { name: 'Roll a dungeon' });
    await expect(form.getByRole('textbox', { name: 'Town' })).toHaveValue('Hollin');
    await expect(form.getByRole('radio', { name: 'Medium' })).toBeChecked();
    await expect(form.getByRole('spinbutton', { name: 'Dungeon level' })).toHaveValue('2');
    await expect(form.getByRole('combobox', { name: 'Setting' })).toHaveText(/Temple/);
    await form.getByRole('button', { name: 'Roll and read' }).click();
    await expect(levels).toBeVisible();
    await levels.getByRole('radio', { name: 'Level 3' }).click();

    const again = ruth.page.waitForResponse((response) => response.url().endsWith('/adventures/roll'));
    await step.getByRole('button', { name: 'Roll again' }).click();
    const dungeon = (await (await again).json()) as RolledDungeon;
    // The new roll starts on its first level, with its own rooms.
    await expect(levels.getByRole('radio', { name: 'Level 2' })).toBeChecked();
    const first = dungeon.stocking.levels[0]?.rooms ?? [];
    await expect(step.getByRole('table').getByRole('row')).toHaveCount(first.length + 1);
    await step.getByRole('button', { name: 'Cancel' }).click();
    await expect(step).toHaveCount(0);
    expect((await ruth.client.listAdventures(table.id)).items.some((item) => item.source === 'rolled')).toBe(
      false,
    );
  });

  test('Add unread explains itself in a tooltip where the pointer hovers, and in a hint where it cannot', async ({
    crew,
  }) => {
    const sentence =
      'Adds the dungeon without showing you its rooms, so nobody at the table reads it before play.';
    const ruth = await crew.person('Ruth', { viewport: { width: 390, height: 844 } });
    const table = await ruth.client.createTable({ name: 'Explained' });
    await ruth.page.goto(`/tables/${table.id}`);
    let dialog = await openRoll(ruth.page);
    // Without a town the button says why it is off, so the test names one.
    await dialog.getByRole('textbox', { name: 'Town' }).fill('Hollin');
    // A pointer that hovers gets the tooltip, and the sentence is not on the page until it opens.
    await expect(dialog.getByText(sentence)).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Add unread' }).hover();
    await expect(ruth.page.getByRole('tooltip')).toHaveText(sentence);
    await ruth.page.keyboard.press('Escape');
    await ruth.page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    // Where nothing hovers, the sentence sits under the buttons once, and describes the button.
    // Chromium can't emulate `hover: none` through its media features, so the page reports it from a reload on.
    await ruth.page.addInitScript(() => {
      const real = window.matchMedia.bind(window);
      window.matchMedia = (query) => real(query === '(hover: none)' ? 'all' : query);
    });
    await ruth.page.reload();
    dialog = await openRoll(ruth.page);
    await dialog.getByRole('textbox', { name: 'Town' }).fill('Hollin');
    const hint = dialog.getByText(sentence);
    await expect(hint).toBeVisible();
    await expect(hint).toHaveCount(1);
    const unread = dialog.getByRole('button', { name: 'Add unread' });
    await expect(unread).toHaveAccessibleDescription(sentence);
    const hintBox = await hint.boundingBox();
    const buttonBox = await unread.boundingBox();
    if (hintBox === null || buttonBox === null) throw new Error('The hint or the button has no box.');
    expect(hintBox.y).toBeGreaterThan(buttonBox.y + buttonBox.height);
    expect(hintBox.x).toBeGreaterThanOrEqual(0);
    expect(hintBox.x + hintBox.width).toBeLessThanOrEqual(390);
    await screenshot(ruth.page, 'roll-add-unread-hint-phone');
  });

  test('an unread dungeon reaches no browser, and reading it later takes a confirmation', async ({
    crew,
  }) => {
    const ruth = await crew.person('Ruth', { record: true });
    const sam = await crew.person('Sam', { record: true });
    const table = await ruth.client.createTable({ name: 'Unread' });
    await sam.client.joinTable(table.invite_code);
    await ruth.page.goto(`/tables/${table.id}`);
    await sam.page.goto(`/tables/${table.id}`);
    // Sam, a player, has no roll button: the adventure panel is a referee's.
    await expect(sam.page.getByRole('button', { name: 'Roll a dungeon' })).toHaveCount(0);

    let dialog = await openRoll(ruth.page);
    await dialog.getByRole('textbox', { name: 'Town' }).fill('Hollin');
    await dialog.getByRole('textbox', { name: 'Name' }).fill('The Sealed Halls');
    await dialog.getByRole('button', { name: 'Show more' }).click();
    await dialog.getByRole('radio', { name: 'Medium' }).click();
    await dialog.getByRole('button', { name: 'Add unread' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(
      ruth.page
        .getByRole('region', { name: 'Notifications' })
        .getByRole('listitem')
        .filter({ hasText: 'The Sealed Halls is ready to play' }),
    ).toBeVisible();
    await expect(ruth.page.getByRole('button', { name: 'Roll a dungeon' })).toBeFocused();
    const adventures = ruth.page.getByRole('radiogroup', { name: 'Adventure' });
    const sealed = adventures.getByRole('radio', { name: /^The Sealed Halls/ });
    await expect(sealed).toBeChecked();
    await expect(sealed).toContainText('Random');
    await expect(sealed).toContainText('Unread');

    // Two unnamed rolls with the same setting: the second is named after the town.
    for (let index = 0; index < 2; index += 1) {
      dialog = await openRoll(ruth.page);
      await dialog.getByRole('textbox', { name: 'Town' }).fill('Hollin');
      await dialog.getByRole('button', { name: 'Show more' }).click();
      await dialog.getByRole('combobox', { name: 'Setting' }).click();
      await ruth.page.getByRole('option', { name: 'Temple' }).click();
      await dialog.getByRole('button', { name: 'Add unread' }).click();
      await expect(dialog).toHaveCount(0);
    }
    await expect(adventures.getByRole('radio', { name: /^Temple near Hollin/ })).toContainText('Unread');
    const temple = adventures.getByRole('radio', { name: /^Temple Random/ });
    await expect(temple).toContainText('Unread');
    // An unread card shows no setting, so its name is the only "Temple" on it.
    expect(((await temple.textContent()) ?? '').match(/Temple/g)).toHaveLength(1);

    expect(leaks(ruth.received, 'referee')).toEqual([]);
    expect(leaks(sam.received, 'player')).toEqual([]);

    // Reading it later: a cancelled confirmation changes nothing.
    const read = ruth.page.getByRole('button', { name: 'Read the stocking of The Sealed Halls' });
    await read.click();
    const confirm = ruth.page.getByRole('alertdialog', { name: 'Read the stocking?' });
    await expect(confirm).toContainText(
      "This marks The Sealed Halls as read for every referee at this table. You can't undo it.",
    );
    await confirm.getByRole('button', { name: 'Cancel' }).click();
    await expect(sealed).toContainText('Unread');
    expect(leaks(ruth.received, 'referee')).toEqual([]);

    await read.click();
    await confirm.getByRole('button', { name: 'Read the stocking' }).click();
    const sheet = ruth.page.getByRole('dialog', { name: 'The Sealed Halls' });
    await expect(sheet.getByRole('radiogroup', { name: 'Level' })).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Roll again' })).toHaveCount(0);
    await expect(sheet.getByRole('button', { name: 'Change' })).toHaveCount(0);
    await sheet.getByRole('button', { name: 'Close' }).last().click();
    await expect(sealed).not.toContainText('Unread');

    await expect
      .poll(async () =>
        (await ruth.client.getFeed(table.id)).entries.some(
          (entry) => entry.kind === 'system' && entry.code === 'stocking_read',
        ),
      )
      .toBe(true);
    expect(JSON.stringify((await sam.client.getFeed(table.id)).entries)).not.toContain('Sealed Halls');
    expect(leaks(sam.received, 'player')).toEqual([]);
  });

  test('a game on an unread dungeon starts with the lens off, and the key shows the stocking', async ({
    crew,
  }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const table = await ruth.client.createTable({ name: 'Unread game' });
    await sam.client.joinTable(table.invite_code);
    const wren = await createCharacter(sam.client, { name: 'Wren', classId: 'thief' }, table.id);
    await sam.client.addToRoster(table.id, wren.id);
    const unread = await ruth.client.rollDungeon(table.id, {
      name: 'The Sealed Halls',
      town: 'Hollin',
      size: 'medium',
      unread: true,
    });
    await ruth.seedGameStart(1981);
    await ruth.page.goto(`/tables/${table.id}`);
    await ruth.page
      .getByRole('radiogroup', { name: 'Adventure' })
      .getByRole('radio', { name: /^The Sealed Halls/ })
      .check();
    await ruth.page.getByRole('button', { name: 'Start game' }).click();

    await expect(scenePanel(ruth.page).getByRole('heading', { name: 'Hollin', level: 2 })).toBeVisible({
      timeout: 20_000,
    });
    const toast = ruth.page
      .getByRole('region', { name: 'Notifications' })
      .getByRole('listitem')
      .filter({ hasText: 'Your referee lens is off, so the map shows only what the party finds' });
    await expect(toast).toBeVisible();
    const panels = ruth.page.getByRole('tablist', { name: 'Table panels' });
    await expect(panels.getByRole('tab', { name: 'Referee' })).toHaveCount(0);
    await ruth.page.getByRole('button', { name: 'Switch it on' }).click();
    await expect(panels.getByRole('tab', { name: 'Referee' })).toBeVisible();

    const key = await openRefereeSection(ruth.page, 'key');
    const { stocking } = await ruth.client.getGameStocking(table.id);
    await expect(key.getByText(`Setting: ${stocking?.setting.name ?? ''}`)).toBeVisible();
    await expect(key.getByText('Special', { exact: true }).first()).toBeVisible();
    expect(unread.unread).toBe(true);

    // A reload keeps the lens as Ruth set it.
    await ruth.page.reload();
    await expect(
      ruth.page.getByRole('tablist', { name: 'Table panels' }).getByRole('tab', { name: 'Referee' }),
    ).toBeVisible({
      timeout: 20_000,
    });
    await expect(toast).toHaveCount(0);
  });

  test('the current location of a special room says it is the referee to describe', async ({ crew }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const table = await ruth.client.createTable({ name: 'Special room' });
    await sam.client.joinTable(table.invite_code);
    const wren = await createCharacter(sam.client, { name: 'Wren', classId: 'thief' }, table.id);
    await sam.client.addToRoster(table.id, wren.id);
    // Roll until the first level has a special room, then add it read.
    let rolled: RolledDungeon | null = null;
    let special: StockingRoom | undefined;
    for (let tries = 0; tries < 10 && special === undefined; tries += 1) {
      rolled = await ruth.client.rollDungeon(table.id, { name: 'The Open Halls', town: 'Hollin' });
      special = rolled.stocking.levels[0]?.rooms.find((room) => room.contents === 'special');
    }
    if (rolled === null || special === undefined) throw new Error('No roll had a special room.');
    const listing = await ruth.client.addRolledDungeon(table.id, rolled);
    await ruth.client.startGame(table.id, { adventure_id: listing.id, seed: 1981 });
    const payload = payloadOf(rolled);
    const dungeon = payload.dungeons[0];
    const area = dungeon?.levels[0]?.areas.find((candidate) => candidate.id === special?.area_id);
    const cell = area?.cells[0];
    if (dungeon === undefined || cell === undefined) throw new Error('The special room has no cell.');
    await placeParty(ruth.client, table.id, {
      dungeon: dungeon.id,
      level: 1,
      x: cell[0] ?? 0,
      y: cell[1] ?? 0,
    });

    await ruth.page.goto(`/tables/${table.id}`);
    const now = await openRefereeSection(ruth.page, 'now');
    await expect(now.getByText('Special', { exact: true })).toBeVisible();
    await expect(now.getByText('You describe this room.')).toBeVisible();
  });

  test('the current location of a trap room names its example trap, and the player never receives it', async ({
    crew,
  }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam', { record: true });
    const table = await ruth.client.createTable({ name: 'Trap room' });
    await sam.client.joinTable(table.invite_code);
    const wren = await createCharacter(sam.client, { name: 'Wren', classId: 'thief' }, table.id);
    await sam.client.addToRoster(table.id, wren.id);
    // The roll's dice decide the rooms and the server sends no seed, so roll until the first level has a trap
    // room with an example, then add the dungeon read.
    let rolled: RolledDungeon | null = null;
    let trapRoom: StockingRoom | undefined;
    for (let tries = 0; tries < 20 && trapRoom === undefined; tries += 1) {
      rolled = await ruth.client.rollDungeon(table.id, { name: 'The Trapped Halls', town: 'Hollin' });
      trapRoom = rolled.stocking.levels[0]?.rooms.find(
        (room) => room.contents === 'trap' && room.trap_example !== null,
      );
    }
    if (rolled === null || trapRoom === undefined) throw new Error('No roll had a trap room.');
    const listing = await ruth.client.addRolledDungeon(table.id, rolled);
    await ruth.client.startGame(table.id, { adventure_id: listing.id, seed: 1981 });
    const dungeon = payloadOf(rolled).dungeons[0];
    const area = dungeon?.levels[0]?.areas.find((candidate) => candidate.id === trapRoom?.area_id);
    const cell = area?.cells[0];
    if (dungeon === undefined || cell === undefined) throw new Error('The trap room has no cell.');
    await placeParty(ruth.client, table.id, {
      dungeon: dungeon.id,
      level: 1,
      x: cell[0] ?? 0,
      y: cell[1] ?? 0,
    });

    await ruth.page.goto(`/tables/${table.id}`);
    await sam.page.goto(`/tables/${table.id}`);
    const now = await openRefereeSection(ruth.page, 'now');
    const example = trapRoom.trap_example?.name ?? '';
    await expect(now.getByRole('radiogroup', { name: 'Trap state: Room trap' })).toBeVisible();
    await expect(now.getByText(`Example trap: ${example}`)).toBeVisible();
    await screenshot(ruth.page, 'referee-example-trap');

    // Sam's page and frames have no trace of it.
    await expect(sam.page.getByRole('tablist', { name: 'Table panels' })).toBeVisible();
    await expect(sam.page.getByText(/Example trap/)).toHaveCount(0);
    const frames = sam.received.join('\n');
    expect(frames.length).toBeGreaterThan(0);
    expect(frames).not.toContain('trap_example');
  });

  test('a player is refused every stocking route', async ({ crew }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const table = await ruth.client.createTable({ name: 'Refusals' });
    await sam.client.joinTable(table.invite_code);
    const unread = await ruth.client.rollDungeon(table.id, { town: 'Hollin', unread: true });
    const code = (request: Promise<unknown>) =>
      request.then(
        () => 'answered',
        (error: unknown) => (isProblem(error, 'referee_required') ? 'referee_required' : String(error)),
      );
    expect(await code(sam.client.getStocking(table.id, unread.id))).toBe('referee_required');
    expect(await code(sam.client.readStocking(table.id, unread.id))).toBe('referee_required');
    expect(await code(sam.client.getGameStocking(table.id))).toBe('referee_required');
  });

  test('a refused roll shows a banner and keeps the form', async ({ crew }) => {
    const ruth = await crew.person('Ruth');
    crew.allowIssues(/400|Bad Request/);
    const table = await ruth.client.createTable({ name: 'Refused roll' });
    const refusal = await ruth.client.rollDungeon(table.id, { name: 'x'.repeat(201), town: 'Hollin' }).then(
      () => 'answered',
      (error: unknown) => (isProblem(error, 'validation_error') ? 'validation_error' : String(error)),
    );
    expect(refusal).toBe('validation_error');
    // The form's own limit stops a long name, so the browser's request is refused on the way.
    await ruth.page.route(/\/adventures\/roll$/, (route) =>
      route.fulfill({
        status: 422,
        contentType: 'application/problem+json',
        body: JSON.stringify({
          type: 'about:blank',
          title: 'Unprocessable Entity',
          status: 422,
          code: 'content_invalid',
          detail: 'The game service refused these choices.',
          engine_detail: 'setting: unknown id',
        }),
      }),
    );
    crew.allowIssues(/422|Unprocessable/);
    await ruth.page.goto(`/tables/${table.id}`);
    const dialog = await openRoll(ruth.page);
    await dialog.getByRole('textbox', { name: 'Town' }).fill('Hollin');
    await dialog.getByRole('button', { name: 'Roll and read' }).click();
    await expect(dialog.getByText("The dungeon couldn't be rolled")).toBeVisible();
    await expect(dialog.getByRole('textbox', { name: 'Town' })).toHaveValue('Hollin');
  });

  test('a checked file lists the fields the game ignores, and still uploads', async ({ crew }, testInfo) => {
    const ruth = await crew.person('Ruth');
    const table = await ruth.client.createTable({ name: 'Unknown fields' });
    await ruth.page.goto(`/tables/${table.id}`);
    const document = JSON.parse(
      readFileSync(resolve(REPO_ROOT, 'adventures/the-toll-bridge.json'), 'utf8'),
    ) as {
      payload: Record<string, unknown>;
    };
    document.payload.name = 'The Toll, misspelt';
    document.payload.hookz = [];
    const path = testInfo.outputPath('misspelt.json');
    writeFileSync(path, JSON.stringify(document));
    const chooser = ruth.page.waitForEvent('filechooser');
    await ruth.page.getByRole('button', { name: 'Upload an adventure' }).click();
    await (await chooser).setFiles(path);
    await expect(ruth.page.getByText('The Toll, misspelt is a valid adventure')).toBeVisible();
    await expect(ruth.page.getByText('1 unknown field', { exact: true })).toBeVisible();
    await ruth.page.getByRole('button', { name: 'Unknown fields' }).click();
    await expect(ruth.page.getByText('The game ignores these fields.')).toBeVisible();
    await expect(ruth.page.getByText('hookz', { exact: true })).toBeVisible();
    await ruth.page.getByRole('button', { name: 'Add adventure' }).click();
    await expect(
      ruth.page
        .getByRole('radiogroup', { name: 'Adventure' })
        .getByRole('radio', { name: /^The Toll, misspelt/ }),
    ).toBeVisible();
  });
});

test.describe('the map in the stocking step', () => {
  test('choosing a room centres the map on it and outlines it, and another level redraws the map', async ({
    crew,
  }) => {
    const ruth = await crew.person('Ruth');
    const table = await ruth.client.createTable({ name: 'Map' });
    await ruth.page.goto(`/tables/${table.id}`);
    const { step, dungeon } = await rollMedium(ruth.page);
    const map = step.getByRole('application', { name: 'Map of level 1' });
    await expect(map).toBeVisible();
    await expect(step.getByRole('group', { name: 'Map view' }).getByRole('button')).toHaveCount(2);

    const room = step.getByRole('table').getByRole('button', { name: '1-4', exact: true });
    await expect(room).toHaveAttribute('aria-pressed', 'false');
    await room.click();
    await expect(room).toHaveAttribute('aria-pressed', 'true');
    await expect(step.locator('svg[data-outlined-area]')).toHaveAttribute(
      'data-outlined-area',
      areaIdOf(dungeon, '1-4'),
    );
    // The room is under the centre of the map, and pointing at it marks its row.
    await expectCentredOn(ruth.page, step, '1-4');
    await expect(room).toHaveAttribute('data-hovered', 'true');
    // The tooltip leaves the room's monsters to the row.
    await expect(step.getByRole('tooltip')).not.toContainText('Encounter');
    // The row marks the room under the pointer, so the map draws no cell marker of its own.
    const pointedAt = await stillPicture(step);

    await ruth.page.mouse.move(0, 0);
    await expect(room).not.toHaveAttribute('data-hovered', 'true');
    expect((await stillPicture(step)) === pointedAt, 'the map looks the same without the pointer').toBe(true);
    const level1 = await map.screenshot();
    await step.getByRole('radiogroup', { name: 'Level' }).getByRole('radio', { name: 'Level 2' }).click();
    const map2 = step.getByRole('application', { name: 'Map of level 2' });
    await expect(map2).toBeVisible();
    // The drawing changed, and level 2's names are on it.
    await expect.poll(async () => (await map2.screenshot()).equals(level1)).toBe(false);
    await expect(map2).not.toHaveAttribute('data-area-names', '0');
    await expect(step.getByRole('table').getByRole('button', { name: '2-1', exact: true })).toBeVisible();
    await expect(step.getByRole('table').getByRole('button', { pressed: true })).toHaveCount(0);
    await expect(step.locator('svg[data-outlined-area]')).toHaveCount(0);
  });

  test('on a phone the step opens on the rooms, and choosing a room shows it on the map', async ({
    crew,
  }) => {
    const ruth = await crew.person('Ruth', { viewport: { width: 390, height: 844 } });
    const table = await ruth.client.createTable({ name: 'Phone map' });
    await ruth.page.goto(`/tables/${table.id}`);
    const { step, dungeon } = await rollMedium(ruth.page);
    await expect(step.getByRole('tab', { name: 'Rooms' })).toHaveAttribute('aria-selected', 'true');
    await expect(step.getByRole('application')).toHaveCount(0);
    await step
      .getByRole('list', { name: 'Level 1' })
      .getByRole('button', { name: '1-4', exact: true })
      .click();
    await expect(step.getByRole('tab', { name: 'Map' })).toHaveAttribute('aria-selected', 'true');
    // The map takes focus, so its arrow keys pan around the chosen room.
    await expect(step.getByRole('application', { name: 'Map of level 1' })).toBeFocused();
    await expect(step.locator('svg[data-outlined-area]')).toHaveAttribute(
      'data-outlined-area',
      areaIdOf(dungeon, '1-4'),
    );
    await expectCentredOn(ruth.page, step, '1-4');
    expect(await ruth.page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    // Another level keeps the map tab.
    await step.getByRole('radiogroup', { name: 'Level' }).getByRole('radio', { name: 'Level 2' }).click();
    await expect(step.getByRole('application', { name: 'Map of level 2' })).toBeVisible();
    await expect(step.getByRole('tab', { name: 'Map' })).toHaveAttribute('aria-selected', 'true');
  });

  test('Tab reaches the map, and the arrow keys pan it', async ({ crew }) => {
    const ruth = await crew.person('Ruth');
    const table = await ruth.client.createTable({ name: 'Keyboard map' });
    await ruth.page.goto(`/tables/${table.id}`);
    const { step } = await rollMedium(ruth.page);
    const map = step.getByRole('application', { name: 'Map of level 1' });
    await expect(map).toBeVisible();
    for (let presses = 0; presses < 8; presses += 1) {
      if (await map.evaluate((element) => element === document.activeElement)) break;
      await ruth.page.keyboard.press('Tab');
    }
    await expect(map).toBeFocused();
    const before = await map.screenshot();
    // The map pans while an arrow key is held, as on the play map.
    await ruth.page.keyboard.down('ArrowRight');
    await expect.poll(async () => (await map.screenshot()).equals(before)).toBe(false);
    await ruth.page.keyboard.up('ArrowRight');

    // Plus and minus zoom, and so do the zoom buttons.
    for (const key of ['+', '-']) {
      const shown = await map.screenshot();
      await ruth.page.keyboard.press(key);
      await expect.poll(async () => (await map.screenshot()).equals(shown)).toBe(false);
    }
    for (const name of ['Zoom in', 'Zoom out']) {
      const shown = await map.screenshot();
      await step.getByRole('group', { name: 'Map view' }).getByRole('button', { name }).click();
      await ruth.page.mouse.move(0, 0);
      await expect.poll(async () => (await map.screenshot()).equals(shown)).toBe(false);
    }
  });

  test('at 640 the map opens with the room names drawn', async ({ crew }) => {
    const ruth = await crew.person('Ruth', { viewport: { width: 640, height: 900 } });
    const table = await ruth.client.createTable({ name: 'Names' });
    await ruth.page.goto(`/tables/${table.id}`);
    const { step, dungeon } = await rollMedium(ruth.page);
    const map = step.getByRole('application', { name: 'Map of level 1' });
    const rooms = dungeon.stocking.levels[0]?.rooms.length ?? 0;
    await expect.poll(async () => Number(await map.getAttribute('data-area-names'))).toBeGreaterThan(0);
    const names = Number(await map.getAttribute('data-area-names'));
    // Every name shows, or the map grew past its 280 pixels toward the height where they would (as far as half the
    // window, or as far as its width lets a taller map help), and the names that fit inside their rooms show.
    const box = await map.boundingBox();
    if (names < rooms) expect(box?.height ?? 0).toBeGreaterThan(280);
    else expect(names).toBe(rooms);
  });

  test('pointing at a room on the map brings its row out from under the map at 800', async ({ crew }) => {
    const ruth = await crew.person('Ruth', { viewport: { width: 800, height: 900 } });
    const table = await ruth.client.createTable({ name: 'Reveal' });
    await ruth.page.goto(`/tables/${table.id}`);
    const { step } = await rollMedium(ruth.page);
    const map = step.getByRole('application', { name: 'Map of level 1' });
    const row = step.getByRole('table').getByRole('button', { name: '1-1', exact: true });
    await row.click();
    await expectCentredOn(ruth.page, step, '1-1');
    // Scroll the rooms to the end, so row 1-1 sits under the map, then point at room 1-1 again.
    await ruth.page.mouse.move(0, 0);
    await scrollTopOf(map, 100_000);
    await expectCentredOn(ruth.page, step, '1-1');
    await expect(row).toHaveAttribute('data-hovered', 'true');
    await expect
      .poll(async () => {
        const mapBox = await map.boundingBox();
        const rowBox = await row.boundingBox();
        return mapBox !== null && rowBox !== null && rowBox.y >= mapBox.y + mapBox.height;
      })
      .toBe(true);
  });

  test('on a phone the rooms keep their place after a visit to the map', async ({ crew }) => {
    const ruth = await crew.person('Ruth', { viewport: { width: 390, height: 844 } });
    const table = await ruth.client.createTable({ name: 'Phone place' });
    await ruth.page.goto(`/tables/${table.id}`);
    const { step, dungeon } = await rollMedium(ruth.page);
    const list = step.getByRole('list', { name: 'Level 1' });
    const scrolled = await scrollTopOf(list, 100_000);
    expect(scrolled).toBeGreaterThan(0);
    const last = dungeon.stocking.levels[0]?.rooms.at(-1)?.name ?? '';
    await list.getByRole('button', { name: last, exact: true }).click();
    await expect(step.getByRole('tab', { name: 'Map' })).toHaveAttribute('aria-selected', 'true');
    await step.getByRole('tab', { name: 'Rooms' }).click();
    await expect.poll(() => scrollTopOf(step.getByRole('list', { name: 'Level 1' }))).toBe(scrolled);
  });
});
