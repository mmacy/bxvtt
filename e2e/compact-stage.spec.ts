/**
 * The map on a compact stage, the way a phone shows it at 390 px: the scene panel stops at half the map and measures
 * the map, not the window, the party stays in view beside it, the map bar holds the level and the light at the bottom
 * left, the style and the pins are in "More map options", and the controls under a tall panel can't take focus.
 * Ruth is the referee and Sam is the player and caller.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AdventureDocument } from '@bxvtt/shared/protocol';
import type { Locator, Page } from '@playwright/test';
import { REPO_ROOT, SCREENS_DIR } from './support/env';
import { stepParty } from './support/combat';
import { expect, test } from './support/fixtures';
import { dungeonMap, dungeonTable, explorationParty, mapOptions, scenePanel } from './support/map';
import { enterDungeon, openTable, placeParty, setupTable } from './support/table';

const PHONE = { width: 390, height: 844 };
/** The gap, in px, that the panel and the map's controls keep from the stage's edge (`--space-3`). */
const GAP = 12;
const NIGHT_CELLARS = 'The Night Cellars under the Chapter House of Saint Corvane';

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

async function box(locator: Locator): Promise<Box> {
  const found = await locator.boundingBox();
  if (found === null) throw new Error('An element is not on screen.');
  return found;
}

/**
 * The party's square on the page. The darkness around an unlit party is anchored to the square's centre, and the
 * square is one zoom (px per cell) wide, which the map states in `--zoom` on the layer's parent.
 */
async function partySquare(page: Page): Promise<Box> {
  return page.evaluate(() => {
    const dark = document.querySelector('[data-overlay="darkness"]');
    if (dark === null) throw new Error('The party is not in the dark.');
    const zoom = Number.parseFloat(getComputedStyle(dark.parentElement ?? dark).getPropertyValue('--zoom'));
    const at = dark.getBoundingClientRect();
    return { x: at.left - zoom / 2, y: at.top - zoom / 2, width: zoom, height: zoom };
  });
}

/** Waits until the party's square lies wholly below the panel, `gap` px clear of it, as the camera settles. */
async function expectSquareBelowPanel(page: Page, panel: Locator, gap = GAP - 1): Promise<void> {
  await expect
    .poll(async () => {
      const square = await partySquare(page);
      const shown = await box(panel);
      return square.y - (shown.y + shown.height);
    })
    .toBeGreaterThanOrEqual(gap);
}

/** The Drowned Bell with names on the priory's levels, the second of them long. */
function bellWithLongLevelName(): AdventureDocument {
  const document = JSON.parse(
    readFileSync(resolve(REPO_ROOT, 'adventures/the-drowned-bell.json'), 'utf8'),
  ) as {
    payload: { name: string; dungeons: Array<{ levels: Array<{ name?: string }> }> };
  };
  document.payload.name = 'The Drowned Bell, with a long level name';
  const [first, second] = document.payload.dungeons[0]?.levels ?? [];
  if (!first || !second) throw new Error('The Drowned Bell changed.');
  first.name = 'The Undercroft';
  second.name = NIGHT_CELLARS;
  return document as unknown as AdventureDocument;
}

test.describe('the map on a phone', () => {
  test('the panel stops at half the map, the party stays in view, and the controls sit inside the stage', async ({
    crew,
  }) => {
    const { sam } = await dungeonTable(crew, { seed: 1981, viewport: PHONE });
    const scene = scenePanel(sam.page);
    await expect(scene.getByRole('heading', { name: "The priory on Corvane's Holm" })).toBeVisible();
    await expect(scene.getByRole('button', { name: 'Show more' })).toBeVisible();
    const map = await box(dungeonMap(sam.page));

    // Found bug 2: the panel measures the map, so it never runs past the map's edge, and it takes half its height.
    const panel = await box(scene);
    expect(panel.x).toBeGreaterThanOrEqual(map.x + GAP - 1);
    expect(panel.x + panel.width).toBeLessThanOrEqual(map.x + map.width - GAP + 1);
    expect(panel.height).toBeLessThanOrEqual(map.height * 0.5 + 1);
    expect(panel.height).toBeGreaterThan(map.height * 0.4);

    // The party's square, not only its centre, is below the panel with its gap and above the map bar.
    const bar = mapOptions(sam.page);
    await expect(bar).toBeVisible();
    await expectSquareBelowPanel(sam.page, scene);
    const square = await partySquare(sam.page);
    expect(square.y + square.height).toBeLessThanOrEqual((await box(bar)).y + 1);
    expect(square.x).toBeGreaterThanOrEqual(map.x);

    // Found bug 3: the map bar is on the screen, at the bottom left, clear of the camera controls and the minimap.
    const barBox = await box(bar);
    expect(barBox.x).toBeGreaterThanOrEqual(map.x);
    expect(barBox.x + barBox.width).toBeLessThanOrEqual(PHONE.width);
    expect(barBox.y + barBox.height).toBeLessThanOrEqual(map.y + map.height);
    expect(barBox.y).toBeGreaterThan(map.y + map.height / 2);
    const controls = await box(sam.page.getByRole('group', { name: 'Map view' }));
    expect(barBox.x + barBox.width).toBeLessThanOrEqual(controls.x);
    await expect(bar.getByText('The Undercroft', { exact: true })).toBeVisible();
    await expect(bar.getByRole('button', { name: /^Light: / })).toBeVisible();
    await sam.page.screenshot({ path: `${SCREENS_DIR}/compact-stage-390.png` });
  });

  test('the style and the pins are behind "More map options", and the minimap starts as its button', async ({
    crew,
  }) => {
    const { sam } = await dungeonTable(crew, { seed: 1981, viewport: PHONE });
    const bar = mapOptions(sam.page);
    await expect(bar).toBeVisible();
    await expect(bar.getByRole('radiogroup', { name: 'Map style' })).toHaveCount(0);
    await expect(bar.getByRole('button', { name: /^Pins/ })).toHaveCount(0);

    const more = sam.page.getByRole('group', { name: 'Map view' }).getByRole('button', {
      name: 'More map options',
    });
    await more.click();
    const menu = sam.page.getByRole('menu');
    await expect(menu.getByRole('menuitemradio')).toHaveText([
      'Blueprint map',
      'Torchlit map',
      'Parchment map',
    ]);
    await menu.getByRole('menuitemradio', { name: 'Parchment map' }).click();
    await more.click();
    await expect(sam.page.getByRole('menuitemradio', { name: 'Parchment map' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await sam.page.getByRole('menuitem', { name: 'Pins' }).click();
    const list = sam.page.getByRole('region', { name: 'Pins on this level' });
    await expect(list).toBeVisible();
    const map = await box(dungeonMap(sam.page));
    const listBox = await box(list);
    expect(listBox.x).toBeGreaterThanOrEqual(map.x);
    expect(listBox.x + listBox.width).toBeLessThanOrEqual(map.x + map.width);
    expect(listBox.y).toBeGreaterThanOrEqual(map.y);
    // Choosing Pins moves focus into the list, Tab goes on to its buttons, and Escape closes it and returns to the
    // menu's button.
    await expect(list).toBeFocused();
    await sam.page.keyboard.press('Tab');
    await expect(list.getByRole('button', { name: 'Add pin at party' })).toBeFocused();
    await sam.page.keyboard.press('Escape');
    await expect(list).toHaveCount(0);
    await expect(more).toBeFocused();

    // The minimap is its button, until the player opens it for as long as the stage stays this narrow.
    await expect(sam.page.getByRole('button', { name: 'Collapse minimap' })).toHaveCount(0);
    await sam.page.getByRole('button', { name: 'Show minimap' }).click();
    await expect(sam.page.getByRole('button', { name: 'Collapse minimap' })).toBeVisible();
    await sam.page.reload();
    await expect(dungeonMap(sam.page)).toBeVisible();
    await expect(sam.page.getByRole('button', { name: 'Show minimap' })).toBeVisible();
  });

  test('a tall panel covers the map, and the controls it covers can’t take focus until it is short again', async ({
    crew,
  }) => {
    const { sam } = await dungeonTable(crew, { seed: 1981, viewport: PHONE });
    const scene = scenePanel(sam.page);
    const map = await box(dungeonMap(sam.page));
    // The page has inert parts of its own, so count what the panel adds.
    const inertBefore = await sam.page.locator('[inert]').count();
    await scene.getByRole('button', { name: 'Show more' }).click();
    const less = scene.getByRole('button', { name: 'Show less' });
    await expect(less).toBeFocused();

    // The panel is as tall as the map less the gap above and below.
    await expect.poll(async () => (await box(scene)).height).toBeGreaterThanOrEqual(map.height - 2 * GAP - 2);
    expect((await box(scene)).height).toBeLessThanOrEqual(map.height - 2 * GAP + 1);

    // Each control under it is inert, so Tab skips it and a screen reader doesn't reach it.
    await expect(sam.page.locator('[inert]')).toHaveCount(inertBefore + 3);
    const covered =
      /^(Zoom in|Zoom out|Fit map|Center on the party|Follow the party|More map options|Show minimap|Light: |The Undercroft)/;
    for (let press = 0; press < 14; press += 1) {
      await sam.page.keyboard.press('Tab');
      const name = await sam.page.evaluate(
        () => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent ?? '',
      );
      expect(name, `Tab ${press + 1} landed on a covered control`).not.toMatch(covered);
    }
    await sam.page.screenshot({ path: `${SCREENS_DIR}/compact-stage-390-tall.png` });

    // Show less gives them back, and the panel is short again.
    await less.focus();
    await sam.page.keyboard.press('Enter');
    await expect(scene.getByRole('button', { name: 'Show more' })).toBeFocused();
    await expect(sam.page.locator('[inert]')).toHaveCount(inertBefore);
    await expect(sam.page.getByRole('group', { name: 'Map view' })).toBeVisible();
    await expect.poll(async () => (await box(scene)).height).toBeLessThanOrEqual(map.height * 0.5 + 1);
  });

  test('a panel the player expanded to its full height returns to its usual height when the party steps, and stays open', async ({
    crew,
  }) => {
    const { sam } = await dungeonTable(crew, { seed: 1981, viewport: PHONE });
    const scene = scenePanel(sam.page);
    await scene.getByRole('button', { name: 'Collapse' }).click();
    await scene.getByRole('button', { name: 'Expand' }).click();
    await scene.getByRole('button', { name: 'Show more' }).click();
    await expect(scene.getByRole('button', { name: 'Show less' })).toBeVisible();
    const map = await box(dungeonMap(sam.page));
    await expect.poll(async () => (await box(scene)).height).toBeGreaterThanOrEqual(map.height - 2 * GAP - 2);

    // Sam's own step returns the panel to its usual height, still open, and the party's square clears it.
    await stepParty(sam.page, 'ArrowUp', [14, 22]);
    await expect(scene.getByRole('button', { name: 'Collapse' })).toBeVisible();
    await expect(scene.getByRole('button', { name: 'Show more' })).toBeVisible();
    await expect.poll(async () => (await box(scene)).height).toBeLessThanOrEqual(map.height * 0.5 + 1);
    await expectSquareBelowPanel(sam.page, scene);
  });

  test('the level’s name in the map bar is cut off at the end, and the button keeps the whole name', async ({
    crew,
  }) => {
    const ruth = await crew.person('Ruth', { viewport: PHONE });
    const sam = await crew.person('Sam', { viewport: PHONE });
    const setup = await setupTable({
      name: 'A long level name',
      referee: ruth,
      players: [sam],
      party: explorationParty(sam, ruth),
      start: false,
    });
    const listing = await ruth.client.uploadAdventure(setup.table.id, bellWithLongLevelName());
    await ruth.client.startGame(setup.table.id, { adventure_id: listing.id, seed: 1981 });
    await enterDungeon(sam.client, setup.table.id, 'priory');
    await openTable(sam.page, setup.path);
    await expect(dungeonMap(sam.page)).toBeVisible();
    await placeParty(ruth.client, setup.table.id, {
      dungeon: 'priory',
      level: 1,
      x: 3,
      y: 3,
      facing: 'east',
    });
    await scenePanel(sam.page).getByRole('button', { name: 'Go down the stairs' }).click();

    const switcher = mapOptions(sam.page).getByRole('button', { name: NIGHT_CELLARS });
    await expect(switcher).toBeVisible();
    const controls = await box(sam.page.getByRole('group', { name: 'Map view' }));
    const bar = await box(mapOptions(sam.page));
    expect(bar.x + bar.width).toBeLessThanOrEqual(controls.x);
    expect(bar.width).toBeLessThanOrEqual(226 + 1);
    // The label ends in an ellipsis, so it is wider than its box, and the light stays on the bar.
    const cut = await switcher.evaluate((button) => {
      const label = button.querySelector<HTMLElement>('[data-button-label]');
      return label !== null && label.scrollWidth > label.clientWidth;
    });
    expect(cut).toBe(true);
    await expect(mapOptions(sam.page).getByRole('button', { name: /^Light: / })).toBeVisible();
    // While it is cut off, hovering it shows the whole name, and the button's name is the whole name.
    await switcher.hover();
    await expect(sam.page.getByRole('tooltip')).toHaveText(NIGHT_CELLARS);
    await sam.page.mouse.move(0, 0);
    await sam.page.screenshot({ path: `${SCREENS_DIR}/compact-stage-390-long-level.png` });
  });
});

test.describe('the map on a short phone', () => {
  const SHORT = { width: 390, height: 667 };

  test('the pins list stops below the open panel, takes focus, and can’t be reached under a tall one', async ({
    crew,
  }) => {
    const { sam } = await dungeonTable(crew, { seed: 1981, viewport: SHORT });
    const scene = scenePanel(sam.page);
    await expect(scene.getByRole('button', { name: 'Show more' })).toBeVisible();
    await expectSquareBelowPanel(sam.page, scene);

    const more = sam.page.getByRole('group', { name: 'Map view' }).getByRole('button', {
      name: 'More map options',
    });
    await more.click();
    await sam.page.getByRole('menuitem', { name: 'Pins' }).click();
    const list = sam.page.getByRole('region', { name: 'Pins on this level' });
    await expect(list).toBeFocused();

    // The title and the button are on the screen, between the panel and the map's edge, and the list sits above
    // "More map options" so that button stays in view.
    const map = await box(dungeonMap(sam.page));
    const panel = await box(scene);
    await expect
      .poll(async () => (await box(list)).y)
      .toBeGreaterThanOrEqual(panel.y + panel.height + GAP - 1);
    const shown = await box(list);
    expect(shown.y + shown.height).toBeLessThanOrEqual((await box(more)).y);
    expect(shown.x).toBeGreaterThanOrEqual(map.x);
    expect(shown.x + shown.width).toBeLessThanOrEqual(map.x + map.width);
    await expect(list.getByRole('heading', { name: 'Pins on this level' })).toBeInViewport({ ratio: 1 });
    await expect(list.getByRole('button', { name: 'Add pin at party' })).toBeInViewport({ ratio: 1 });
    await sam.page.screenshot({ path: `${SCREENS_DIR}/compact-stage-390x667-pins.png` });

    // Under a tall panel the list is inert, so Tab and a screen reader skip it.
    await scene.getByRole('button', { name: 'Show more' }).click();
    await expect(list).toHaveAttribute('inert', '');
    await scene.getByRole('button', { name: 'Show less' }).click();
    await expect(list).not.toHaveAttribute('inert', '');

    // Escape from inside the list closes it and returns to the button that opened it.
    await list.focus();
    await sam.page.keyboard.press('Escape');
    await expect(list).toHaveCount(0);
    await expect(more).toBeFocused();
  });

  test('the party’s square stays clear of the panel in a room and at each zoom', async ({ crew }) => {
    const { sam, ruth, table } = await dungeonTable(crew, { seed: 1981, viewport: SHORT });
    const scene = scenePanel(sam.page);
    await expect(scene).toBeVisible();
    await placeParty(ruth.client, table.id, { dungeon: 'priory', level: 1, x: 12, y: 12, facing: 'north' });
    const expand = scene.getByRole('button', { name: 'Expand' });
    if (await expand.isVisible()) await expand.click();
    await expectSquareBelowPanel(sam.page, scene);
    for (let press = 0; press < 3; press += 1) {
      await sam.page.getByRole('button', { name: 'Zoom in' }).click();
      await expectSquareBelowPanel(sam.page, scene);
    }
  });
});

test.describe('the map on a compact tablet stage', () => {
  // A 1100 px window with the dock open leaves a 667 px stage, which is compact.
  const TABLET = { width: 1100, height: 800 };

  test('zooming in keeps the party’s square clear of the panel, and a panned map stays where it is', async ({
    crew,
  }) => {
    const { sam, ruth, table } = await dungeonTable(crew, { seed: 1981, viewport: TABLET });
    const scene = scenePanel(sam.page);
    await expect(scene).toBeVisible();
    const map = await box(dungeonMap(sam.page));
    expect(map.width).toBeLessThan(800);
    await placeParty(ruth.client, table.id, { dungeon: 'priory', level: 1, x: 12, y: 12, facing: 'north' });
    const expand = scene.getByRole('button', { name: 'Expand' });
    if (await expand.isVisible()) await expand.click();
    await expectSquareBelowPanel(sam.page, scene);

    // At the first zoom the square clears the panel without help. Each further zoom grows it toward the panel, and
    // the camera moves the party down to keep the gap.
    for (let press = 0; press < 3; press += 1) {
      await sam.page.getByRole('button', { name: 'Zoom in' }).click();
      await expectSquareBelowPanel(sam.page, scene);
    }
    await sam.page.screenshot({ path: `${SCREENS_DIR}/compact-stage-1100x800-zoomed.png` });

    // A player who pans stops the camera following, and a zoom afterwards doesn't start it again.
    const follow = sam.page.getByRole('button', { name: 'Follow the party' });
    await expect(follow).toHaveAttribute('aria-pressed', 'true');
    await dungeonMap(sam.page).focus();
    await sam.page.keyboard.press('Shift+ArrowRight');
    await expect(follow).toHaveAttribute('aria-pressed', 'false');
    await sam.page.getByRole('button', { name: 'Zoom out' }).click();
    await sam.page.waitForTimeout(400);
    await expect(follow).toHaveAttribute('aria-pressed', 'false');
  });
});

test.describe('the map on a wide stage', () => {
  test('keeps its toolbar at the top right, clear of a 380 px panel', async ({ crew }) => {
    const { sam } = await dungeonTable(crew, { seed: 1981 });
    const scene = scenePanel(sam.page);
    await expect(scene.getByRole('heading', { name: "The priory on Corvane's Holm" })).toBeVisible();
    const panel = await box(scene);
    expect(panel.width).toBeCloseTo(380, 0);
    const toolbar = await box(mapOptions(sam.page));
    const map = await box(dungeonMap(sam.page));
    expect(toolbar.x).toBeGreaterThan(panel.x + panel.width);
    expect(toolbar.y).toBeLessThan(map.y + 2 * GAP + 1);
    await expect(mapOptions(sam.page).getByRole('radiogroup', { name: 'Map style' })).toBeVisible();
    await expect(sam.page.getByRole('button', { name: 'More map options' })).toHaveCount(0);
  });

  test('the panel opens at its final height, without sliding from the window’s size to the map’s', async ({
    crew,
  }) => {
    const { sam } = await dungeonTable(crew, { seed: 1981, viewport: { width: 1440, height: 900 } });
    // Record the panel's height on every frame from the next load on.
    await sam.page.addInitScript(() => {
      const seen: number[] = [];
      Object.assign(window, { sceneHeights: seen });
      const sample = () => {
        const panel = document.querySelector('section[aria-label="Scene panel"]');
        if (panel !== null) seen.push(Math.round(panel.getBoundingClientRect().height));
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    await sam.page.reload();
    await expect(scenePanel(sam.page)).toBeVisible();
    await sam.page.waitForTimeout(1000);
    const seen = await sam.page.evaluate(() => Reflect.get(window, 'sceneHeights') as number[]);
    expect(seen.length).toBeGreaterThan(5);
    // Every sample is the final height, give or take a pixel. The map's height gives 70% of 802 px, not 70% of 900.
    const final = seen[seen.length - 1] ?? 0;
    for (const height of seen) expect(Math.abs(height - final)).toBeLessThanOrEqual(1);
  });
});
