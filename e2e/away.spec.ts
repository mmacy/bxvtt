/**
 * The limits that the server's clock decides in a game with no referee: a person who does nothing for 2 minutes while a
 * battle waits for them, a person whose browser is gone for 30 seconds, and a round that has waited 5 minutes for
 * someone who is here. On a grid with individual initiative, a person has 1 minute for their own turn. The spec starts a server of its own, on `E2E_CLOCK_PORT`, and moves its clock.
 */
import type { MemberView } from '@bxvtt/shared/bxapi';
import type { Locator, Page } from '@playwright/test';
import { declarationRow, pointWithTip } from './support/combat';
import { expect, test, type Actor, type Crew, type PersonOptions } from './support/fixtures';
import { gameInThePriory, meetTheGoblins, openGame } from './support/game';
import { HAS_BUILD, NO_BUILD, startClockServer, type ClockServer } from './support/own-server';
import { screenshot } from './support/referee';
import { send, waitForGame } from './support/table';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
/** With this seed, everyone in the party can act in round 1. */
const SEED = 7;

let server: ClockServer;

test.skip(!HAS_BUILD, NO_BUILD);

test.beforeAll(async () => {
  server = await startClockServer(Number(process.env.E2E_CLOCK_PORT ?? 8688));
});

test.afterAll(() => server?.stop());

/** A battle that waits for Ben alone: Ana has declared for everyone else. Ben plays `bens`, and `more` when `count` is above 1. */
async function battleThatWaitsForBen(
  crew: Crew,
  count = 1,
): Promise<{ ana: Actor; ben: Actor; tableId: string; bens: MemberView; more: MemberView[] }> {
  const ana = await crew.person('Ana', { origin: server.origin });
  const ben = await crew.person('Ben', { origin: server.origin });
  const { tableId, game } = await gameInThePriory({ starter: ana, friends: [ben], seed: SEED });
  const [bens, ...more] = game.view.party.slice(1, 1 + count);
  if (bens === undefined) throw new Error('The party has one member.');
  const played = [bens, ...more].map((member) => member.id);
  for (const id of played) await ana.client.setSeat(tableId, id, ben.id);
  let now = await ana.client.getGame(tableId);
  for (let step = 0; step < 3 && now.mode === 'exploring'; step += 1)
    now = await send(ana.client, tableId, { command_type: 'move_party', direction: 'north' });
  await send(ana.client, tableId, { command_type: 'engage_battle' });
  for (const { page } of [ana, ben]) {
    await page.clock.install();
    await openGame(page, tableId);
  }
  const { view } = await ana.client.getGame(tableId);
  for (const id of view.encounter?.declarers ?? [])
    if (!played.includes(id)) await ana.client.declare(tableId, id, { action: 'hold' });
  return { ana, ben, tableId, bens, more };
}

/** The buttons in a member's row of the battle board, which only someone who may declare for them has. */
const orders = ({ page }: Actor, member: MemberView) => declarationRow(page, member.name).getByRole('button');

const story = ({ page }: Actor) => page.getByRole('region', { name: 'Story' });

test('a person who does nothing while a battle waits is away, and reads who gave orders on their return', async ({
  crew,
}) => {
  const { ana, ben, tableId, bens } = await battleThatWaitsForBen(crew);
  const people = [ana, ben];
  await ben.page.mouse.move(400, 5);
  await server.pass(2 * MINUTE - 20 * SECOND, people, [ana]);
  await expect(orders(ana, bens)).toHaveCount(0);
  await expect(ana.page.getByText('Away', { exact: true })).toHaveCount(0);

  // The server marks Ben away at their first heartbeat after the 2 minutes, and a heartbeat comes every 20 seconds.
  await server.pass(45 * SECOND, people, [ana]);
  await expect(story(ana).getByText(`Ben is away. Anyone can give orders for ${bens.name}.`)).toBeVisible();
  await expect(story(ana).getByText('Ben is back.')).toHaveCount(0);
  await expect(orders(ana, bens).first()).toBeVisible();
  // Ben didn't choose to step away, so nothing covers their screen, and any input brings them back.
  await expect(ben.page.getByRole('button', { name: "I'm back" })).toHaveCount(0);

  const { revision } = await ana.client.getGame(tableId);
  await ana.client.declare(tableId, bens.id, { action: 'hold' });
  await waitForGame(ana.client, tableId, (game) => game.revision > revision, 'the round to resolve');
  await expect(story(ana).getByText(`Ana, for ${bens.name}`)).toBeVisible({ timeout: 30_000 });

  await ben.page.mouse.move(420, 8);
  await expect(
    ben.page.getByText(`While you were away, Ana gave orders for ${bens.name}.`).first(),
  ).toBeVisible();
  await expect(story(ana).getByText('Ben is back.')).toBeVisible();
  await expect(orders(ana, bens)).toHaveCount(0);
});

test('a person back from idling in a round that is not over reads who gave orders', async ({ crew }) => {
  // Ben plays two characters, so the round stays open after Ana declares for one of them.
  const { ana, ben, tableId, bens, more } = await battleThatWaitsForBen(crew, 2);
  const people = [ana, ben];
  await ben.page.mouse.move(400, 5);
  await server.pass(2 * MINUTE + 25 * SECOND, people, [ana]);
  const names = [bens, ...more].map((member) => member.name).join(' and ');
  await expect(story(ana).getByText(`Ben is away. Anyone can give orders for ${names}.`)).toBeVisible();
  await ana.client.declare(tableId, bens.id, { action: 'hold' });
  await ben.page.mouse.move(420, 8);
  await expect(
    ben.page.getByText(`While you were away, Ana gave orders for ${bens.name}.`).first(),
  ).toBeVisible();
});

test('a friend declares for someone who is here once the round has waited 5 minutes', async ({ crew }) => {
  const { ana, ben, tableId, bens } = await battleThatWaitsForBen(crew);
  const people = [ana, ben];
  await server.pass(5 * MINUTE - 20 * SECOND, people, people);
  await expect(orders(ana, bens)).toHaveCount(0);

  await server.pass(30 * SECOND, people, people);
  await expect(orders(ana, bens).first()).toBeVisible();
  // Ben is here the whole time, and keeps the member's controls.
  await expect(ana.page.getByText('Away', { exact: true })).toHaveCount(0);
  await expect(orders(ben, bens).first()).toBeVisible();

  const { revision } = await ana.client.getGame(tableId);
  await ana.client.declare(tableId, bens.id, { action: 'hold' });
  await waitForGame(ana.client, tableId, (game) => game.revision > revision, 'the round to resolve');
  await expect(story(ana).getByText(`Ana, for ${bens.name}`)).toBeVisible({ timeout: 30_000 });
  await expect(ben.page.getByText(/^While you were away/)).toHaveCount(0);
});

test('a person whose browser closed is away after 30 seconds, until they open the game again', async ({
  crew,
}) => {
  const { ana, ben, tableId, bens } = await battleThatWaitsForBen(crew);
  await ben.page.goto('about:blank');
  await server.pass(40 * SECOND, [ana], [ana]);
  await expect(
    ana.page.getByText(`Ben is away. Anyone can give orders for ${bens.name}.`).first(),
  ).toBeVisible();
  const { revision } = await ana.client.getGame(tableId);
  await ana.client.declare(tableId, bens.id, { action: 'hold' });
  await waitForGame(ana.client, tableId, (game) => game.revision > revision, 'the round to resolve');

  await openGame(ben.page, tableId);
  await expect(
    ben.page.getByText(`While you were away, Ana gave orders for ${bens.name}.`).first(),
  ).toBeVisible();
  await expect(story(ana).getByText('Ben is back.')).toBeVisible();
});

const bar = (page: Page) => page.getByRole('toolbar', { name: 'Party actions' });
const button = (page: Page, name: string | RegExp) => bar(page).getByRole('button', { name });
/** The button that only the person who gives a member's orders has. */
const end = (page: Page, member: MemberView) => button(page, `End ${member.name}'s turn`);
/** The hint in the turn panel of someone who may move the member. */
const moves = (page: Page, member: MemberView) =>
  page.getByRole('region', { name: `${member.name}'s turn` }).getByText(/highlighted square/);

/** A battle on a grid in which each of three friends plays one character, on Ben's turn, with the game open for all. */
async function gridBattleOnBensTurn(crew: Crew, bensScreen: PersonOptions = {}) {
  const ana = await crew.person('Ana', { origin: server.origin });
  const ben = await crew.person('Ben', { ...bensScreen, origin: server.origin });
  const cy = await crew.person('Cy', { origin: server.origin });
  const people = [ana, ben, cy];
  const { tableId, game } = await gameInThePriory({
    starter: ana,
    friends: [ben, cy],
    seed: SEED,
    grid: 'default',
  });
  // The last member stands behind the others, so they have squares to move to.
  const [anas, cys, bens] = game.view.party;
  if (anas === undefined || bens === undefined || cys === undefined)
    throw new Error('The party has fewer than three members.');
  const owners: Record<string, Actor> = { [anas.id]: ana, [bens.id]: ben, [cys.id]: cy };
  await ana.client.setSeat(tableId, bens.id, ben.id);
  await ana.client.setSeat(tableId, cys.id, cy.id);
  await meetTheGoblins(ana.client, tableId);
  await send(ana.client, tableId, { command_type: 'engage_battle' });
  await ana.client.openTacticalRound(tableId);
  for (let turn = 0; turn < 3; turn += 1) {
    const [acting = ''] = (await ana.client.getGame(tableId)).view.encounter?.tactical?.acting ?? [];
    if (acting === bens.id) break;
    await send(owners[acting]?.client ?? ana.client, tableId, {
      command_type: 'end_tactical_turn',
      character_id: acting,
    });
  }
  for (const { page } of people) {
    await page.clock.install();
    await openGame(page, tableId);
  }
  await expect(end(ben.page, bens)).toBeEnabled({ timeout: 30_000 });
  const revision = async () => (await ana.client.getGame(tableId)).revision;
  return { ana, ben, cy, people, tableId, bens, revision };
}

test("only the friend who has an idle player's orders has the choices, and the player's next input gives them back", async ({
  crew,
}) => {
  test.slow();
  const { ana, ben, cy, people, bens, revision } = await gridBattleOnBensTurn(crew);
  const { page } = ben;
  const square = await pointWithTip(page, 'Move here');
  const before = await revision();

  /** Ben does nothing for a minute, and Cy takes the orders over from Ana. */
  const cyTakesOver = async () => {
    await server.pass(MINUTE + 25 * SECOND, people, [ana, cy]);
    await button(ana.page, 'Give orders').click();
    await expect(end(ana.page, bens)).toBeEnabled();
    await button(cy.page, 'Take over').click();
    await expect(end(cy.page, bens)).toBeEnabled();
    await expect(moves(cy.page, bens)).toBeVisible();
    for (const other of [ana, ben]) {
      const line = other === ben ? `Cy gives ${bens.name}'s orders.` : `Waiting for Cy (${bens.name}).`;
      await expect(bar(other.page).getByText(line)).toBeVisible();
      await expect(end(other.page, bens)).toHaveCount(0);
      await expect(moves(other.page, bens)).toHaveCount(0);
    }
    await expect(page.getByRole('region', { name: `${bens.name}'s turn` })).toBeVisible();
    await expect(button(page, /^(Act last|Give orders|Take over)$/)).toHaveCount(0);
  };
  /** Ben has the choices, nobody else does, and the input that did that gave no order. */
  const bensAgain = async () => {
    await expect(end(page, bens)).toBeEnabled();
    await expect(moves(page, bens)).toBeVisible();
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    for (const other of [ana, cy]) {
      await expect(bar(other.page).getByText(`Waiting for Ben (${bens.name}).`)).toBeVisible();
      await expect(end(other.page, bens)).toHaveCount(0);
    }
    expect(await revision()).toBe(before);
  };

  const ending = await end(page, bens).boundingBox();
  if (ending === null) throw new Error('Ben has no button to end the turn.');
  const press = async (x: number, y: number) => {
    // The pointer moves and clicks, and clicks again as soon as the choices are back.
    await page.mouse.move(x - 3, y);
    await page.mouse.click(x, y);
    await end(page, bens).waitFor();
    await page.mouse.click(x, y);
  };

  await test.step('a click on a square to move to', async () => {
    await cyTakesOver();
    await screenshot(page, 'idle-player-1440');
    await press(square.x, square.y);
    await bensAgain();
  });
  await test.step('a click on the button that ends the turn', async () => {
    await cyTakesOver();
    await press(ending.x + ending.width / 2, ending.y + ending.height / 2);
    await bensAgain();
  });
  await test.step('E and Enter with the focus on the button', async () => {
    await end(page, bens).focus();
    await cyTakesOver();
    await page.keyboard.press('e');
    await end(page, bens).waitFor();
    await page.keyboard.press('e');
    await page.keyboard.press('Enter');
    await bensAgain();
  });
  await test.step('Enter on the board', async () => {
    await page.keyboard.press('m');
    await page.keyboard.press('ArrowRight');
    await cyTakesOver();
    await page.keyboard.press('Enter');
    await end(page, bens).waitFor();
    await page.keyboard.press('Enter');
    await bensAgain();
  });

  // The turn is Ben's.
  await page.mouse.move(square.x + 2, square.y);
  await page.mouse.click(square.x, square.y);
  await expect.poll(revision).toBeGreaterThan(before);
});

test("an idle player's second tab in the background and a reload leave the orders with the friend", async ({
  crew,
}) => {
  test.slow();
  const { ana, ben, cy, people, tableId, bens, revision } = await gridBattleOnBensTurn(crew);
  const before = await revision();
  await server.pass(MINUTE + 25 * SECOND, people, [ana, cy]);
  await button(ana.page, 'Give orders').click();
  const stillAnas = async () => {
    await expect(end(ana.page, bens)).toBeEnabled();
    await expect(story(ana).getByText('Ben is back.')).toHaveCount(0);
    expect(await revision()).toBe(before);
  };

  // Everything that the second tab says takes 3.5 seconds.
  const second = await ben.page.context().newPage();
  let reports = 0;
  await second.routeWebSocket(/\/ws$/, (socket) => {
    const upstream = socket.connectToServer();
    socket.onMessage((message) => {
      setTimeout(() => {
        upstream.send(message);
        if (String(message).includes('"idle_ms"')) reports += 1;
      }, 3500);
    });
  });
  await openGame(second, tableId);
  await ben.page.bringToFront();
  await expect.poll(() => reports, { timeout: 15_000 }).toBe(1);
  await stillAnas();
  // Ben's tabs share one clock.
  await server.pass(25 * SECOND, people, [ana, cy]);
  await expect.poll(() => reports, { timeout: 15_000 }).toBeGreaterThan(1);
  await stillAnas();
  await expect(end(second, bens)).toHaveCount(0);

  // The page that loads again shows what it showed before.
  const shown = () =>
    Promise.all([bar(ben.page), ben.page.getByRole('banner')].map((part) => part.ariaSnapshot()));
  const beforeReload = await shown();
  await ben.page.reload();
  await expect(bar(ben.page).getByText(`Ana gives ${bens.name}'s orders.`)).toBeVisible();
  await expect.poll(shown).toEqual(beforeReload);
  await stillAnas();

  await ben.page.mouse.move(420, 8);
  await expect(end(ben.page, bens)).toBeEnabled();
  await expect(end(ana.page, bens)).toHaveCount(0);
  expect(await revision()).toBe(before);
});

for (const width of [1440, 390])
  test(`at ${width} px a player who does something and then loads the page again keeps their turn`, async ({
    crew,
  }) => {
    test.slow();
    const phone = { viewport: { width: 390, height: 844 }, hasTouch: true };
    const { ana, ben, cy, people, bens, revision } = await gridBattleOnBensTurn(
      crew,
      width === 390 ? phone : {},
    );
    const before = await revision();
    await server.pass(50 * SECOND, people, [ana, cy]);
    if (width === 390) await ben.page.touchscreen.tap(200, 5);
    else await ben.page.mouse.move(420, 8);
    await ben.page.reload();
    await expect(end(ben.page, bens)).toBeEnabled({ timeout: 30_000 });
    // It is well past the minute since the turn began, and less than a minute since the input.
    await server.pass(45 * SECOND, people, [ana, cy]);
    await expect(button(ana.page, 'Give orders')).toHaveCount(0);
    await expect(story(ana).getByText(/^Ben is (away|back)/)).toHaveCount(0);
    await expect(end(ben.page, bens)).toBeEnabled();
    expect(await revision()).toBe(before);
  });

for (const width of [1440, 390])
  test(`at ${width} px a player whose page loses its connection for 15 seconds keeps their turn, with a second page open`, async ({
    crew,
  }) => {
    test.slow();
    const phone = { viewport: { width: 390, height: 844 }, hasTouch: true };
    const { ana, ben, cy, people, tableId, bens, revision } = await gridBattleOnBensTurn(
      crew,
      width === 390 ? phone : {},
    );
    const before = await revision();
    let online = true;
    let cut = async () => {};
    await ben.page.routeWebSocket(/\/ws$/, (socket) => {
      if (!online) {
        void socket.close();
        return;
      }
      const upstream = socket.connectToServer();
      socket.onMessage((message) => {
        if (online) upstream.send(message);
      });
      cut = async () => {
        await upstream.close();
        await socket.close();
      };
    });
    await ben.page.reload();
    await expect(end(ben.page, bens)).toBeEnabled({ timeout: 30_000 });
    await server.pass(5 * SECOND, people, [ana, cy]);
    const second = await ben.page.context().newPage();
    await openGame(second, tableId);
    await ben.page.bringToFront();
    // Ben's pages share one clock.
    await server.pass(45 * SECOND, people, [ana, cy]);

    // The page tells the key at once, and the network loses it.
    online = false;
    await ben.page.keyboard.press('Shift');
    await cut();
    const isStillBens = async () => {
      await expect(button(ana.page, /^(Give orders|Take over)$/)).toHaveCount(0);
      await expect(bar(ana.page).getByText(`Waiting for Ben (${bens.name}).`)).toBeVisible();
      await expect(story(ana).getByText(/^Ben is (away|back)/)).toHaveCount(0);
    };
    // The minute passes, and the second page answers that nobody has used it.
    await server.pass(15 * SECOND, people, [ana, cy]);
    await isStillBens();
    online = true;
    await expect(end(ben.page, bens)).toBeEnabled({ timeout: 30_000 });
    await server.pass(20 * SECOND, people, [ana, cy]);
    await isStillBens();
    await expect(end(ben.page, bens)).toBeEnabled();
    expect(await revision()).toBe(before);
  });

/** Puts the test between a page and the server. Frames of the page for which `goes` is false wait for `send`. */
async function holdFrames(page: Page, goes: (frame: string) => boolean) {
  const held: (() => void)[] = [];
  let isOnline = true;
  let openings = 0;
  let cut = async () => {};
  await page.routeWebSocket(/\/ws$/, (socket) => {
    if (!isOnline) {
      void socket.close();
      return;
    }
    openings += 1;
    const upstream = socket.connectToServer();
    socket.onMessage((message) => {
      if (goes(String(message))) upstream.send(message);
      else held.push(() => upstream.send(message));
    });
    cut = async () => {
      held.length = 0;
      await upstream.close();
      await socket.close();
    };
  });
  return {
    held,
    send: () => {
      for (const send of held.splice(0)) send();
    },
    /** Drops the connection and the frames that wait, and lets no other through until `mend`. */
    cut: () => {
      isOnline = false;
      return cut();
    },
    mend: () => {
      isOnline = true;
    },
    /** How many connections the page has opened. */
    openings: () => openings,
  };
}

test('a player whose connection lost their last key keeps their turn when the page connects again before the check ends', async ({
  crew,
}) => {
  test.slow();
  const { ana, ben, cy, people, tableId, bens, revision } = await gridBattleOnBensTurn(crew);
  const before = await revision();
  let isSlow = false;
  const wire = await holdFrames(ben.page, (frame) => !isSlow || frame.includes('"auth"'));
  await ben.page.reload();
  await expect(end(ben.page, bens)).toBeEnabled({ timeout: 30_000 });
  const second = await ben.page.context().newPage();
  await openGame(second, tableId);
  await ben.page.bringToFront();
  await server.pass(50 * SECOND, people, [ana, cy]);

  isSlow = true;
  await ben.page.keyboard.press('Shift');
  expect(wire.held.length).toBeGreaterThan(0);
  // The server asks both pages. The answer of the page with the key waits behind the key, and both are lost.
  await server.pass(15 * SECOND, people, [ana, cy]);
  await wire.cut();
  const lost = wire.openings();
  await server.pass(10 * SECOND, people, [ana, cy]);
  expect(wire.openings()).toBe(lost);
  wire.mend();
  await server.pass(5 * SECOND, people, [ana, cy]);
  await expect.poll(wire.openings, { timeout: 15_000 }).toBeGreaterThan(lost);
  await expect(end(ben.page, bens)).toBeEnabled({ timeout: 30_000 });
  // The check's 30 seconds end while everything after the opening request waits.
  await server.pass(20 * SECOND, people, [ana, cy]);
  await expect(button(ana.page, /^(Give orders|Take over)$/)).toHaveCount(0);
  await expect(story(ana).getByText(/^Ben is (away|back)/)).toHaveCount(0);
  isSlow = false;
  wire.send();
  await expect(end(ben.page, bens)).toBeEnabled();
  expect(await revision()).toBe(before);
});

test('a slow page that loads again and repeats an old key gives its player no second check', async ({
  crew,
}) => {
  test.slow();
  const { ana, ben, cy, people, tableId, bens } = await gridBattleOnBensTurn(crew);
  let isSlow = false;
  const wire = await holdFrames(ben.page, () => !isSlow);
  await ben.page.reload();
  await expect(end(ben.page, bens)).toBeEnabled({ timeout: 30_000 });
  await ben.page.keyboard.press('Shift');
  // One page is quiet, and the browser freezes the other.
  await openGame(await ben.page.context().newPage(), tableId);
  const frozen = await ben.page.context().newPage();
  let isFrozen = false;
  await holdFrames(frozen, () => !isFrozen);
  await openGame(frozen, tableId);
  await ben.page.bringToFront();
  await server.pass(50 * SECOND, people, [ana, cy]);
  isFrozen = isSlow = true;
  await ben.page.reload();
  await expect.poll(() => wire.held.length).toBe(1);
  // The check begins, and then the server reads how long ago the key was when the page loaded.
  await server.pass(30 * SECOND, people, [ana, cy]);
  await expect(button(ana.page, 'Give orders')).toHaveCount(0);
  isSlow = false;
  wire.send();
  await expect(end(ben.page, bens)).toBeEnabled({ timeout: 30_000 });
  await server.pass(15 * SECOND, people, [ana, cy]);
  // A second check would end 15 seconds later or more.
  await expect(button(ana.page, 'Give orders')).toBeVisible({ timeout: 3000 });
});

test('a player with two pages open is away a minute after their last input on either, and not before', async ({
  crew,
}) => {
  test.slow();
  const { ana, ben, cy, people, tableId, bens, revision } = await gridBattleOnBensTurn(crew);
  const before = await revision();
  await server.pass(10 * SECOND, people, [ana, cy]);
  const second = await ben.page.context().newPage();
  await openGame(second, tableId);
  await ben.page.bringToFront();
  await server.pass(35 * SECOND, people, [ana, cy]);
  await ben.page.keyboard.press('Shift');
  await server.pass(10 * SECOND, people, [ana, cy]);
  await ben.page.keyboard.press('Shift');
  await server.pass(50 * SECOND, people, [ana, cy]);
  await expect(button(ana.page, 'Give orders')).toHaveCount(0);
  await expect(story(ana).getByText(/^Ben is (away|back)/)).toHaveCount(0);
  await server.pass(15 * SECOND, people, [ana, cy]);
  await button(ana.page, 'Give orders').click();
  await expect(end(ana.page, bens)).toBeEnabled();
  await ben.page.keyboard.press('Shift');
  await expect(end(ben.page, bens)).toBeEnabled();
  await expect(end(ana.page, bens)).toHaveCount(0);
  expect(await revision()).toBe(before);
});

for (const [wrong, by] of [
  ['ahead', 60 * MINUTE],
  ['behind', -60 * MINUTE],
] as const)
  test(`a player whose clock was an hour ${wrong} is away on time after it is corrected, however often the page loads`, async ({
    crew,
  }) => {
    test.slow();
    const { ana, ben, cy, people, bens, revision } = await gridBattleOnBensTurn(crew);
    const { page } = ben;
    const before = await revision();
    const time = () => page.evaluate(() => Date.now());
    const right = await time();
    await page.clock.setSystemTime(right + by);
    await page.keyboard.press('Shift');
    await page.clock.setSystemTime(right);
    for (let load = 0; load < 3; load += 1) {
      await expect(button(ana.page, 'Give orders')).toHaveCount(0);
      await server.pass(25 * SECOND, people, [ana, cy]);
      await page.reload();
      await expect(bar(page)).toBeVisible({ timeout: 30_000 });
    }
    expect(Math.abs((await time()) - right)).toBeLessThan(5 * MINUTE);
    await expect(button(ana.page, 'Give orders')).toBeVisible();
    await button(ana.page, 'Give orders').click();
    await expect(bar(page).getByText(`Ana gives ${bens.name}'s orders.`)).toBeVisible();
    // An input on the page that loaded after the absence began brings Ben back.
    await page.keyboard.press('Shift');
    await expect(end(page, bens)).toBeEnabled();
    expect(await revision()).toBe(before);
  });

test('a slow player whose orders a friend took has Take over', async ({ crew }) => {
  test.slow();
  const { ana, ben, cy, people, bens, revision } = await gridBattleOnBensTurn(crew);
  const { page } = ben;
  const before = await revision();
  await server.pass(5 * MINUTE + 25 * SECOND, people, people);
  await expect(end(page, bens)).toBeEnabled();
  await end(page, bens).focus();
  await button(cy.page, 'Give orders').click();
  await expect(end(cy.page, bens)).toBeEnabled();

  await page.mouse.move(420, 8);
  await expect(bar(page).getByText(`Waiting for Cy (${bens.name}).`)).toBeVisible();
  await expect(end(page, bens)).toHaveCount(0);
  await expect(button(page, 'Take over')).toBeFocused();
  await screenshot(page, 'slow-player-take-over-1440');
  await page.keyboard.press('Enter');
  await expect(end(page, bens)).toBeEnabled();
  await expect(end(cy.page, bens)).toHaveCount(0);
  for (const other of [ana, cy]) {
    await expect(bar(other.page).getByText(`Waiting for Ben (${bens.name}).`)).toBeVisible();
    await expect(button(other.page, /^(Give orders|Take over)$/)).toHaveCount(0);
  }
  expect(await revision()).toBe(before);
});

for (const sheet of ['folded', 'unfolded'] as const)
  test(`on a phone, the tap that brings an idle player back gives no order, with the sheet ${sheet}`, async ({
    crew,
  }) => {
    test.slow();
    const phone = { viewport: { width: 390, height: 844 }, hasTouch: true };
    const { ana, ben, cy, people, bens, revision } = await gridBattleOnBensTurn(crew, phone);
    const { page } = ben;
    const panel = page.getByRole('region', { name: 'Battle', exact: true });
    if (sheet === 'unfolded') await panel.getByRole('button', { name: 'Expand' }).tap();
    const square = await pointWithTip(page, 'Move here');
    // The mouse that found the square leaves the board.
    await page.mouse.move(200, 5);
    const before = await revision();
    const tap = ({ x, y }: { x: number; y: number }) => page.touchscreen.tap(x, y);
    const middle = async (target: Locator) => {
      const box = await target.boundingBox();
      if (box === null) throw new Error('The button has no place on the page.');
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const places = [
      { name: 'a square to move to', at: square },
      { name: 'the button that ends the turn', at: await middle(end(page, bens)) },
    ];
    if (sheet === 'unfolded')
      places.push({
        name: 'an attack',
        at: await middle(panel.getByRole('button', { name: /^Attack Goblin/ }).first()),
      });

    for (const { name, at } of places)
      await test.step(`a tap on ${name}`, async () => {
        await server.pass(MINUTE + 25 * SECOND, people, [ana, cy]);
        await button(ana.page, 'Give orders').click();
        await expect(end(ana.page, bens)).toBeEnabled();
        await expect(end(page, bens)).toHaveCount(0);
        // The folded sheet has the line, and otherwise the action bar.
        await expect(panel.or(bar(page)).getByText(`Ana gives ${bens.name}'s orders.`)).toBeInViewport({
          ratio: 1,
        });
        await screenshot(page, `idle-player-390-${sheet}`);
        await tap(at);
        await end(page, bens).waitFor();
        await tap(at);
        await tap(at);
        await expect(end(page, bens)).toBeEnabled();
        await expect(end(ana.page, bens)).toHaveCount(0);
        await expect(page.getByRole('alertdialog')).toHaveCount(0);
        await expect(page.getByTestId('pointer-tip').getByText('Tap again to move here')).toHaveCount(0);
        await expect(
          panel.getByRole('button', { name: sheet === 'folded' ? 'Expand' : 'Collapse' }),
        ).toBeVisible();
        expect(await revision()).toBe(before);
      });

    // The turn is Ben's, so the button asks, and the square takes its two taps.
    await tap(await middle(end(page, bens)));
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).tap();
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    await tap(square);
    await expect(page.getByText('Tap again to move here')).toBeVisible();
    expect(await revision()).toBe(before);
    await tap(square);
    await expect.poll(revision).toBeGreaterThan(before);
  });
