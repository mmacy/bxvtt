/**
 * Getting into a friend's game with no referee, and back to your own games from another browser: the invite link, the return
 * link, signing out other browsers, and coming back through a friend.
 */
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { describeViolations, seriousViolations } from './support/a11y';
import { expect, sdkClient, test, type Actor, type Crew } from './support/fixtures';
import { readState } from './support/server';

const BELL = 'The Drowned Bell';
/** The title of the page where a game gathers its party, before the start. */
const PARTY_PAGE = 'The party';

/** A game that the person starts, by the people who are in it. */
async function gameOf(host: Actor, ...friends: Actor[]) {
  const table = await host.client.createTable({
    kind: 'no_referee',
    adventure_id: 'sample:the-drowned-bell',
  });
  for (const friend of friends) await friend.client.joinTable(table.invite_code);
  return { id: table.id, path: `/tables/${table.id}`, invite: `/join/${table.invite_code}` };
}

/** Opens the return link's dialog on the page and reads the link. */
async function readLink(page: Page, name: string): Promise<string> {
  await page.getByRole('button', { name: `${name}, your profile` }).click();
  await page.getByRole('button', { name: 'Return link' }).click();
  const dialog = page.getByRole('dialog', { name: 'Return link' });
  await dialog.getByRole('button', { name: 'Copy link' }).click();
  const field = dialog.getByRole('textbox');
  await expect(field).toHaveValue(/\/return#bxr_/);
  return field.inputValue();
}

/** Opens a return link in a new browser and continues. */
async function openLink(crew: Crew, name: string, link: string): Promise<Actor> {
  const visitor = await crew.person(`${name} in a new browser`, { signedIn: false });
  await visitor.page.goto(link);
  await visitor.page.getByRole('button', { name: `Play as ${name}` }).click();
  await expect(visitor.page.getByRole('button', { name: `${name}, your profile` })).toBeVisible();
  return visitor;
}

async function expectAccessible(page: Page, label: string): Promise<void> {
  expect(describeViolations(await seriousViolations(page, test.info(), label))).toEqual([]);
}

test('a friend joins a game by its link, with a name or without one', async ({ crew }) => {
  const ana = await crew.person('Ana');
  const game = await gameOf(ana);
  const { page } = await crew.person('Ben', { signedIn: false });
  await page.goto(game.invite);
  await expect(page.getByRole('heading', { level: 1, name: BELL })).toBeVisible();
  await expect(page.getByText('With Ana')).toBeVisible();
  await expect(page.getByText('Not started')).toBeVisible();
  await expectAccessible(page, 'invite');
  await page.getByRole('textbox', { name: 'Your name' }).fill('Ben');
  await page.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${game.path}$`));
  expect((await ana.client.getTable(game.id)).members.map((member) => member.name).sort()).toEqual([
    'Ana',
    'Ben',
  ]);
  // A person with a name joins with one press.
  const cy = await crew.person('Cy');
  await cy.page.goto(game.invite);
  await expect(cy.page.getByText('With Ana and Ben')).toBeVisible();
  await cy.page.getByRole('button', { name: 'Join as Cy' }).click();
  await expect(cy.page).toHaveURL(new RegExp(`${game.path}$`));
});

test('a return link brings a person their games, until they turn it off', async ({ crew }) => {
  const ana = await crew.person('Ana');
  await gameOf(ana);
  await ana.page.goto('/');
  const link = await readLink(ana.page, 'Ana');
  await expectAccessible(ana.page, 'return-link');
  const { page } = await openLink(crew, 'Ana', link);
  await expect(page.getByRole('article', { name: BELL })).toBeVisible();

  const dialog = ana.page.getByRole('dialog', { name: 'Return link' });
  await dialog.getByRole('button', { name: 'Replace link' }).click();
  await ana.page
    .getByRole('alertdialog', { name: 'Replace your return link?' })
    .getByRole('button', { name: 'Replace link' })
    .click();
  await expect(dialog.getByRole('textbox')).not.toHaveValue(link);
  await expect(dialog.getByRole('textbox')).toHaveValue(/\/return#bxr_/);
  crew.allowIssues(/404/);
  const late = await crew.person('Late', { signedIn: false });
  await late.page.goto(link);
  await expect(late.page.getByText("That return link doesn't work")).toBeVisible();
  await expect(late.page.getByRole('textbox', { name: 'Return link' })).toBeVisible();
  await expectAccessible(late.page, 'return-page');
  // The browser that is signed in already stays signed in.
  await page.reload();
  await expect(page.getByRole('article', { name: BELL })).toBeVisible();
});

test('signing out other browsers ends the other one, which says so', async ({ crew }) => {
  const ana = await crew.person('Ana');
  await gameOf(ana);
  await ana.page.goto('/');
  const other = await openLink(crew, 'Ana', await readLink(ana.page, 'Ana'));
  crew.allowIssues(/401/);
  await ana.page.getByRole('button', { name: 'Sign out other browsers' }).click();
  await ana.page
    .getByRole('alertdialog', { name: 'Sign out other browsers?' })
    .getByRole('button', { name: 'Sign out other browsers' })
    .click();
  await expect(ana.page.getByText('1 other browser signed out').first()).toBeVisible();
  // The next request says so, without a reload.
  await other.page.getByRole('link', { name: `Continue ${BELL}` }).click();
  await expect(other.page.getByText('This browser is signed out')).toBeVisible();
  await expect(other.page.getByText(/^Another browser signed this one out\./)).toBeVisible();
  await ana.page.reload();
  await expect(ana.page.getByRole('article', { name: BELL })).toBeVisible();
});

test('a person comes back through a friend, and the first browser takes the place back', async ({ crew }) => {
  const ana = await crew.person('Ana');
  const ben = await crew.person('Ben');
  const game = await gameOf(ana, ben);
  await ana.page.goto(game.path);
  await expect(ana.page.getByRole('heading', { level: 1, name: PARTY_PAGE })).toBeVisible();
  const { page } = await crew.person('Ben in a new browser', { signedIn: false });
  await page.goto(game.invite);
  await page.getByRole('button', { name: "I'm already in" }).click();
  await page.getByRole('button', { name: 'Come back as Ben' }).click();
  await expect(page.getByRole('heading', { name: 'Waiting to come back as Ben' })).toBeVisible();
  await expect(page.getByText('A friend in the game has to let you in.')).toBeVisible();
  const card = ana.page.getByRole('region', { name: 'People asking to come back' });
  await expect(card).toContainText('Someone wants to come back as Ben.');
  await expect(card).toContainText("They take over Ben's place in this game.");
  await expectAccessible(ana.page, 'come-back-card');
  await card.getByRole('button', { name: 'Let Ben in' }).click();
  await expect(page).toHaveURL(new RegExp(`${game.path}$`), { timeout: 15_000 });
  await expect(page.getByText(/^Your other games and characters are in your other browser\./)).toBeVisible();

  // The first browser hears of it on home and at the game.
  const moved = `Someone in another browser has your place in ${BELL}.`;
  await ben.page.goto('/');
  await expect(ben.page.getByText(moved)).toBeVisible();
  await expect(ben.page.getByRole('button', { name: 'That was me' })).toBeVisible();
  await ben.page.goto(game.path);
  await expect(ben.page.getByRole('heading', { name: moved })).toBeVisible();
  await ben.page.getByRole('button', { name: 'Take it back' }).click();
  await expect(ben.page.getByRole('heading', { level: 1, name: PARTY_PAGE })).toBeVisible();
  await expect(page.getByText('Ben took this place back in another browser.')).toBeVisible();
  await page.getByRole('main').getByRole('link', { name: 'Home' }).click();
  await expect(page).toHaveURL(/\/$/);
});

test('a friend declines, and the person can ask again', async ({ crew }) => {
  const ana = await crew.person('Ana');
  const ben = await crew.person('Ben');
  const game = await gameOf(ana, ben);
  // On the play screen. The other tests answer the card on the party's page, before the start.
  await ana.client.rollParty(game.id);
  await ana.client.startGame(game.id, { adventure_id: 'sample:the-drowned-bell' });
  const { page } = await crew.person('Ben in a new browser', { signedIn: false });
  await page.goto(game.invite);
  await page.getByRole('button', { name: "I'm already in" }).click();
  await page.getByRole('button', { name: 'Come back as Ben' }).click();
  await expect(page.getByText(/^Nobody is playing now/)).toBeVisible();
  // The request waits for a friend who opens the game later.
  await ana.page.goto(game.path);
  await expect(ana.page.getByRole('heading', { name: 'Hollin Ferry' }).first()).toBeVisible();
  await expect(ana.page.getByRole('region', { name: 'People asking to come back' })).toBeInViewport();
  await ana.page.getByRole('button', { name: 'Decline' }).click();
  await expect(page.getByText("Your friends didn't let you in as Ben")).toBeVisible();
  await expect(page.getByRole('button', { name: 'Come back as Ben' })).toBeVisible();
  await expect(ana.page.getByRole('region', { name: 'People asking to come back' })).toHaveCount(0);
  expect((await ben.client.listTables()).items.map((table) => table.id)).toEqual([game.id]);
});

test('a browser that has the game open hears that its place moved, and takes it back there', async ({
  crew,
}) => {
  const ana = await crew.person('Ana');
  const ben = await crew.person('Ben');
  const game = await gameOf(ana, ben);
  // Nobody can ask for the place of a person who is connected, so the first browser loses its connection, as a laptop that
  // sleeps does, and still shows the game.
  let asleep = false;
  let sleep = () => undefined as void;
  await ben.page.routeWebSocket(/\/ws$/, (socket) => {
    if (asleep) {
      void socket.close({ code: 1012 });
      return;
    }
    const server = socket.connectToServer();
    sleep = () => {
      asleep = true;
      void server.close();
      void socket.close({ code: 1012 });
    };
  });
  await ana.page.goto(game.path);
  await ben.page.goto(game.path);
  await expect(ben.page.getByRole('heading', { level: 1, name: PARTY_PAGE })).toBeVisible();
  await expect(ana.page.getByRole('heading', { level: 1, name: PARTY_PAGE })).toBeVisible();
  sleep();
  const { page } = await crew.person('Ben in a new browser', { signedIn: false });
  await expect
    .poll(async () => (await ana.client.lookupRejoin(game.invite.slice('/join/'.length))).members.length)
    .toBe(1);
  await page.goto(game.invite);
  await page.getByRole('button', { name: "I'm already in" }).click();
  await page.getByRole('button', { name: 'Come back as Ben' }).click();
  await ana.page.getByRole('button', { name: 'Let Ben in' }).click();
  await expect(page).toHaveURL(new RegExp(`${game.path}$`), { timeout: 15_000 });
  await expect(ben.page.getByRole('heading', { level: 1, name: PARTY_PAGE })).toBeVisible();
  asleep = false;
  const moved = ben.page.getByRole('heading', {
    name: `Someone in another browser has your place in ${BELL}.`,
  });
  await expect(moved).toBeVisible({ timeout: 40_000 });
  await ben.page.getByRole('button', { name: 'Take it back' }).click();
  await expect(ben.page.getByRole('heading', { level: 1, name: PARTY_PAGE })).toBeVisible();
  await expect(page.getByText('Ben took this place back in another browser.')).toBeVisible();
  // The browser that lost the place has no way to it but asking.
  await page.goto(game.path);
  await expect(page.getByRole('heading', { name: "You aren't in this game" })).toBeVisible();
});

test('a person who says that the move was right loses the place in the first browser', async ({ crew }) => {
  const ana = await crew.person('Ana');
  const ben = await crew.person('Ben');
  const game = await gameOf(ana, ben);
  await ana.page.goto(game.path);
  await ben.page.goto(game.path);
  await expect(ben.page.getByRole('heading', { level: 1, name: PARTY_PAGE })).toBeVisible();
  await ben.page.goto('/');
  const visitor = sdkClient();
  const code = game.invite.slice('/join/'.length);
  await expect
    .poll(async () => (await visitor.lookupRejoin(code)).members.map((member) => member.name))
    .toEqual(['Ben']);
  await visitor.requestRejoin(code, ben.id);
  await ana.page.getByRole('button', { name: 'Let Ben in' }).click();
  await ben.page.reload();
  await ben.page.getByRole('button', { name: 'That was me' }).click();
  await expect(ben.page.getByRole('button', { name: 'That was me' })).toHaveCount(0);
  await expect(ben.page.getByText(BELL, { exact: true })).toHaveCount(1);
  await ben.page.goto(game.path);
  await expect(ben.page.getByRole('heading', { name: "You aren't in this game" })).toBeVisible();
});

test('no request address, console line, address, or store has the secret of a return link', async ({
  crew,
}) => {
  const ana = await crew.person('Ana');
  const { secret } = await ana.client.createReturnLink();
  const { page } = await crew.person('Visitor', { signedIn: false });
  const seen: string[] = [];
  const bodies: string[] = [];
  page.on('request', (request) => {
    seen.push(request.url(), JSON.stringify(request.headers()));
    if (request.postData()?.includes(secret)) bodies.push(new URL(request.url()).pathname);
  });
  page.on('console', (message) => seen.push(message.text()));
  page.on('framenavigated', (frame) => {
    // The address that the browser opened has the secret. Every one after it doesn't.
    if (!frame.url().includes('#')) seen.push(frame.url());
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.getByText('Paste an invite or return link.')).toBeVisible();
  await page.getByRole('textbox', { name: 'Link' }).fill('https://example.com/');
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.getByText("That isn't an invite or return link.")).toBeVisible();
  await page.getByRole('textbox', { name: 'Link' }).fill(`https://old.example/return#${secret}`);
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Play as Ana in this browser?' })).toBeVisible();
  await expect(page).toHaveURL(/\/return$/);
  // A reload forgets the link, and the page asks for it.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Paste your return link' })).toBeVisible();

  await page.goto(`/return#${secret}`);
  await expect(page.getByRole('heading', { name: 'Play as Ana in this browser?' })).toBeVisible();
  await expect(page).toHaveURL(/\/return$/);
  const kept = () =>
    page.evaluate(() =>
      JSON.stringify([location.href, history.state, { ...localStorage }, { ...sessionStorage }]),
    );
  expect(await kept()).not.toContain(secret);
  await page.getByRole('button', { name: 'Play as Ana' }).click();
  await expect(page.getByRole('button', { name: 'Ana, your profile' })).toBeVisible();
  expect(await kept()).not.toContain(secret);
  expect(seen.filter((text) => text.includes(secret))).toEqual([]);
  expect(new Set(bodies)).toEqual(new Set(['/api/return-links/lookup', '/api/return-links/sign-in']));

  // The app makes no link with the secret in the path or the query. One that someone retyped that way works, and the page
  // still takes the secret out of the address.
  const late = await crew.person('Late', { signedIn: false });
  for (const address of [`/return/${secret}`, `/return?link=${secret}`]) {
    await late.page.goto(address);
    await expect(late.page.getByRole('heading', { name: 'Play as Ana in this browser?' })).toBeVisible();
    await expect(late.page).toHaveURL(/\/return$/);
  }
  for (const visited of [page, late.page]) {
    const session = await visited.context().newCDPSession(visited);
    const { entries } = await session.send('Page.getNavigationHistory');
    expect(entries.map((entry) => entry.url).filter((url) => url.includes(secret))).toEqual([]);
  }
  expect(readFileSync(readState().logFile, 'utf8')).not.toContain(secret);
});
