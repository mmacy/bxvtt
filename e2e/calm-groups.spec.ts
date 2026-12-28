/**
 * Calm groups, in The Toll Road: parting from one, its row in the room, going up to it again, a walk past it, and a trap
 * that carries the party away during the meeting. Alone, with a friend, at 390 by 844, and at a table with a referee. The
 * two samples' calm rooms show how the page column shares its height.
 */
import type { Page } from '@playwright/test';
import { describeViolations, liveTexts, seriousViolations } from './support/a11y';
import { SCREENS_DIR } from './support/env';
import { expect, test } from './support/fixtures';
import {
  force,
  gameOnTheRoad,
  openGame,
  startGameWithNoReferee,
  tollRoad,
  tollWithoutMap,
} from './support/game';
import { dungeonMap, expectPartyAt, openScene, scenePanel } from './support/map';
import { ADVENTURES, enterDungeon, openTable, placeParty, send, setupTable } from './support/table';

const PHONE = { viewport: { width: 390, height: 844 } };
const LINE = 'Two keepers play dice on a barrel.';

const encounter = (page: Page) => page.getByRole('region', { name: 'Encounter' });
const things = (page: Page) => scenePanel(page).getByRole('list', { name: 'Things here' });
const row = (page: Page, words: string) => things(page).getByRole('listitem').filter({ hasText: words });
const story = (page: Page) => page.getByRole('region', { name: 'Story' });
/** The line beside the party's actions. */
const line = (page: Page) => page.locator('[data-status-line]');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

/** Walks to a place from the Go to menu. */
async function goTo(page: Page, name: RegExp): Promise<void> {
  await button(page, 'Go to').click();
  await page.getByRole('menuitem', { name }).click();
}

test('the party parts from a calm group, and goes up to it again, by keyboard', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const { page, client } = wren;
  const { tableId } = await gameOnTheRoad({ starter: wren });
  await openGame(page, tableId);
  await send(client, tableId, { command_type: 'move_party', direction: 'east' });

  await expect(encounter(page).getByText(LINE)).toBeVisible();
  await expect(encounter(page).getByText('Indifferent')).toBeVisible();
  // The room's things keep their buttons beside calm creatures.
  await expect(row(page, 'A slate').getByRole('button', { name: 'Read the slate' })).toBeEnabled();
  await expect(button(page, 'Approach')).toHaveCount(0);
  expect(describeViolations(await seriousViolations(page, test.info(), 'a calm meeting'))).toEqual([]);
  await page.screenshot({ path: `${SCREENS_DIR}/calm-meeting.png` });

  await button(page, 'Part ways').focus();
  await page.keyboard.press('Enter');
  await expect(encounter(page)).toHaveCount(0);
  await expect(line(page)).toHaveText('The party leaves the toll-keepers.');
  await expect(page.locator('[data-scene-title]:visible')).toBeFocused();
  await expect(things(page).getByRole('listitem').first()).toHaveText(LINE);
  await expect(row(page, 'Toll-keepers')).toContainText('×2');
  await expect(story(page).getByText(LINE)).toHaveCount(0);
  await expect(row(page, 'Toll-keepers').getByText('Indifferent')).toBeVisible();
  expect(describeViolations(await seriousViolations(page, test.info(), 'a calm group in a room'))).toEqual(
    [],
  );
  await page.screenshot({ path: `${SCREENS_DIR}/calm-room.png` });

  await button(page, 'Approach').focus();
  await page.keyboard.press('Enter');
  await expect(encounter(page).getByRole('heading', { name: 'The party meets' })).toBeFocused();
  await expect(button(page, 'Approach')).toHaveCount(0);
  await expect(line(page)).toHaveText('');
});

const LONG_ROOM =
  'A long counting room runs the width of the bridge tower. Ledgers stand in rows on shelves of black oak, and coins lie sorted by size in shallow trays. A narrow window looks down the road, and a brazier smokes in the corner under a painted map of the valley. The floor is worn in a line from the door to the desk, where a high stool stands empty, and three lamps hang from a beam that has been cut with the years of the toll.';
const LONG_LINE =
  'Two keepers play dice on a barrel, and neither looks up until the game is done. The older one keeps the count on a knotted cord, and the younger has a bandaged hand and a new pair of boots.';
const LONG_SLATE =
  'A slate on a hook has the tolls in chalk: a copper for a foot, two for a hoof, a silver for a wheel, and nothing for the dead. Somebody has rubbed out the last line and written it again in a smaller hand.';

/**
 * What of the room's list and of the story a person can see. `spare` is the height that the story has beyond its least,
 * and `next` is the height of the first row that doesn't show.
 */
function columnNow(page: Page) {
  return page.evaluate(() => {
    const inside = (box: DOMRect, frame: DOMRect) =>
      box.top >= frame.top - 1 && box.bottom <= frame.bottom + 1 && box.height > 0;
    const list = document.querySelector('ul[aria-label="Things here"]');
    const block = list?.closest('section')?.getBoundingClientRect();
    const rows = [...(list?.children ?? [])].map((row) =>
      getComputedStyle(row).visibility === 'hidden'
        ? 'out'
        : block !== undefined && inside(row.getBoundingClientRect(), block)
          ? 'whole'
          : 'cut',
    );
    // The story's lines of text that show whole.
    const story = document.querySelector('[data-story-lines]');
    const boxes: DOMRect[] = [];
    if (story !== null) {
      const frame = story.getBoundingClientRect();
      const texts = document.createTreeWalker(story, NodeFilter.SHOW_TEXT);
      while (texts.nextNode()) {
        const range = document.createRange();
        range.selectNodeContents(texts.currentNode);
        for (const box of range.getClientRects()) if (inside(box, frame)) boxes.push(box);
      }
    }
    let lines = 0;
    let bottom = -Infinity;
    for (const box of boxes.sort((a, b) => a.bottom - b.bottom)) {
      if (box.top < bottom - 4) continue;
      lines += 1;
      bottom = box.bottom;
    }
    const scrolls = [...document.querySelectorAll('[data-room], [data-room] > div')].some(
      (each) => each.scrollHeight > each.clientHeight + 1,
    );
    const spare =
      story === null ? 0 : story.clientHeight - Number.parseFloat(getComputedStyle(story).minHeight);
    const next = list?.children[rows.indexOf('out')]?.getBoundingClientRect().height ?? null;
    return { rows, lines, scrolls, spare, next };
  });
}

/**
 * Expects whole rows, with **Show more** under them when some don't show, and a row left out only when the story has no
 * height to give it.
 */
async function expectWholeRows(page: Page): Promise<void> {
  const more = scenePanel(page).locator('[aria-controls]').filter({ hasText: 'Show more' });
  await expect
    .poll(async () => {
      const { rows, scrolls, spare, next } = await columnNow(page);
      const marked = (await more.last().count()) > 0 && (await more.last().boundingBox());
      const under = (await things(page).boundingBox())?.y ?? 0;
      return {
        cut: rows.includes('cut') || scrolls,
        some: rows.includes('whole'),
        early: next !== null && spare >= next,
        marked: !rows.includes('out') || (marked !== false && marked !== null && marked.y > under),
      };
    })
    .toEqual({ cut: false, some: true, early: false, marked: true });
}

/** Expects each **Show more** in the page column to show more of the part that it opens. */
async function expectMoreReveals(page: Page): Promise<void> {
  const column = page.locator('[data-room], [data-encounter-panel]');
  const parts = await column
    .getByRole('button', { name: 'Show more' })
    .evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-controls')));
  for (const id of parts) {
    const toggle = column.locator(`button[aria-controls="${id}"]`);
    const height = async () => (await page.locator(`[id="${id}"]`).boundingBox())?.height ?? 0;
    const folded = await height();
    await toggle.click();
    await expect(toggle).toHaveText('Show less');
    await expect.poll(height).toBeGreaterThan(folded + 10);
    await toggle.click();
    await expect.poll(height).toBeLessThan(folded + 1);
  }
}

const CALM_ROOMS = [
  {
    room: 'the counting room',
    adventure: tollWithoutMap(),
    spot: { dungeon: 'bridge', level: 1, x: 12, y: 5 },
    groups: ['Ink-stained clerk', 'Bandit'],
    thing: 'A ledger lies open',
  },
  {
    room: 'the Drain Folk warren',
    adventure: ADVENTURES.bell,
    spot: { dungeon: 'priory', level: 1, x: 25, y: 7 },
    groups: ['Kobolds'],
    thing: 'one dried frog',
  },
];

for (const { room, adventure, spot, groups, thing } of CALM_ROOMS)
  for (const kind of ['alone', 'at a table'] as const)
    test(`${kind} in ${room} at 1280 by 720, the column cuts no row, and the story keeps three lines`, async ({
      crew,
    }) => {
      const sam = await crew.person('Sam', { viewport: { width: 1280, height: 720 } });
      const { page, client } = sam;
      let tableId: string;
      if (kind === 'alone') {
        const started = await startGameWithNoReferee({ starter: sam, adventure });
        tableId = started.tableId;
        await enterDungeon(client, tableId, spot.dungeon);
        await force(sam, started, [
          {
            command_type: 'place_party',
            location: {
              kind: 'dungeon',
              dungeon_id: spot.dungeon,
              level_number: spot.level,
              position: [spot.x, spot.y],
              facing: 'north',
            },
          },
        ]);
      } else {
        const ruth = await crew.person('Ruth');
        const setup = await setupTable({
          referee: ruth,
          players: [sam],
          party: [{ owner: sam, name: 'Flarg', classId: 'fighter' }],
          adventure,
          seed: 7,
        });
        tableId = setup.table.id;
        await enterDungeon(client, tableId, spot.dungeon);
        await placeParty(ruth.client, tableId, spot);
      }
      if (kind === 'alone') await openGame(page, tableId);
      else await openTable(page, `/tables/${tableId}`);
      await send(client, tableId, { command_type: 'open_door', direction: 'north' });
      const game = await send(client, tableId, { command_type: 'move_party', direction: 'north' });
      expect(game.view.encounter?.stance).toBe('indifferent');

      const met = encounter(page);
      await expect(met.getByRole('heading', { name: 'The party meets' })).toBeInViewport({ ratio: 1 });
      await expectWholeRows(page);
      await expect(met.getByText('Indifferent', { exact: true })).toBeInViewport({ ratio: 1 });
      for (const name of groups)
        await expect(met.getByText(new RegExp(`^${name}`))).toBeInViewport({ ratio: 1 });
      for (const name of ['Talk', 'Wait', 'Flee', 'Fight', 'Part ways'])
        await expect(met.getByRole('button', { name, exact: true })).toBeInViewport({ ratio: 1 });
      await expect.poll(async () => (await columnNow(page)).lines).toBeGreaterThanOrEqual(3);
      if (kind === 'alone') await expect(row(page, thing)).toBeInViewport({ ratio: 1 });

      // What the block leaves out comes back with Show more, and the column scrolls to it.
      const intro = met.locator('[aria-label="Groups the party meets"] li').first();
      const short = (await intro.boundingBox())?.height ?? 0;
      await met.getByRole('button', { name: 'Show more' }).click();
      await expect.poll(async () => (await intro.boundingBox())?.height ?? 0).toBeGreaterThan(short + 20);
      await button(page, 'Part ways').scrollIntoViewIfNeeded();
      await expect(button(page, 'Part ways')).toBeInViewport({ ratio: 1 });
      await met.getByRole('button', { name: 'Show less' }).click();
      await expectWholeRows(page);
      await expectMoreReveals(page);

      await button(page, 'Part ways').click();
      await expect(met).toHaveCount(0);
      await expect(row(page, groups[0] ?? '')).toBeInViewport({ ratio: 1 });
      await expectWholeRows(page);
      await expectMoreReveals(page);
      if (kind === 'alone') await expect(row(page, thing)).toBeInViewport({ ratio: 1 });
      await expect.poll(async () => (await columnNow(page)).lines).toBeGreaterThanOrEqual(3);
    });

test('Show more under the things opens the whole list, by keyboard, and on a phone too', async ({ crew }) => {
  const wren = await crew.person('Wren', { viewport: { width: 1280, height: 600 } });
  const { page, client } = wren;
  const started = await startGameWithNoReferee({ starter: wren, adventure: tollWithoutMap() });
  const { tableId } = started;
  await enterDungeon(client, tableId, 'bridge');
  await force(wren, started, [
    {
      command_type: 'place_party',
      location: {
        kind: 'dungeon',
        dungeon_id: 'bridge',
        level_number: 1,
        position: [12, 5],
        facing: 'north',
      },
    },
  ]);
  await send(client, tableId, { command_type: 'open_door', direction: 'north' });
  await send(client, tableId, { command_type: 'move_party', direction: 'north' });
  await send(client, tableId, { command_type: 'part_ways' });
  await openGame(page, tableId);
  const ledger = row(page, 'A ledger lies open').getByRole('button', { name: 'Use' });
  for (const [width, height] of [
    [1280, 600],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    if (width === 390) await openScene(page);
    await expectWholeRows(page);
    // Nobody reaches a row that doesn't show.
    await expect(ledger).toHaveCount(0);
    const more = scenePanel(page).getByRole('button', { name: 'Show more' }).last();
    await more.focus();
    await page.keyboard.press('Enter');
    const less = scenePanel(page).getByRole('button', { name: 'Show less' });
    await expect(less).toBeFocused();
    await ledger.scrollIntoViewIfNeeded();
    await expect(ledger).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: `${SCREENS_DIR}/calm-room-open-${width}.png` });
    await less.click();
    await expect(more).toBeFocused();
    await expectWholeRows(page);
  }
});

test("beside a calm group each thing's line shows whole, and a list that goes on says so", async ({
  crew,
}) => {
  const wren = await crew.person('Wren');
  const { page, client } = wren;
  const text = JSON.stringify(tollRoad())
    .replace('A bar lies across two posts.', LONG_ROOM)
    .replaceAll(LINE, LONG_LINE)
    .replace('A slate has the tolls in chalk.', LONG_SLATE);
  const road = JSON.parse(text, (_key, value: { description?: string; use?: object; uses?: object[] }) => {
    // The slate has two uses, so the menu on a phone names it over them.
    if (value?.description !== LONG_SLATE || value.use === undefined) return value;
    const { use, ...slate } = value;
    return {
      ...slate,
      uses: [
        { ...use, id: 'read' },
        { ...use, id: 'wipe', label: 'Wipe the slate' },
      ],
    };
  }) as ReturnType<typeof tollRoad>;
  const { adventure } = await client.addPlayableAdventure(road);
  const { tableId } = await startGameWithNoReferee({ starter: wren, adventure: adventure.id });
  await enterDungeon(client, tableId, 'toll');
  await openGame(page, tableId);
  await send(client, tableId, { command_type: 'move_party', direction: 'east' });
  await expect(encounter(page)).toBeVisible();
  const slate = things(page).getByText(LONG_SLATE);
  for (const [width, height] of [
    [1440, 900],
    [1280, 720],
  ] as const) {
    await page.setViewportSize({ width, height });
    // Each row that shows is whole, and on the short screen the list ends with a button for the rest.
    await expectWholeRows(page);
    if (height === 900) await expect(slate).toBeInViewport({ ratio: 1 });
    await expect.poll(async () => (await columnNow(page)).lines).toBeGreaterThanOrEqual(3);
    await page.screenshot({ path: `${SCREENS_DIR}/calm-long-${width}.png` });
  }
  await page.setViewportSize(PHONE.viewport);
  await page.getByRole('button', { name: /things? here$/ }).click();
  await expect(page.getByRole('menu').getByText(LONG_SLATE)).toBeInViewport({ ratio: 1 });
});

test('on a short screen the message field, which friends have, leaves the encounter uncovered', async ({
  crew,
}) => {
  const wren = await crew.person('Wren');
  const cy = await crew.person('Cy');
  const { page, client } = wren;
  const { tableId } = await gameOnTheRoad({ starter: wren, friends: [cy] });
  await page.setViewportSize({ width: 1280, height: 720 });
  await openGame(page, tableId);
  await send(client, tableId, { command_type: 'move_party', direction: 'east' });
  await expect(encounter(page)).toBeVisible();
  const top = async () => (await encounter(page).boundingBox())?.y ?? 0;
  const field = page.getByRole('textbox', { name: 'Message your friends' });
  const bottom = async () => {
    const box = await field.boundingBox();
    return (box?.y ?? 0) + (box?.height ?? 0);
  };
  await expect.poll(async () => (await top()) - (await bottom())).toBeGreaterThan(0);
  // The story's newest line is in sight above the field.
  await expect(story(page).getByText(/take no interest in the party/)).toBeInViewport();
});

test('a walk goes past a group the party left, and stops when the group reads differently', async ({
  crew,
}) => {
  const wren = await crew.person('Wren');
  const { page, client } = wren;
  const { tableId } = await gameOnTheRoad({ starter: wren });
  await openGame(page, tableId);
  await send(client, tableId, { command_type: 'move_party', direction: 'east' });
  await button(page, 'Part ways').click();
  await expect(row(page, 'Toll-keepers')).toBeVisible();
  for (let step = 0; step < 2; step += 1)
    await send(client, tableId, { command_type: 'move_party', direction: 'east' });
  // The room has two groups, and one button.
  await expect(encounter(page).getByText('A groom combs a grey mule.')).toBeVisible();
  await button(page, 'Part ways').click();
  await expect(row(page, 'Friendly').first()).toBeVisible();
  await expect(button(page, 'Approach')).toHaveCount(1);
  await page.screenshot({ path: `${SCREENS_DIR}/calm-two-groups.png` });

  await goTo(page, /way back to town/i);
  await expectPartyAt(page, 0, 0);
  await goTo(page, /stable/i);
  await expectPartyAt(page, 3, 0);
  await row(page, 'A rope').getByRole('button', { name: 'Pull the rope' }).click();
  await expect(line(page)).toHaveText('A bell rings over the road.');
  await goTo(page, /way back to town/i);
  await expect(row(page, 'The keepers stand at the window and listen.')).toContainText('Changed');
  await expect(line(page)).toHaveText('');
  await expectPartyAt(page, 1, 0);
  // The story tells each group's line at its first meeting, once the page above shows other words.
  await expect(story(page).getByText(LINE)).toHaveCount(1);
  await expect(story(page).getByText('A groom combs a grey mule.')).toHaveCount(1);
  await page.screenshot({ path: `${SCREENS_DIR}/calm-changed.png` });
});

test('a trap that springs during the meeting ends it before the party moves', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const { page, client } = wren;
  const { tableId } = await gameOnTheRoad({ starter: wren });
  await openGame(page, tableId);
  await send(client, tableId, { command_type: 'move_party', direction: 'east' });
  await expect(encounter(page)).toBeVisible();
  const heard = await liveTexts(page);
  await row(page, 'iron ring').getByRole('button', { name: 'Pull the ring' }).click();
  await expect(page.locator('[data-scene-title]:visible')).toHaveText('Cellar');
  await expect(encounter(page)).toHaveCount(0);
  await expect(row(page, 'barrel has a tap')).toBeVisible();
  await expect(row(page, 'Toll-keepers')).toHaveCount(0);
  await expect(line(page)).toHaveText(/^The floor tips\. The party and the toll-keepers part ways\./);
  await expect(story(page)).toContainText(
    /The floor tips\.[\s\S]*part ways\.[\s\S]*A trap sends the party[\s\S]*The ring turns\./,
  );
  // A screen reader hears the trap, the parting, and the use once, and then the new place.
  await expect
    .poll(async () => (await heard()).filter((text) => /floor tips|trap|part ways/.test(text)))
    .toEqual([
      'The floor tips. The party and the toll-keepers part ways. The ring turns.',
      expect.stringMatching(/^A trap sends the party to the cellar/),
    ]);
  await page.screenshot({ path: `${SCREENS_DIR}/calm-trap.png` });
});

test('on a phone the things stay in reach, and nothing moves the map', async ({ crew }) => {
  const wren = await crew.person('Wren', PHONE);
  const { page, client } = wren;
  const { tableId } = await gameOnTheRoad({ starter: wren });
  // The story's entry can come before the game that closes the card. Here it always does.
  let late = 0;
  await page.routeWebSocket(/\/ws$/, (socket) => {
    const server = socket.connectToServer();
    server.onMessage((message) => {
      const { type } = JSON.parse(message.toString()) as { type: string };
      if (type === 'game' && late > 0) setTimeout(() => socket.send(message), late);
      else socket.send(message);
    });
  });
  await page.route(/\/commands$/, async (route) => {
    const response = await route.fetch();
    await new Promise((resolve) => setTimeout(resolve, late));
    await route.fulfill({ response });
  });
  await openGame(page, tableId);
  await send(client, tableId, { command_type: 'move_party', direction: 'east' });
  await expect(encounter(page).getByText(LINE)).toBeVisible();
  for (const name of ['Talk', 'Wait', 'Flee', 'Fight', 'Part ways'])
    await expect(button(page, name)).toBeInViewport({ ratio: 1 });
  // The map keeps a band over the card, with the party in it.
  const map = await dungeonMap(page).boundingBox();
  const card = await encounter(page).boundingBox();
  expect((card?.y ?? 0) - (map?.y ?? 0)).toBeGreaterThan(80);
  await page.screenshot({ path: `${SCREENS_DIR}/calm-meeting-phone.png` });

  await encounter(page).getByRole('button', { name: '2 things here' }).click();
  await expect(page.getByRole('menuitem')).toHaveText(['Read the slate', 'Pull the ring']);
  await page.screenshot({ path: `${SCREENS_DIR}/calm-things-phone.png` });
  await page.getByRole('menuitem', { name: 'Read the slate' }).click();
  // The card plays the result, so the line beside the actions doesn't say it too, and the card then takes its old place.
  await expect(encounter(page).getByText('A cart pays 5 coppers.')).toBeVisible();
  await expect(line(page)).toHaveText('');
  await expect(button(page, 'Part ways')).toBeInViewport({ ratio: 1 });

  const heard = await liveTexts(page, { added: true });
  late = 300;
  await button(page, 'Part ways').click();
  await expect(line(page)).toHaveText(/The party leaves [^.]+\.$/);
  late = 0;
  await openScene(page);
  await expect(row(page, 'Toll-keepers')).toBeVisible();
  // A screen reader hears it once, from the line.
  expect((await heard()).filter((text) => text.includes('The party leaves'))).toHaveLength(1);
  await page.screenshot({ path: `${SCREENS_DIR}/calm-room-phone.png` });
  await scenePanel(page).getByRole('button', { name: 'Collapse' }).click();
  await scenePanel(page).getByRole('button', { name: '3 things here' }).click();
  await page.getByRole('menuitem', { name: 'Approach' }).click();
  await expect(encounter(page)).toBeVisible();
});

test('a friend sees the same group and mood, and reads who parted and who approached', async ({ crew }) => {
  const ana = await crew.person('Ana');
  const ben = await crew.person('Ben');
  const { tableId, game } = await gameOnTheRoad({ starter: ana, friends: [ben] });
  await ana.client.setSeat(tableId, game.view.party[0]?.id ?? '', ben.id);
  for (const { page } of [ana, ben]) await openGame(page, tableId);
  await send(ana.client, tableId, { command_type: 'move_party', direction: 'east' });
  await button(ben.page, 'Part ways').click();
  for (const { page } of [ana, ben])
    await expect(row(page, 'Toll-keepers').getByText('Indifferent')).toBeVisible();
  await expect(line(ana.page)).toHaveText(/Ben.*The party leaves the toll-keepers\./);
  await button(ana.page, 'Approach').click();
  await expect(encounter(ben.page)).toBeVisible();
  await expect(line(ben.page)).toHaveText(/Ana.*The party meets 2 toll-keepers, 10 feet away\./);
});

test('on phones a long result scrolls in the line for the person who acted and for a friend', async ({
  crew,
}) => {
  const ana = await crew.person('Ana', PHONE);
  const ben = await crew.person('Ben', PHONE);
  const words = Array.from({ length: 60 }, (_, index) => `Bell ${index + 1} rings over the road.`).join(' ');
  const text = JSON.stringify(tollRoad());
  expect(text).toContain('A bell rings over the road.');
  const { adventure } = await ana.client.addPlayableAdventure(
    JSON.parse(text.replace('A bell rings over the road.', words)) as ReturnType<typeof tollRoad>,
  );
  const { tableId, game } = await startGameWithNoReferee({
    starter: ana,
    friends: [ben],
    adventure: adventure.id,
  });
  await ana.client.setSeat(tableId, game.view.party[0]?.id ?? '', ben.id);
  await enterDungeon(ana.client, tableId, 'toll');
  const east = { command_type: 'move_party', direction: 'east' };
  for (const command of [east, { command_type: 'part_ways' }, east, east, { command_type: 'part_ways' }])
    await send(ana.client, tableId, command);
  for (const { page } of [ana, ben]) await openGame(page, tableId);
  const heard = await Promise.all([ana, ben].map(({ page }) => liveTexts(page)));
  await openScene(ana.page);
  await row(ana.page, 'A rope').getByRole('button', { name: 'Pull the rope' }).click();
  for (const { page, name } of [ana, ben]) {
    await expect(line(page)).toContainText('Bell 60 rings over the road.');
    const height = await line(page).evaluate((each) => each.clientHeight);
    expect(height).toBeLessThanOrEqual(Math.ceil(844 * 0.4));
    await expect(line(page)).toBeInViewport({ ratio: 1 });
    await expect(button(page, 'Go to')).toBeInViewport({ ratio: 1 });
    // The map keeps room above the bar.
    await expect(page.getByRole('application', { name: /^Dungeon map/ })).toBeInViewport({ ratio: 0.3 });
    await page.screenshot({ path: `${SCREENS_DIR}/long-result-${name}.png` });
    const { revision } = await ana.client.getGame(tableId);
    await line(page).click();
    await line(page).focus();
    await page.keyboard.press('End');
    await expect
      .poll(() => line(page).evaluate((each) => each.scrollHeight - each.clientHeight - each.scrollTop))
      .toBeLessThanOrEqual(1);
    expect((await ana.client.getGame(tableId)).revision).toBe(revision);
    await expect(line(page)).toContainText('Bell 60 rings over the road.');
    expect(describeViolations(await seriousViolations(page, test.info(), `a long result, ${name}`))).toEqual(
      [],
    );
  }
  // After the time to read a short sentence, the line still has all of it.
  await ana.page.waitForTimeout(8000);
  for (const { page } of [ana, ben]) await expect(line(page)).toHaveAttribute('data-whole');
  for (const texts of heard)
    expect((await texts()).filter((each) => each.includes('Bell 60'))).toHaveLength(1);
  await send(ana.client, tableId, { command_type: 'move_party', direction: 'west' });
  for (const { page } of [ana, ben]) await expect(line(page)).not.toContainText('Bell 60');
});

test('at a table with a referee the caller decides, and another player reads why not', async ({ crew }) => {
  const ruth = await crew.person('Ruth');
  const sam = await crew.person('Sam');
  const kim = await crew.person('Kim');
  const setup = await setupTable({
    name: 'Road',
    referee: ruth,
    players: [sam, kim],
    party: [
      { owner: sam, name: 'Flarg', classId: 'fighter' },
      { owner: kim, name: 'Tinks', classId: 'thief' },
    ],
    start: false,
  });
  const tableId = setup.table.id;
  await ruth.client.updateTable(tableId, {
    settings: { party_control: 'caller', caller_user_id: sam.id },
  });
  const listing = await ruth.client.uploadAdventure(tableId, tollRoad());
  await ruth.client.startGame(tableId, { adventure_id: listing.id, seed: 7 });
  await enterDungeon(sam.client, tableId, 'toll');
  await send(sam.client, tableId, { command_type: 'move_party', direction: 'east' });
  for (const { page } of [sam, kim, ruth]) await openTable(page, setup.path);
  await expect(button(kim.page, 'Part ways')).toHaveAttribute('aria-disabled', 'true');
  await button(sam.page, 'Part ways').click();
  for (const { page } of [sam, kim, ruth]) await expect(row(page, 'Toll-keepers')).toBeVisible();
  await expect(button(kim.page, 'Approach')).toHaveAttribute('aria-disabled', 'true');
  await expect(button(kim.page, 'Approach')).toHaveAccessibleDescription(/Sam is the caller\./);
  await button(ruth.page, 'Approach').click();
  await expect(encounter(kim.page).getByText(LINE)).toBeVisible();
});
