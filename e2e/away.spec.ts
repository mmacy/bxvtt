/**
 * The limits that the server's clock decides in a game with no referee: a person who does nothing for 2 minutes while a
 * battle waits for them, a person whose browser is gone for 30 seconds, and a round that has waited 5 minutes for
 * someone who is here. The spec starts a server of its own, on `E2E_CLOCK_PORT`, and moves its clock.
 */
import type { MemberView } from '@bxvtt/shared/bxapi';
import { declarationRow } from './support/combat';
import { expect, test, type Actor, type Crew } from './support/fixtures';
import { gameInThePriory, openGame } from './support/game';
import { HAS_BUILD, NO_BUILD, startClockServer, type ClockServer } from './support/own-server';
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
