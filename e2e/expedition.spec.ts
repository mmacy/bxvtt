/**
 * The end of an expedition in a game with no referee: the notice of one that is still open, a character who waits in town
 * and comes back, and a fallen party in town.
 */
import type { Page } from '@playwright/test';
import { describeViolations, seriousViolations } from './support/a11y';
import { expect, test } from './support/fixtures';
import {
  carriedToTheMarket,
  force,
  gameInThePriory,
  hireRetainer,
  openGame,
  startGameWithNoReferee,
} from './support/game';
import { send, waitForGame } from './support/table';

const PHONE = { width: 390, height: 844 };
const TO_TOWN = { command_type: 'place_party', location: { kind: 'town' } };

async function expectAccessible(page: Page, label: string): Promise<void> {
  expect(describeViolations(await seriousViolations(page, test.info(), label))).toEqual([]);
}

/** Expects focus on something that shows, and not on the page or behind something else. */
async function expectVisibleFocus(page: Page): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const focused = document.activeElement;
        if (focused === null || focused === document.body || focused.tagName === 'MAIN') return 'nowhere';
        const box = focused.getBoundingClientRect();
        const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return top !== null && focused.contains(top) ? 'on screen' : `covered: ${focused.textContent}`;
      }),
    )
    .toBe('on screen');
}

/** Opens the party panel, which is behind a button on a phone. */
async function openParty(page: Page) {
  await page.getByRole('button', { name: 'Open panels' }).click();
  await page.getByRole('tab', { name: 'Party' }).click();
}

test('the party ends its expedition in town once a character who waited is back', async ({ crew }) => {
  const ana = await crew.person('Ana');
  const ben = await crew.person('Ben');
  // Something other than the party's own journey brings it to town, so the expedition isn't over.
  const { tableId, game } = await carriedToTheMarket({ starter: ana, friends: [ben] });
  const [, second] = game.view.party;
  if (second === undefined) throw new Error('The party is too small.');
  await ana.client.setSeat(tableId, second.id, ben.id);
  await ben.page.setViewportSize(PHONE);
  await openGame(ana.page, tableId);
  await openGame(ben.page, tableId);

  for (const { page } of [ana, ben]) await expect(page.getByText('Expedition open')).toBeVisible();
  const setOut = ana.page.getByRole('button', { name: 'Set out' });
  await expect(setOut).toHaveAccessibleDescription(/The expedition isn't over\.$/);
  await expectAccessible(ana.page, 'expedition-open');

  await openParty(ben.page);
  await ben.page.getByRole('button', { name: second.name, exact: true }).click();
  await ben.page.getByRole('button', { name: `More actions for ${second.name}` }).click();
  await ben.page.getByRole('menuitem', { name: 'Leave in town' }).click();
  const question = ben.page.getByRole('alertdialog');
  await expect(question).toContainText('they get no XP from it and their treasure earns none.');
  await question.getByRole('button', { name: 'Leave in town' }).click();

  // Everyone sees who waits, and only the person who played them can bring them back.
  const back = (page: Page) => page.getByRole('button', { name: `Bring back ${second.name}` });
  const waiting = ana.page.getByRole('list', { name: 'Waiting in town' });
  await expect(waiting).toContainText(second.name);
  await expect(back(ana.page)).toHaveCount(0);
  await expect(ana.page.getByText(/^.*Characters left in town get no XP/)).toBeVisible();
  await expect(back(ben.page)).toBeVisible();
  const overflows = await ben.page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(overflows).toBe(false);
  await expectAccessible(ben.page, 'waiting-in-town');
  await back(ben.page).click();
  await expect(ben.page.getByRole('button', { name: second.name, exact: true })).toBeFocused();
  await expect(waiting).toHaveCount(0);
  const now = await ana.client.getGame(tableId);
  expect(now.seats.find((seat) => seat.member_id === second.id)?.user_id).toBe(ben.id);

  await ana.page.getByRole('button', { name: 'End the expedition' }).click();
  for (const { page } of [ana, ben]) await expect(page.getByText('Expedition open')).toHaveCount(0);
  await expect(setOut).toBeEnabled();
  await expectVisibleFocus(ana.page);
});

test('coin spent before the expedition ends costs its worth in experience, and a restored save gives it back', async ({
  crew,
}) => {
  const ana = await crew.person('Ana');
  const { page, client } = ana;
  const { tableId } = await carriedToTheMarket({ starter: ana });
  const save = await client.createSave(tableId, 'Home with the pearl');
  /** Ends the expedition on the screen, and gives the award that the return card shows. */
  const end = async (): Promise<number> => {
    await page.getByRole('button', { name: 'End the expedition' }).click();
    const card = page.locator('[data-return-card]');
    await expect(card).toBeVisible();
    const award = /From treasure\s+([\d,]+)/.exec(await card.innerText())?.[1];
    if (award === undefined) throw new Error(`The card has no award: ${await card.innerText()}`);
    return Number(award.replace(',', ''));
  };
  await openGame(page, tableId);
  await page.getByRole('button', { name: /^Buy at / }).click();
  await expect(
    page.getByText('Spending coin before the expedition ends can cost the party XP.'),
  ).toBeVisible();
  await page.getByRole('button', { name: /^Add Torch/ }).click();
  await page.getByRole('button', { name: /^Buy for / }).click();
  await page.getByRole('button', { name: 'Back to the town square' }).click();
  const spent = await end();

  await client.restoreSave(tableId, save.id);
  await expect(page.getByText('Expedition open')).toBeVisible();
  const kept = await end();
  // A torch costs a gold piece, which is worth a point of experience.
  expect(kept - spent).toBe(1);
});

test('a reason goes when it no longer holds, and focus follows the retainer whom a friend brings back', async ({
  crew,
}) => {
  const ana = await crew.person('Ana');
  const ben = await crew.person('Ben');
  const started = await startGameWithNoReferee({ starter: ana, friends: [ben], grid: 'default' });
  const { tableId, game } = started;
  const [employer, second] = game.view.party;
  if (employer === undefined || second === undefined) throw new Error('The party is too small.');
  await ana.client.setSeat(tableId, second.id, ben.id);
  // Nobody plays a retainer, so anyone can bring one back, but not before the employer.
  const retainer = await hireRetainer(ana.client, tableId);
  if (retainer === undefined) throw new Error('Nobody took the offer.');
  await force(ana, started, [{ command_type: 'damage_member', character_id: retainer.id, amount: 1000 }]);
  await send(ana.client, tableId, { command_type: 'leave_behind', character_id: retainer.id });
  await send(ana.client, tableId, { command_type: 'leave_behind', character_id: employer.id });
  await ben.page.setViewportSize(PHONE);
  await openGame(ana.page, tableId);
  await openGame(ben.page, tableId);
  await openParty(ben.page);
  const back = (page: Page, name: string) => page.getByRole('button', { name: `Bring back ${name}` });
  const row = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
  await back(ben.page, retainer.name).click();
  const reason = ben.page.getByText(`${retainer.name}'s employer, ${employer.name}, is still in town.`);
  await expect(reason.first()).toBeVisible();
  await expect(back(ben.page, retainer.name)).toBeFocused();
  await back(ana.page, employer.name).click();
  await expect(row(ben.page, employer.name)).toBeVisible();
  await expect(ben.page.getByRole('alert').filter({ hasText: 'is still in town' })).toHaveCount(0);
  // Ben's focus is on the row that Ana brings back, on a phone, where the panels are a drawer.
  await back(ben.page, retainer.name).focus();
  await back(ana.page, retainer.name).click();
  await expect(row(ana.page, retainer.name)).toBeFocused();
  await expect(row(ben.page, retainer.name)).toBeFocused();
  await expectVisibleFocus(ben.page);
});

test('the rescue of a fallen party goes to the temple once, and focus goes with it', async ({ crew }) => {
  const ana = await crew.person('Ana');
  const started = await gameInThePriory({ starter: ana });
  const [, ...others] = started.game.view.party;
  await force(ana, started, [
    { command_type: 'grant_coins', character_id: started.game.view.party[0]?.id, coins: { gp: 9000 } },
    ...[...others, started.game.view.party[0]].map((member) => ({
      command_type: 'damage_member',
      character_id: member?.id,
      amount: 1000,
    })),
    TO_TOWN,
  ]);
  const { page } = ana;
  await openGame(page, started.tableId);
  const temple = page.getByRole('button', { name: /^Go to the temple/ });
  await expect(temple).toHaveCount(1);
  await temple.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 2, name: /temple/i })).toBeFocused();
  await expectVisibleFocus(page);
});

for (const [size, viewport] of [
  ['a desktop', { width: 1440, height: 900 }],
  ['a phone', PHONE],
] as const)
  test(`a game whose party has left opens on its end, on ${size}`, async ({ crew }) => {
    const ana = await crew.person('Ana');
    const ben = await crew.person('Ben');
    const started = await startGameWithNoReferee({ starter: ana, friends: [ben], grid: 'default' });
    // bxvtt lets only a fallen party give up, so a party that left comes from the game service.
    await force(ana, started, [{ command_type: 'leave_adventure' }]);
    for (const { page } of [ana, ben]) {
      await page.setViewportSize(viewport);
      await page.goto(`/tables/${started.tableId}`);
      await expect(page.getByRole('heading', { name: 'The party has left the adventure' })).toBeVisible({
        timeout: 20_000,
      });
      for (const name of ['Set out', 'End the expedition', 'End the game', /^Buy at /, /^Go to the temple/])
        await expect(page.getByRole('button', { name })).toHaveCount(0);
      await expect(page.getByText('Fallen', { exact: true })).toHaveCount(0);
    }
  });

test('a fallen party in town has its saves and an end', async ({ crew }) => {
  const ana = await crew.person('Ana');
  const started = await gameInThePriory({ starter: ana });
  const { tableId, game } = started;
  const blows = game.view.party.map(({ id }) => ({
    command_type: 'damage_member',
    character_id: id,
    amount: 1000,
  }));
  await force(ana, started, [...blows, TO_TOWN]);
  const { page } = ana;
  await page.setViewportSize(PHONE);
  await openGame(page, tableId);
  await expect(page.getByText("The party can't win until one of the fallen stands again.")).toBeVisible();
  await expect(page.getByText('Expedition open')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Restore a save' })).toHaveCount(1);
  await expectAccessible(page, 'fallen-in-town');
  await page.getByRole('button', { name: 'End the game' }).click();
  const question = page.getByRole('alertdialog', { name: 'End the game?' });
  await question.getByRole('button', { name: 'End the game' }).click();
  await waitForGame(ana.client, tableId, (now) => now.mode === 'game_over', 'the end of the game');
  await expect(page.getByRole('heading', { name: 'The party has fallen' })).toBeVisible();
});
