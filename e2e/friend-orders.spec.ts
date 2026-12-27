/**
 * The orders of a friend who is away, in a battle on a grid with no referee: one person at a time has them, everyone sees
 * who that is, and a person who is the only one here has them without a press.
 */
import type { Page, WebSocketRoute } from '@playwright/test';
import { boardOf } from './support/combat';
import { expect, test, type Actor, type Crew } from './support/fixtures';
import { gameInThePriory, meetTheGoblins, openGame, startGameWithNoReferee } from './support/game';
import { screenshot } from './support/referee';
import { enterDungeon, send } from './support/table';

/** With this seed, everyone stands through the two rounds that the test plays. */
const SEED = 7;

const bar = (page: Page) => page.getByRole('toolbar', { name: 'Party actions' });
const turnOf = (page: Page, name: string) => page.getByRole('region', { name: `${name}'s turn` });
const button = (page: Page, name: string | RegExp) => bar(page).getByRole('button', { name });
/** The button that only the person who gives a member's orders has. */
const end = (page: Page, name: string) => button(page, `End ${name}'s turn`);

/** Brings Ana, Ben, and Cy to the goblins, with Cy away, and plays until a member of Cy's acts. */
async function battle(crew: Crew) {
  const ana = await crew.person('Ana');
  const ben = await crew.person('Ben');
  const cy = await crew.person('Cy');
  const { tableId } = await startGameWithNoReferee({
    starter: ana,
    friends: [ben, cy],
    seed: SEED,
    grid: 'default',
  });
  // The server rolls three characters, and Cy brings one more.
  await send(cy.client, tableId, { command_type: 'roll_recruit' });
  await send(cy.client, tableId, {
    command_type: 'enrol_recruit',
    name: 'Dagna Flint',
    class_id: 'fighter',
    alignment: 'neutral',
  });
  const game = await enterDungeon(ana.client, tableId, 'priory');
  const [anas, bens, ...cys] = game.view.party;
  if (anas === undefined || bens === undefined || cys.length < 2)
    throw new Error('The party has fewer than four members.');
  const owners: Record<string, Actor> = { [anas.id]: ana, [bens.id]: ben };
  await ana.client.setSeat(tableId, bens.id, ben.id);
  for (const { id } of cys) {
    owners[id] = cy;
    if (game.seats.some((seat) => seat.member_id === id && seat.user_id === ana.id))
      await ana.client.setSeat(tableId, id, cy.id);
  }
  await meetTheGoblins(ana.client, tableId);
  await send(ana.client, tableId, { command_type: 'engage_battle' });

  /** Ends turns until one of Cy's members acts, other than `not`, and says who it is. */
  const untilCys = async (not?: string): Promise<{ id: string; name: string }> => {
    for (let turn = 0; turn < 20; turn += 1) {
      const now = await ana.client.getGame(tableId);
      const tactical = now.view.encounter?.tactical;
      const [acting] = tactical?.acting ?? [];
      if (tactical?.round_open !== true || acting === undefined) {
        await ana.client.openTacticalRound(tableId);
        continue;
      }
      const member = cys.find(({ id }) => id === acting);
      if (member !== undefined && member.id !== not) return member;
      await send(ana.client, tableId, { command_type: 'end_tactical_turn', character_id: acting }).catch(() =>
        send(owners[acting]?.client ?? ana.client, tableId, {
          command_type: 'end_tactical_turn',
          character_id: acting,
        }),
      );
    }
    throw new Error("None of Cy's members acts.");
  };
  // Both are here before Cy goes, because a person who is here alone has the orders at once.
  for (const { page } of [ana, ben]) await openGame(page, tableId);
  await cy.client.setAway(tableId, true);
  const first = await untilCys();
  return { tableId, ana, ben, cy, anas, bens, first, untilCys };
}

test('one person at a time gives the orders of a friend who is away', async ({ crew }) => {
  const { tableId, ana, ben, cy, anas, bens, first, untilCys } = await battle(crew);

  // Nobody has the orders, so both can take them, and each panel stays on its person's own member.
  for (const [{ page }, own] of [
    [ana, anas],
    [ben, bens],
  ] as const) {
    await expect(bar(page).getByText(`Waiting for Cy (${first.name}).`)).toBeVisible({ timeout: 30_000 });
    await expect(button(page, 'Give orders')).toBeVisible();
    await expect(turnOf(page, own.name)).toBeVisible();
    await expect(end(page, first.name)).toHaveCount(0);
  }

  await button(ana.page, 'Give orders').click();
  await expect(end(ana.page, first.name)).toBeFocused();
  await expect(turnOf(ana.page, first.name)).toBeVisible();
  await expect(bar(ben.page).getByText(`Waiting for Ana (${first.name}).`)).toBeVisible();
  await expect(button(ben.page, 'Take over')).toBeVisible();
  await expect(turnOf(ben.page, bens.name)).toBeVisible();

  await screenshot(ben.page, 'friend-orders-1440');

  // A reload keeps the orders. Until the page is back, Ben sees who has them and can still take them over.
  const { page: anasPage } = ana;
  const address = anasPage.url();
  await anasPage.goto('about:blank');
  await expect(bar(ben.page).getByText(`Waiting for Ana (${first.name}).`)).toBeVisible();
  await expect(button(ben.page, 'Take over')).toBeVisible();
  await anasPage.goto(address);
  await expect(end(anasPage, first.name)).toBeVisible();
  await expect(turnOf(anasPage, first.name)).toBeVisible();
  await expect(button(ben.page, 'Take over')).toBeVisible();

  // Ana has the orders of Cy's other members too.
  const second = await untilCys(first.id);
  await expect(end(ana.page, second.name)).toBeVisible({ timeout: 60_000 });
  await boardOf(ana.page).focus();
  await button(ben.page, 'Take over').click();
  await expect(end(ben.page, second.name)).toBeFocused();
  await expect(bar(ana.page).getByText(`Waiting for Ben (${second.name}).`)).toBeVisible();
  await expect(turnOf(ana.page, anas.name)).toBeVisible();
  await expect(button(ana.page, 'Take over')).toBeFocused();

  // On a phone the button keeps its label, and the line shows once: in the sheet, or beside the button while the sheet
  // says what the goblins did.
  await ana.page.setViewportSize({ width: 390, height: 844 });
  await expect(button(ana.page, 'Take over')).toBeInViewport({ ratio: 1 });
  await expect(button(ana.page, 'Take over').getByText('Take over')).toBeVisible();
  const sheet = ana.page.getByRole('region', { name: 'Battle', exact: true });
  await expect(sheet.or(bar(ana.page)).getByText(`Waiting for Ben (${second.name}).`)).toHaveCount(1);
  await screenshot(ana.page, 'friend-orders-390');
  await ana.page.setViewportSize({ width: 1440, height: 900 });

  // Cy is back, and gives their own orders.
  await cy.client.setAway(tableId, false);
  await openGame(cy.page, tableId);
  await expect(end(cy.page, second.name)).toBeVisible({ timeout: 30_000 });
  for (const { page } of [ana, ben]) {
    await expect(bar(page).getByText(`Waiting for Cy (${second.name}).`)).toBeVisible();
    await expect(button(page, /^(Give orders|Take over|End .*)$/)).toHaveCount(0);
  }

  // Ana is the only one here, so nobody else could give the orders, and Ana has them at once.
  await cy.client.setAway(tableId, true);
  await expect(button(ana.page, 'Give orders')).toBeVisible();
  await ben.client.setAway(tableId, true);
  await expect(end(ana.page, second.name)).toBeVisible();
  await expect(turnOf(ana.page, second.name)).toBeVisible();
  await expect(button(ana.page, /^(Give orders|Take over)$/)).toHaveCount(0);
});

test('two people who press together see the same name', async ({ crew }) => {
  const { ana, ben, first } = await battle(crew);
  const people = [ana, ben];
  const presses = [];
  for (const { page } of people) presses.push(await button(page, 'Give orders').elementHandle());
  // The slower press can come after the button has gone, so it isn't tried again.
  await Promise.all(
    presses.map((press) =>
      press?.evaluate((element: HTMLElement) => {
        element.focus();
        element.click();
      }),
    ),
  );
  // One of them has the orders, and the other's line says so.
  const has = async ({ page }: Actor) => (await end(page, first.name).count()) > 0;
  await expect.poll(async () => (await has(ana)) !== (await has(ben))).toBe(true);
  const [taker, other] = (await has(ana)) ? [ana, ben] : [ben, ana];
  await expect(bar(other.page).getByText(`Waiting for ${taker.name} (${first.name}).`)).toBeVisible();
  await expect(button(other.page, 'Take over')).toBeVisible();
});

test('a person alone has no choices while the connection is lost, and has them again as soon as it is back', async ({
  crew,
}) => {
  const ana = await crew.person('Ana');
  const { client, page } = ana;
  const { tableId } = await gameInThePriory({ starter: ana, seed: SEED, grid: 'default' });
  await meetTheGoblins(client, tableId);
  await send(client, tableId, { command_type: 'engage_battle' });
  await client.openTacticalRound(tableId);
  let lost = false;
  let connection: WebSocketRoute | null = null;
  await page.routeWebSocket(/\/ws$/, (socket) => {
    if (lost) {
      void socket.close({ code: 4000 });
      return;
    }
    connection = socket;
    socket.connectToServer();
  });
  await openGame(page, tableId);
  const ends = button(page, /^End .*'s turn$/).first();
  await expect(ends).toBeEnabled({ timeout: 30_000 });
  const { revision } = await client.getGame(tableId);

  lost = true;
  await (connection as WebSocketRoute | null)?.close({ code: 4000 });
  await expect(page.getByText('Reconnecting', { exact: true })).toBeVisible();
  await expect(ends).toBeDisabled();
  await page.keyboard.press('e');
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await screenshot(page, 'grid-reconnecting-1440');

  lost = false;
  await expect(page.getByText('Reconnecting', { exact: true })).toHaveCount(0, { timeout: 20_000 });
  // No second passes, because no friend had the orders.
  await expect(ends).toBeEnabled({ timeout: 500 });
  expect((await client.getGame(tableId)).revision).toBe(revision);
});
