/**
 * The referee's tools for the people of a party who aren't player characters. The referee rules on a hired retainer,
 * adds a companion, hands them over, and removes them, has someone join when an encounter ends, sets the table's rules
 * for them, and reads about them in the adventure module. A player's browser stays open beside the referee's, and never
 * receives a loyalty score, a loyalty roll, or the true class of a disguised companion.
 */
import type { Page } from '@playwright/test';
import type { Actor, Crew } from './support/fixtures';
import { expect, test } from './support/fixtures';
import { tollWithoutMap } from './support/game';
import { choose, openRefereeSection } from './support/referee';
import { enterDungeon, openTable, send, setupTable, waitForGame } from './support/table';

/** What only a referee may receive about a retainer or a companion. */
const SECRETS = [
  '"loyalty":',
  '"loyalty_checked"',
  '"held_commands"',
  '"joined_characters"',
  '"departed_candidates"',
  'ambrose-tew',
  // His trade, as the author's notes on him have it.
  'hedge-wizard',
];

/** The secrets that a player's browser received. */
function leaked(player: Actor): string[] {
  const received = player.received.join('\n');
  return SECRETS.filter((secret) => received.includes(secret));
}

/** Sam plays Brenna and Wren in Wethercote, where Wilf Garth and Hester Lorne are for hire. */
async function wethercote(crew: Crew, playersControl = false) {
  const ruth = await crew.person('Ruth');
  const sam = await crew.person('Sam', { record: true });
  const { table, path } = await setupTable({
    referee: ruth,
    players: [sam],
    party: [
      { owner: sam, name: 'Brenna', classId: 'fighter' },
      { owner: sam, name: 'Wren', classId: 'thief' },
    ],
    adventure: tollWithoutMap(),
    seed: 3,
    ...(playersControl ? { settings: { ruleset: { companion_control: 'player' as const } } } : {}),
  });
  return { ruth, sam, id: table.id, path };
}

/** Brenna hires Hester Lorne, who accepts on this seed. */
async function hireHester(player: Actor, id: string): Promise<void> {
  const found = await send(player.client, id, { command_type: 'seek_retainers' });
  const hired = await send(player.client, id, {
    command_type: 'offer_retainer',
    character_id: 'character-0001',
    applicant_id: found.view.town_applicants.find((person) => person.name === 'Hester Lorne')?.id,
    wage_cp_per_day: 200,
    treasure_share_pct: 100,
  });
  expect(hired.view.party.map((member) => member.name)).toContain('Hester Lorne');
}

/** Opens a person's item, or another one of the group, and returns the group. */
async function openItem(page: Page, name: RegExp) {
  const panel = await openRefereeSection(page, 'actions');
  const group = panel.getByRole('region', { name: 'Retainers and companions' });
  const item = group.getByRole('button', { name });
  if ((await item.getAttribute('aria-expanded')) !== 'true') await item.click();
  await expect(item).toHaveAttribute('aria-expanded', 'true');
  return group;
}

test('a referee rules on a retainer, and the player learns neither the loyalty nor the roll', async ({
  crew,
}) => {
  const { ruth, sam, id, path } = await wethercote(crew);
  await hireHester(sam, id);
  await openTable(ruth.page, path);
  await openTable(sam.page, path);
  const group = await openItem(ruth.page, /^Hester Lorne/);

  await test.step('the terms change', async () => {
    await group.getByRole('button', { name: 'Set terms' }).click();
    await choose(ruth.page, group.getByRole('combobox', { name: 'Employer' }), /^Wren/);
    await group.getByRole('spinbutton', { name: 'Loyalty' }).fill('12');
    await group.getByRole('button', { name: 'Set terms' }).click();
    await expect(group.getByRole('button', { name: /^Hester Lorne.*Loyalty 12/ })).toBeVisible();
    await expect(group.getByText('Wren', { exact: true })).toBeVisible();
    // The form gives focus back to the button that opened it.
    await expect(group.getByRole('button', { name: 'Set terms' })).toBeFocused();
  });

  await test.step('they pass a check with help', async () => {
    const modifier = group.getByRole('spinbutton', { name: 'Modifier' });
    await modifier.fill('5');
    await group.getByRole('button', { name: 'Check loyalty' }).click();
    await expect(group.getByText(/passe[sd]/i)).toBeVisible();
  });

  await test.step('the orders go to the referee and back', async () => {
    await group.getByRole('button', { name: 'Take control' }).click();
    await expect(group.getByRole('button', { name: 'Give control' })).toBeVisible();
    await group.getByRole('button', { name: 'Give control' }).click();
    await expect(group.getByRole('button', { name: 'Take control' })).toBeVisible();
  });

  await test.step('reputation and ill will', async () => {
    await openItem(ruth.page, /^Reputation and ill will/);
    await group
      .getByRole('radiogroup', { name: "Brenna's reputation" })
      .getByRole('radio', { name: '−1' })
      .click();
    await group.getByRole('switch', { name: 'Ill will' }).click();
    await waitForGame(ruth.client, id, (game) => game.view.town_hiring_ill_will);
    const now = await openRefereeSection(ruth.page, 'now');
    await expect(now.getByText("Brenna's reputation is −1.")).toBeVisible();
    await expect(now.getByText('People in Wethercote bear the party ill will.')).toBeVisible();
  });

  await test.step('they become a player character', async () => {
    await openItem(ruth.page, /^Hester Lorne/);
    await group.getByRole('button', { name: 'Make player character' }).click();
    const dialog = ruth.page.getByRole('alertdialog');
    await expect(dialog).toContainText('They stop working for Wren');
    await dialog.getByRole('button', { name: 'Make player character' }).click();
    await expect(group.getByRole('button', { name: /^Hester Lorne/ })).toHaveCount(0);
  });

  expect(leaked(sam)).toEqual([]);
});

test('a referee adds a disguised companion, and asks before the disguise ends', async ({ crew }) => {
  const { ruth, sam, id, path } = await wethercote(crew);
  await openTable(ruth.page, path);
  await openTable(sam.page, path);

  // The keyboard alone adds him, from the Now tab.
  const now = await openRefereeSection(ruth.page, 'now');
  await now.getByRole('button', { name: 'Add companion: Ambrose Tew' }).press('Enter');
  await expect(
    now.getByRole('region', { name: 'Companions' }).getByText('In the party', { exact: true }),
  ).toBeVisible();
  const seen = await waitForGame(sam.client, id, (game) => game.view.companions.length === 1);
  expect(seen.view.companions[0]?.class_id).toBe('normal_human');

  const group = await openItem(ruth.page, /^Ambrose Tew/);
  await expect(group.getByText('Level 1 Magic-User')).toBeVisible();
  const orders = group.getByRole('combobox', { name: 'Takes orders from' });

  await test.step('cancelling keeps the disguise', async () => {
    // With the keyboard, the Enter that chooses Brenna must not press a button of the dialog it opens.
    await orders.press('Enter');
    await expect(ruth.page.getByRole('option', { name: 'The referee' })).toBeFocused();
    await ruth.page.keyboard.press('ArrowDown');
    await expect(ruth.page.getByRole('option', { name: /^Brenna/ })).toBeFocused();
    await ruth.page.keyboard.press('Enter');
    const dialog = ruth.page.getByRole('alertdialog', { name: "Show Ambrose Tew's true class?" });
    await expect(dialog).toContainText('magic-user');
    await ruth.page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(orders).toHaveText(/The referee/);
    await expect(orders).toBeFocused();
    expect(leaked(sam)).toEqual([]);
  });

  await test.step('confirming hands him to Wren, and he comes back', async () => {
    await choose(ruth.page, orders, /^Wren/);
    await ruth.page.getByRole('alertdialog').getByRole('button', { name: 'Show class' }).click();
    await expect(orders).toHaveText(/Wren/);
    await choose(ruth.page, orders, /^The referee/);
    await expect(orders).toHaveText(/The referee/);
  });

  await test.step('he works for Brenna', async () => {
    await group.getByRole('button', { name: 'Make a retainer' }).click();
    await choose(ruth.page, group.getByRole('combobox', { name: 'Employer' }), /^Brenna/);
    await group.getByRole('button', { name: 'Make a retainer' }).click();
    // While the referee runs him the players' list shows the disguise again, so bxvtt asks again.
    await ruth.page.getByRole('alertdialog').getByRole('button', { name: 'Show class' }).click();
    await expect(group.getByRole('button', { name: /^Ambrose Tew.*Loyalty \d+/ })).toBeVisible();
  });
});

test('a referee is asked before a companion whom players will control joins', async ({ crew }) => {
  const { ruth, sam, id, path } = await wethercote(crew, true);
  await openTable(ruth.page, path);
  await openTable(sam.page, path);
  const now = await openRefereeSection(ruth.page, 'now');
  const list = now.getByRole('region', { name: 'Companions' });
  // The players will see the true class, so the row says nothing of a disguise.
  await expect(list.getByText('Level 1 Magic-User', { exact: true })).toBeVisible();
  const add = list.getByRole('button', { name: 'Add companion: Ambrose Tew' });
  await add.click();
  const dialog = ruth.page.getByRole('alertdialog', { name: "Show Ambrose Tew's true class?" });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(add).toBeFocused();
  expect(sam.received.join('\n')).not.toContain('Ambrose');
  await add.click();
  await dialog.getByRole('button', { name: 'Show class' }).click();
  await expect(list.getByText('In the party', { exact: true })).toBeVisible();
  const joined = await waitForGame(sam.client, id, (game) => game.view.party.length === 3);
  expect(joined.view.party.find((member) => member.name === 'Ambrose Tew')?.class_id).toBe('magic_user');
});

test('a trigger fired by hand goes on past someone who already joined', async ({ crew }) => {
  const ruth = await crew.person('Ruth');
  const sam = await crew.person('Sam');
  const { table, path } = await setupTable({
    referee: ruth,
    players: [sam],
    party: [{ owner: sam, name: 'Brenna', classId: 'fighter' }],
  });
  await send(ruth.client, table.id, { command_type: 'join_party', character_ref: 'osric-penn' });
  await openTable(ruth.page, path);
  const story = await openRefereeSection(ruth.page, 'story');
  await story.getByRole('button', { name: /^Gashnak falls/ }).click();
  await story.getByRole('button', { name: 'Fire trigger' }).click();
  await expect(story.getByText('Osric Penn has already joined the party once.')).toBeVisible();
  await expect(story.getByRole('button', { name: /^Gashnak falls.*Fired/ })).toBeVisible();
  // The refusal stays once the button has gone.
  await expect(story.getByRole('button', { name: 'Fire trigger' })).toHaveCount(0);
  await expect(story.getByText('Osric Penn has already joined the party once.')).toBeVisible();
});

test('a companion added or removed in an encounter waits until it ends', async ({ crew }) => {
  const { ruth, sam, id, path } = await wethercote(crew);
  await enterDungeon(sam.client, id, 'bridge');
  await send(ruth.client, id, {
    command_type: 'spawn_monsters',
    template_id: 'goblin',
    count_fixed: 1,
    distance_feet: 60,
    stance: 'indifferent',
    aware: true,
    party_aware: true,
  });
  await openTable(ruth.page, path);
  await openTable(sam.page, path);

  const group = await openItem(ruth.page, /^Add a companion/);
  await group.getByRole('button', { name: 'Join after encounter: Ambrose Tew' }).click();
  // The group says it once, in his line, and not again as the result of the button.
  await expect(group.getByText('Ambrose Tew will join the party when the encounter ends.')).toHaveCount(1);
  const now = await openRefereeSection(ruth.page, 'now');
  await expect(
    now.getByRole('region', { name: 'When the encounter ends' }).getByText('Ambrose Tew joins the party.'),
  ).toBeVisible();
  // The player doesn't learn that someone is coming.
  expect(sam.received.join('\n')).not.toContain('Ambrose');

  await send(ruth.client, id, { command_type: 'end_encounter', outcome: 'departed' });
  await openItem(ruth.page, /^Ambrose Tew/);
  await group.getByRole('button', { name: 'Remove companion' }).click();
  const dialog = ruth.page.getByRole('alertdialog', { name: 'Remove Ambrose Tew from the party?' });
  await dialog.getByRole('button', { name: 'Remove companion' }).click();
  await expect(group.getByRole('button', { name: /^Ambrose Tew/ })).toHaveCount(0);
  await waitForGame(sam.client, id, (game) => game.view.companions.length === 0);
  expect(leaked(sam)).toEqual([]);
});

test('a referee sets the rules for retainers and reads the Companions page', async ({ crew }) => {
  const ruth = await crew.person('Ruth');
  const sam = await crew.person('Sam');
  const { path } = await setupTable({ referee: ruth, players: [sam], start: false });
  await openTable(ruth.page, path);
  await openTable(sam.page, path);
  const page = ruth.page;

  await page.getByRole('button', { name: 'Change settings' }).click();
  const settings = page.getByRole('dialog', { name: 'Table settings' });
  await settings.getByRole('tab', { name: 'Rules of play' }).click();
  await choose(page, settings.getByRole('combobox', { name: 'Who controls companions' }), /^A player/);
  await settings.getByRole('spinbutton', { name: 'Retainer experience' }).fill('25');
  await page.keyboard.press('Enter');
  await settings.getByRole('switch', { name: 'Loyalty in danger' }).click();
  await settings.getByRole('switch', { name: 'Loyalty after an adventure' }).click();
  await expect(sam.page.getByText(/Retainer experience: 25%/)).toBeVisible();
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Read The Drowned Bell' }).click();
  const module = page.getByRole('complementary', { name: 'Adventure module' });
  await module.getByRole('button', { name: 'Contents' }).click();
  await page
    .getByRole('navigation', { name: 'Contents' })
    .getByRole('link', { name: /^Companions/ })
    .click();
  await expect(module.locator('[data-page-title]')).toHaveText('Companions');
  await expect(module.getByRole('heading', { name: 'Osric Penn' })).toBeVisible();
});
