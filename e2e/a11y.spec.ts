/**
 * Accessibility and layout: axe on every main screen and state, a keyboard walk through each main screen, three
 * viewport sizes, and reduced motion. Each test saves a screenshot under `.data/screens/e2e/a11y-*.png`.
 */
import type { Page } from '@playwright/test';
import {
  describeViolations,
  layoutProblems,
  positiveTabIndexes,
  seriousViolations,
  tabWalk,
} from './support/a11y';
import { SCREENS_DIR } from './support/env';
import { expect, test } from './support/fixtures';
import { stagedTable, type Stage } from './support/states';
import { createCharacter, openTable, openStory } from './support/table';
import { reachOutfit } from './support/wizard';

async function shoot(page: Page, label: string): Promise<void> {
  await page.screenshot({ path: `${SCREENS_DIR}/a11y-${label}.png` });
}

/** Waits for the play screen of a stage to settle. */
async function settle(page: Page, stage: Stage): Promise<void> {
  if (stage === 'town') await expect(page.getByRole('heading', { name: 'Town services' })).toBeVisible();
  if (stage === 'exploring' || stage === 'encounter' || stage === 'battle') {
    await expect(page.getByRole('application', { name: /^Dungeon map/ })).toBeVisible();
  }
  if (stage === 'lobby') await expect(page.getByRole('heading', { name: 'Party', level: 2 })).toBeVisible();
  // Let entrance transitions and the first feed page finish.
  await page.waitForTimeout(800);
}

test.describe('axe finds no serious or critical violations', () => {
  test('home, new visitor', async ({ crew }, testInfo) => {
    const visitor = await crew.person('Visitor', { signedIn: false });
    await visitor.page.goto('/');
    await expect(visitor.page.getByRole('heading', { name: 'Adventures', level: 1 })).toBeVisible();
    await shoot(visitor.page, 'home-visitor');
    expect(describeViolations(await seriousViolations(visitor.page, testInfo, 'home-visitor'))).toEqual([]);
  });

  test('home with tables', async ({ crew }, testInfo) => {
    const ruth = await crew.person('Ruth');
    await ruth.client.createTable({ name: 'Thursday' });
    await ruth.page.goto('/');
    await expect(ruth.page.getByRole('link', { name: /Thursday/ })).toBeVisible();
    await shoot(ruth.page, 'home');
    expect(describeViolations(await seriousViolations(ruth.page, testInfo, 'home'))).toEqual([]);
  });

  test('join page', async ({ crew }, testInfo) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const table = await ruth.client.createTable({ name: 'Thursday' });
    await sam.client.joinTable(table.invite_code);
    const visitor = await crew.person('Visitor', { signedIn: false });
    await visitor.page.goto(`/join/${table.invite_code}`);
    // Sam is offline, so the page offers both the new player's form and the returning player's choices. Ruth is
    // the only referee, and nobody else could let her back in, so she isn't offered.
    await expect(visitor.page.getByRole('heading', { name: "I'm new here" })).toBeVisible();
    await expect(visitor.page.getByRole('heading', { name: "I've played here before" })).toBeVisible();
    await expect(visitor.page.getByRole('button', { name: 'Rejoin as Sam' })).toBeVisible();
    await expect(visitor.page.getByRole('button', { name: 'Rejoin as Ruth' })).toHaveCount(0);
    await shoot(visitor.page, 'join');
    expect(describeViolations(await seriousViolations(visitor.page, testInfo, 'join'))).toEqual([]);
  });

  test('lobby, referee and player', async ({ crew }, testInfo) => {
    const staged = await stagedTable(crew, 'lobby');
    const found: string[] = [];
    for (const [who, actor] of [
      ['referee', staged.ruth],
      ['player', staged.sam],
    ] as const) {
      await openTable(actor.page, staged.path);
      await settle(actor.page, 'lobby');
      await shoot(actor.page, `lobby-${who}`);
      found.push(...describeViolations(await seriousViolations(actor.page, testInfo, `lobby-${who}`)));
    }
    expect(found).toEqual([]);
  });

  test('character wizard', async ({ crew }, testInfo) => {
    const ruth = await crew.person('Ruth');
    const table = await ruth.client.createTable({ name: 'Wizard' });
    await openTable(ruth.page, `/tables/${table.id}`);
    await ruth.page.getByRole('button', { name: 'Create a character' }).click();
    const dialog = ruth.page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await ruth.page.waitForTimeout(800);
    await shoot(ruth.page, 'wizard');
    expect(
      describeViolations(await seriousViolations(ruth.page, testInfo, 'wizard', '[role="dialog"]')),
    ).toEqual([]);
  });

  test('the outfit step on a phone', async ({ crew }, testInfo) => {
    const ruth = await crew.person('Ruth', { viewport: { width: 390, height: 844 } });
    const table = await ruth.client.createTable({ name: 'Phone shop' });
    const dialog = await reachOutfit(ruth, table.id);
    await expect(dialog.getByRole('list', { name: 'Equipment for sale' })).toBeVisible();
    await ruth.page.waitForTimeout(800);
    await shoot(ruth.page, 'wizard-outfit-phone');
    expect(
      describeViolations(
        await seriousViolations(ruth.page, testInfo, 'wizard-outfit-phone', '[role="dialog"]'),
      ),
    ).toEqual([]);
  });

  test('town, every part of town', async ({ crew }, testInfo) => {
    const staged = await stagedTable(crew, 'town');
    const { page } = staged.sam;
    await openTable(page, staged.path);
    await settle(page, 'town');
    const found: string[] = [];
    const check = async (name: string) => {
      await page.waitForTimeout(400);
      const label = `town-${name.toLowerCase().replace(/[^a-z]+/g, '-')}`;
      await shoot(page, label);
      found.push(
        ...describeViolations(await seriousViolations(page, testInfo, label)).map((v) => `${name}: ${v}`),
      );
    };
    await check('Town square');
    // Each card's button opens a page, and the page's Town square button returns. The money changer's opens a dialog.
    const visits = page.getByRole('button', { name: /^(Buy|Sell|Heal|Hire) at / });
    const count = await visits.count();
    expect(count).toBeGreaterThan(0);
    for (let index = 0; index < count; index += 1) {
      const visit = visits.nth(index);
      const name = ((await visit.getAttribute('aria-label')) ?? `place ${index}`).replace(/^\w+ at /, '');
      await visit.click();
      await check(name);
      await page.getByRole('button', { name: 'Back to the town square' }).click();
      await expect(visits.nth(index)).toBeFocused();
    }
    await page.getByRole('button', { name: 'Exchange at Widow Marl, moneychanger' }).click();
    await check('Exchange');
    expect(found).toEqual([]);
  });

  test('exploring, player and referee', async ({ crew }, testInfo) => {
    const staged = await stagedTable(crew, 'exploring');
    const found: string[] = [];
    for (const [who, actor] of [
      ['player', staged.sam],
      ['referee', staged.ruth],
    ] as const) {
      await openTable(actor.page, staged.path);
      await settle(actor.page, 'exploring');
      await shoot(actor.page, `exploring-${who}`);
      found.push(...describeViolations(await seriousViolations(actor.page, testInfo, `exploring-${who}`)));
    }
    await staged.ruth.page.getByRole('tab', { name: 'Referee' }).click();
    await staged.ruth.page.waitForTimeout(800);
    await shoot(staged.ruth.page, 'referee-panel');
    found.push(...describeViolations(await seriousViolations(staged.ruth.page, testInfo, 'referee-panel')));
    expect(found).toEqual([]);
  });

  test('dock tabs, character sheet, rules reference, and dialogs', async ({ crew }, testInfo) => {
    const staged = await stagedTable(crew, 'exploring');
    const { page } = staged.ruth;
    await openTable(page, staged.path);
    await settle(page, 'exploring');
    const found: string[] = [];
    const check = async (label: string) => {
      await page.waitForTimeout(600);
      await shoot(page, label);
      found.push(
        ...describeViolations(await seriousViolations(page, testInfo, label)).map((v) => `${label}: ${v}`),
      );
    };

    await openStory(page);
    await check('feed');
    await page.getByRole('tab', { name: 'Journal' }).click();
    await check('journal');

    await page.getByRole('tab', { name: 'Party' }).click();
    await page
      .getByRole('list', { name: 'Marching order' })
      .getByRole('button', { name: /^Flarg/ })
      .click();
    await check('character-sheet');
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Rules reference' }).click();
    await check('rules-reference');
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Table menu' }).click();
    await page.getByRole('menuitem', { name: 'Saves', exact: true }).click();
    await check('saves');
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Table menu' }).click();
    await page
      .getByRole('menuitem', { name: /settings/i })
      .first()
      .click();
    await check('settings');
    const settings = page.getByRole('dialog', { name: 'Table settings' });
    await settings.getByRole('tab', { name: 'Creating characters' }).click();
    await check('settings-characters');
    await settings.getByRole('tab', { name: 'Rules of play' }).click();
    await check('settings-play');
    await page.keyboard.press('Escape');

    expect(found).toEqual([]);
  });

  for (const stage of ['encounter', 'battle', 'game_over'] as const) {
    test(`${stage.replace('_', ' ')}`, async ({ crew }, testInfo) => {
      const staged = await stagedTable(crew, stage);
      const { page } = staged.sam;
      await openTable(page, staged.path);
      await settle(page, stage);
      if (stage === 'game_over') {
        await expect(page.getByRole('heading', { name: 'The party has fallen' })).toBeVisible({
          timeout: 25_000,
        });
        await page.waitForTimeout(800);
      }
      await shoot(page, stage);
      expect(describeViolations(await seriousViolations(page, testInfo, stage))).toEqual([]);
    });
  }
});

test.describe('axe on the screens added in the fix round', () => {
  test('rejoining: the visitor waits, and the referee sees the request', async ({ crew }, testInfo) => {
    const staged = await stagedTable(crew, 'town');
    await openTable(staged.ruth.page, staged.path);
    const visitor = await crew.person('Visitor', { signedIn: false });
    await visitor.page.goto(`/join/${staged.table.invite_code}`);
    await visitor.page.getByRole('button', { name: 'Rejoin as Sam' }).click();
    await expect(visitor.page.getByRole('heading', { name: /Waiting to rejoin as Sam/ })).toBeVisible();
    await shoot(visitor.page, 'rejoin-waiting');
    const found = describeViolations(await seriousViolations(visitor.page, testInfo, 'rejoin-waiting'));

    const requests = staged.ruth.page.getByRole('region', { name: 'Rejoin requests' });
    await expect(requests).toBeVisible();
    await shoot(staged.ruth.page, 'rejoin-request');
    found.push(...describeViolations(await seriousViolations(staged.ruth.page, testInfo, 'rejoin-request')));
    await requests.getByRole('button', { name: 'Decline' }).click();
    await expect(requests).toBeHidden();
    expect(found).toEqual([]);
  });

  test('the lobby offers to continue from a save', async ({ crew }, testInfo) => {
    const staged = await stagedTable(crew, 'town');
    await staged.ruth.client.createSave(staged.tableId, 'Before the ferry');
    await staged.ruth.client.endGame(staged.tableId);
    const { page } = staged.ruth;
    await openTable(page, staged.path);
    await settle(page, 'lobby');
    await page.getByRole('button', { name: 'Continue from a save' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.waitForTimeout(600);
    await shoot(page, 'lobby-continue');
    expect(describeViolations(await seriousViolations(page, testInfo, 'lobby-continue'))).toEqual([]);
  });
});

test.describe('axe on the table settings', () => {
  test('the Table settings panel and dialog, a roster mark, and a 4d6 roll', async ({ crew }, testInfo) => {
    const staged = await stagedTable(crew, 'lobby');
    const { ruth, sam, tableId } = staged;
    // Wren comes from another table, and the house rules make the rest of the party's creation rules differ.
    const elsewhere = await sam.client.createTable({ name: 'Sam alone' });
    const other = await createCharacter(sam.client, { name: 'Wren', classId: 'thief' }, elsewhere.id);
    await sam.client.addToRoster(tableId, other.id);
    await ruth.client.updateTable(tableId, {
      settings: {
        ruleset: { ability_score_method: '4d6_drop_lowest', max_hp_at_first_level: true },
        ability_score_rerolls: 2,
        sub_par_restart: true,
      },
    });
    const found: string[] = [];
    const check = async (page: Page, label: string, include?: string) => {
      await page.waitForTimeout(600);
      await shoot(page, label);
      found.push(
        ...describeViolations(await seriousViolations(page, testInfo, label, include)).map(
          (v) => `${label}: ${v}`,
        ),
      );
    };

    for (const [who, actor] of [
      ['referee', ruth],
      ['player', sam],
    ] as const) {
      await openTable(actor.page, staged.path);
      await settle(actor.page, 'lobby');
      // A referee changes the settings in the dialog, on each of its tabs, and a player reads them in the summary.
      if (who === 'referee') {
        await actor.page.getByRole('button', { name: 'Change settings' }).click();
        const settings = actor.page.getByRole('dialog', { name: 'Table settings' });
        await expect(settings.getByRole('switch', { name: '4d6 drop lowest' })).toBeChecked();
        await check(actor.page, 'lobby-settings-characters', '[role="dialog"]');
        await settings.getByRole('tab', { name: 'Running the table' }).click();
        await expect(settings.getByRole('combobox', { name: 'Caller' })).toBeVisible();
        await check(actor.page, 'lobby-settings-table', '[role="dialog"]');
        await settings.getByRole('tab', { name: 'Rules of play' }).click();
        await expect(settings.getByRole('switch', { name: 'Weapon reload' })).toBeVisible();
        await check(actor.page, 'lobby-settings-play', '[role="dialog"]');
        await actor.page.keyboard.press('Escape');
        await expect(settings).toHaveCount(0);
      } else {
        await expect(actor.page.getByText('Roll 4d6, drop the lowest')).toBeVisible();
      }
      await check(actor.page, `lobby-rules-${who}`);
    }
    await ruth.page.getByRole('button', { name: 'Other table: show why' }).click();
    await expect(ruth.page.getByRole('dialog', { name: 'Other table' })).toBeVisible();
    await check(ruth.page, 'roster-mark');
    await ruth.page.keyboard.press('Escape');

    await sam.seedAbilityRolls([5]);
    await sam.page
      .getByRole('region', { name: 'Your other characters' })
      .getByRole('button', { name: 'Create a character' })
      .click();
    const dialog = sam.page.getByRole('dialog', { name: 'Create a character' });
    await dialog.getByRole('button', { name: 'Roll ability scores' }).click();
    await expect(dialog.getByRole('region', { name: 'Classes', exact: true })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Roll again' })).toBeVisible();
    await check(sam.page, 'wizard-4d6', '[role="dialog"]');
    expect(found).toEqual([]);
  });
});

test.describe('user colors', () => {
  test('every user color reads as a name in the feed', async ({ crew }, testInfo) => {
    const staged = await stagedTable(crew, 'exploring');
    const { ruth } = staged;
    const { USER_COLORS } = await import('@bxvtt/shared/protocol');
    await openTable(ruth.page, staged.path);
    await openStory(ruth.page);
    const failing: string[] = [];
    for (const color of USER_COLORS) {
      await ruth.client.updateMe({ color });
      await ruth.client.postFeed(staged.tableId, { text: `Written in ${color}.` });
      await expect(ruth.page.getByRole('region', { name: 'Story' })).toContainText(`Written in ${color}.`);
      const violations = await seriousViolations(
        ruth.page,
        testInfo,
        `color-${color.slice(1)}`,
        '[aria-label="Story"]',
      );
      if (violations.some((violation) => violation.id === 'color-contrast')) failing.push(color);
    }
    expect(failing, 'user colors whose names fail contrast in the feed').toEqual([]);
  });
});

test.describe('keyboard', () => {
  for (const stage of ['lobby', 'town', 'exploring', 'battle'] as const) {
    test(`tabbing through the ${stage} screen shows each focus and never traps it`, async ({ crew }) => {
      const staged = await stagedTable(crew, stage);
      const { page } = staged.sam;
      await openTable(page, staged.path);
      await settle(page, stage);
      expect(await positiveTabIndexes(page), 'elements with a positive tabindex').toEqual([]);
      const { stops, trapped } = await tabWalk(page);
      expect(
        trapped,
        `focus got stuck after: ${stops
          .slice(-6)
          .map((s) => s.label)
          .join(' > ')}`,
      ).toBe(false);
      expect(stops.length).toBeGreaterThan(5);
      expect(
        stops.filter((stop) => !stop.indicated).map((stop) => stop.label),
        'focused elements without a visible focus indicator',
      ).toEqual([]);
      expect(
        stops.filter((stop) => !stop.visible).map((stop) => stop.label),
        'focused elements outside the viewport',
      ).toEqual([]);
    });
  }

  test('the home page and the join page work from the keyboard alone', async ({ crew }) => {
    const visitor = await crew.person('Visitor', { signedIn: false });
    const { page } = visitor;
    await page.goto('/');
    const create = page.getByRole('button', { name: 'Referee a table' });
    await expect(page.getByRole('link', { name: 'The Drowned Bell' })).toBeVisible();
    const order: string[] = [];
    for (
      let press = 0;
      press < 15 && !(await create.evaluate((element) => element === document.activeElement));
      press += 1
    ) {
      await page.keyboard.press('Tab');
      order.push(await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 80) ?? ''));
    }
    await expect(create, `focus went to: ${order.join(' | ')}`).toBeFocused();
    await page.keyboard.press('Enter');
    // The form takes the button's place, and focus is in its first field.
    await expect(page.getByRole('textbox', { name: 'Your name' })).toBeFocused();
    await page.keyboard.type('Keyboard Kate');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('textbox', { name: 'Table name' })).toBeFocused();
    await page.keyboard.type('Keys only');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/tables\/tbl_/);
  });
});

test.describe('layout', () => {
  const viewports = [
    { width: 1440, height: 900 },
    { width: 1024, height: 768 },
    { width: 820, height: 1180 },
  ];

  for (const stage of ['lobby', 'town', 'exploring', 'battle'] as const) {
    test(`the ${stage} screen fits 1440x900, 1024x768, and 820x1180`, async ({ crew }) => {
      const staged = await stagedTable(crew, stage);
      const { page } = staged.sam;
      await openTable(page, staged.path);
      await settle(page, stage);
      const found: string[] = [];
      for (const viewport of viewports) {
        await page.setViewportSize(viewport);
        await page.waitForTimeout(600);
        await shoot(page, `layout-${stage}-${viewport.width}x${viewport.height}`);
        for (const problem of await layoutProblems(page))
          found.push(`${viewport.width}x${viewport.height}: ${problem}`);
      }
      expect(found).toEqual([]);
    });
  }

  test('below 1100 px the dock moves into a drawer that opens and closes', async ({ crew }) => {
    const staged = await stagedTable(crew, 'exploring', { viewport: { width: 1024, height: 768 } });
    const { page } = staged.sam;
    await openTable(page, staged.path);
    await settle(page, 'exploring');
    await expect(page.getByRole('complementary', { name: 'Panels' })).toBeHidden();
    await page
      .getByRole('button', { name: /(open|show|collapse) panels/i })
      .first()
      .click();
    await expect(page.getByRole('tab', { name: 'Party' })).toBeVisible();
    await shoot(page, 'layout-drawer-open');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('tab', { name: 'Party' })).toBeHidden();
  });
});

test.describe('reduced motion', () => {
  test('with prefers-reduced-motion, nothing animates for long', async ({ crew }) => {
    const staged = await stagedTable(crew, 'exploring', { reducedMotion: 'reduce' });
    const { page } = staged.sam;
    await openTable(page, staged.path);
    await settle(page, 'exploring');
    await openStory(page);
    await page.getByRole('textbox', { name: 'Message the table' }).fill('/roll 3d6');
    await page.keyboard.press('Enter');
    await page.getByRole('application', { name: /^Dungeon map/ }).focus();
    await page.keyboard.press('ArrowUp');
    // Sample the running animations while the roll and the move would animate.
    const long: string[] = [];
    for (let sample = 0; sample < 10; sample += 1) {
      const running = await page.evaluate(() =>
        document
          .getAnimations()
          .filter((animation) => animation.playState === 'running')
          .map((animation) => {
            const timing = animation.effect?.getComputedTiming();
            const duration = typeof timing?.duration === 'number' ? timing.duration : 0;
            const target = (animation.effect as KeyframeEffect | null)?.target;
            const targetClass = target?.getAttribute('class') ?? '';
            const name =
              animation instanceof CSSAnimation
                ? animation.animationName
                : animation instanceof CSSTransition
                  ? animation.transitionProperty
                  : 'script';
            const iterations = timing?.iterations ?? 1;
            return { name, duration, iterations, target: targetClass.slice(0, 60) };
          })
          // A loading spinner is essential motion, so reduced motion may keep it turning.
          .filter((animation) => !/spin/i.test(animation.name))
          .filter((animation) => animation.duration > 200 || animation.iterations === Infinity)
          .map(
            (animation) =>
              `${animation.name} ${animation.duration}ms x${animation.iterations} on ${animation.target}`,
          ),
      );
      long.push(...running);
      await page.waitForTimeout(100);
    }
    expect([...new Set(long)], 'animations longer than 200 ms under reduced motion').toEqual([]);
  });
});

test.describe('axe with the adventure module open', () => {
  /** Opens the module with Shift+M, which works once the module's chunk has loaded. */
  async function openModule(page: Page) {
    const module = page.getByRole('complementary', { name: 'Adventure module' });
    await expect(async () => {
      if (!(await module.isVisible())) await page.locator('body').press('Shift+M');
      await expect(module).toBeVisible({ timeout: 1_000 });
    }).toPass();
    await expect(module.locator('[data-page-title]')).toBeVisible();
    return module;
  }

  test('the pane beside the map, then covering it, in play', async ({ crew }, testInfo) => {
    // The pane fits beside the map at 1440 px with the page column folded.
    const staged = await stagedTable(crew, 'exploring', { pageCollapsed: true });
    const { page } = staged.ruth;
    await openTable(page, staged.path);
    await settle(page, 'exploring');
    const module = await openModule(page);
    const bar = page.getByRole('separator', { name: 'Resize the adventure module' });
    await bar.focus();
    await page.keyboard.press('Home');
    await page.waitForTimeout(400);
    await shoot(page, 'module-pane');
    const found = describeViolations(await seriousViolations(page, testInfo, 'module-pane'));
    // The page links show "Previous" or "Next" and a title, and their names are that text.
    const next = module.getByRole('navigation', { name: 'Previous and next page' }).getByRole('link').last();
    await expect(next).toHaveAccessibleName(/^Next \S/);

    await page.keyboard.press('End');
    await expect(module.getByRole('button', { name: 'Show map' })).toBeVisible();
    await page.waitForTimeout(400);
    await shoot(page, 'module-pane-covering');
    found.push(...describeViolations(await seriousViolations(page, testInfo, 'module-pane-covering')));
    expect(found).toEqual([]);
  });

  test('the pane beside the lobby, then covering it', async ({ crew }, testInfo) => {
    const staged = await stagedTable(crew, 'lobby');
    const { page } = staged.ruth;
    await openTable(page, staged.path);
    await settle(page, 'lobby');
    await page.getByRole('button', { name: 'Read The Drowned Bell' }).click();
    const module = page.getByRole('complementary', { name: 'Adventure module' });
    await expect(module.locator('[data-page-title]')).toBeVisible();
    await page.waitForTimeout(400);
    await shoot(page, 'module-lobby-pane');
    const found = describeViolations(await seriousViolations(page, testInfo, 'module-lobby-pane'));
    await page.getByRole('separator', { name: 'Resize the adventure module' }).focus();
    await page.keyboard.press('End');
    await expect(module.getByRole('button', { name: 'Show lobby' })).toBeVisible();
    await page.waitForTimeout(400);
    found.push(...describeViolations(await seriousViolations(page, testInfo, 'module-lobby-covering')));
    expect(found).toEqual([]);
  });
});
