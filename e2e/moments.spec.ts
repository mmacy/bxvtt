/**
 * The top of the stage: a journal entry an adventure's trigger adds, and a level gained, show to everyone at the
 * table as they happen. Ruth is the referee and Sam is a player.
 */
import { SCREENS_DIR } from './support/env';
import { expect, test } from './support/fixtures';
import { SQUARE_PX, dungeonMap, explorationParty, squarePoint } from './support/map';
import {
  GRID_BY_SIDES,
  WITHOUT_A_MAP,
  enterDungeon,
  openStory,
  openTable,
  send,
  setupTable,
} from './support/table';

test('a player sees the journal entry a trigger adds and a level gained, and the journal marks the entry new', async ({
  crew,
}) => {
  const ruth = await crew.person('Ruth');
  // A new entry gets a card over the stage only while the story is out of view, so Sam's column starts folded.
  const sam = await crew.person('Sam', { pageCollapsed: true });
  const setup = await setupTable({
    name: 'Moments',
    referee: ruth,
    players: [sam],
    party: explorationParty(sam, ruth),
    seed: 4,
  });
  for (const person of [sam, ruth]) {
    await openTable(person.page, setup.path);
    // The play screen shows only what arrives after it opens, so the party enters the dungeon once it is open.
    await expect(person.page.getByText('In town').first()).toBeVisible();
  }

  await test.step("the landing trigger's journal entry shows at the top of the stage", async () => {
    await enterDungeon(sam.client, setup.table.id, 'priory');
    await expect(dungeonMap(sam.page)).toBeVisible();
    const note = sam.page.getByRole('region', { name: 'Journal entry' });
    await expect(note.getByText(/The ferry grounds at the landing stage/)).toBeVisible();
    // Ruth reads the entry in the story, so no card repeats it over the map.
    const story = await openStory(ruth.page);
    await expect(story.getByText(/The ferry grounds at the landing stage/)).toBeVisible();
    await expect(ruth.page.getByRole('region', { name: 'Journal entry' })).toHaveCount(0);
    await expect(sam.page.getByRole('tab', { name: /^Journal.*1 new/ })).toBeVisible();
  });

  await test.step('a level gained shows on the level card for everyone, and as a new level for its player', async () => {
    await send(ruth.client, setup.table.id, {
      command_type: 'award_xp',
      character_id: 'character-0001',
      amount: 2000,
    });
    for (const person of [sam, ruth]) {
      const card = person.page.getByRole('region', { name: 'Level gained' });
      await expect(card.getByText('Flarg reaches level 2')).toBeVisible();
      await expect(card.getByText(/^Gains \d+ hit points? and the title /)).toBeVisible();
    }
    await sam.page.screenshot({ path: `${SCREENS_DIR}/moments-level-and-journal.png` });
    const party = sam.page.getByRole('list', { name: 'Marching order' });
    await expect(party.getByText('New level', { exact: true })).toHaveCount(1);
    await expect(
      ruth.page.getByRole('list', { name: 'Marching order' }).getByText('New level', { exact: true }),
    ).toHaveCount(0);

    await sam.page
      .getByRole('region', { name: 'Level gained' })
      .getByRole('button', { name: 'Close' })
      .click();
    await expect(sam.page.getByRole('region', { name: 'Level gained' })).toHaveCount(0);
    await party.getByRole('button', { name: 'Flarg' }).click();
    await expect(
      sam.page.getByRole('dialog', { name: 'Flarg' }).getByText('New level', { exact: true }),
    ).toBeVisible();
    await expect(party.getByText('New level', { exact: true })).toHaveCount(0);
    await sam.page.keyboard.press('Escape');
  });

  await test.step('the journal tab opens on the entry, marked new until the player leaves it', async () => {
    await sam.page
      .getByRole('region', { name: 'Journal entry' })
      .getByRole('button', { name: 'Close' })
      .click();
    await expect(sam.page.getByRole('region', { name: 'Journal entry' })).toHaveCount(0);
    await sam.page.getByRole('tab', { name: /^Journal/ }).click();
    const sections = sam.page.getByRole('radiogroup', { name: 'Journal section' });
    await expect(sections.getByRole('radio', { name: 'Journal' })).toBeChecked();
    const journal = sam.page.getByRole('region', { name: 'Journal', exact: true });
    const entry = journal.getByRole('listitem').filter({ hasText: /The ferry grounds/ });
    await expect(entry.getByText('New', { exact: true })).toBeVisible();
    // The section opens on the first unread entry, below the adventure's introduction, and focus stays on the tab.
    await expect(entry).toBeInViewport();
    await expect(sam.page.getByRole('tab', { name: /^Journal/ })).toBeFocused();
    await sam.page.getByRole('tab', { name: /^Party/ }).click();
    await expect(sam.page.getByRole('tab', { name: /^Journal/ })).not.toHaveAccessibleName(/new/);
  });
});

for (const rules of [WITHOUT_A_MAP, GRID_BY_SIDES]) {
  const mode = rules.combat_mode;
  test(`the journal note waits for the end of a ${mode === 'tactical' ? 'battle on a grid' : 'battle by range'} and its summary`, async ({
    crew,
  }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam', { viewport: { width: 390, height: 844 } });
    const setup = await setupTable({
      name: 'Moments',
      referee: ruth,
      players: [sam],
      party: explorationParty(sam, ruth),
      seed: 5,
      settings: { ruleset: rules },
    });
    const { page } = sam;
    const id = setup.table.id;
    await openTable(page, setup.path);
    await expect(page.getByText('In town').first()).toBeVisible();
    await enterDungeon(sam.client, id, 'priory');
    const note = page.getByRole('region', { name: /^Journal entr(y|ies)$/ });
    await expect(note).toBeVisible();

    // The monsters come to the party, because a move puts the note away.
    await send(ruth.client, id, {
      command_type: 'spawn_monsters',
      template_id: 'goblin',
      count_fixed: 2,
      distance_feet: 30,
    });
    await send(sam.client, id, { command_type: 'engage_battle' });
    const battle =
      mode === 'tactical'
        ? page.getByRole('application', { name: /^Battle board/ })
        : page.getByRole('region', { name: /^Battle, round/ });
    await expect(battle).toBeVisible();
    await expect(note).toHaveCount(0);

    if (mode === 'tactical') expect((await sam.client.openTacticalRound(id)).accepted).toBe(true);
    else await ruth.client.resolveRound(id, true);
    await send(ruth.client, id, { command_type: 'end_encounter', outcome: 'departed' });
    const summary = page.getByRole('region', { name: 'The party and the goblins part ways' });
    await expect(summary).toBeVisible({ timeout: 30_000 });
    await expect(note).toHaveCount(0);
    await page.screenshot({ path: `${SCREENS_DIR}/moments-after-${mode}-390.png` });
    await summary.getByRole('button', { name: 'Close' }).click();
    await expect(note).toBeVisible();
  });
}

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
]) {
  test(`the journal note and the level card leave the party's square in view at ${viewport.width} px`, async ({
    crew,
  }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam', { viewport, pageCollapsed: true });
    const setup = await setupTable({
      name: 'Moments',
      referee: ruth,
      players: [sam],
      party: explorationParty(sam, ruth),
      seed: 4,
    });
    await openTable(sam.page, setup.path);
    await expect(sam.page.getByText('In town').first()).toBeVisible();
    await enterDungeon(sam.client, setup.table.id, 'priory');
    await expect(dungeonMap(sam.page)).toBeVisible();
    const note = sam.page.getByRole('region', { name: /^Journal entr(y|ies)$/ });
    await expect(note).toBeVisible();
    await send(ruth.client, setup.table.id, {
      command_type: 'award_xp',
      character_id: 'character-0001',
      amount: 2000,
    });
    await expect(sam.page.getByRole('region', { name: 'Level gained' })).toBeVisible();
    // A long entry from the referee joins the note, which scrolls rather than reach the party.
    await send(ruth.client, setup.table.id, {
      command_type: 'add_journal_entry',
      text: Array.from(
        { length: 12 },
        (_, index) => `Line ${index + 1} of the ferryman's long account of the night the bell first rang.`,
      ).join('\n\n'),
    });
    await expect(note.getByText(/Line 12 of the ferryman/)).toBeAttached();
    await sam.page.waitForTimeout(500);
    await sam.page.screenshot({ path: `${SCREENS_DIR}/moments-${viewport.width}.png` });
    const party = await squarePoint(sam.page, 0, 0);
    const box = await note.boundingBox();
    if (box === null) throw new Error('The journal note is not on screen.');
    // The marker's facing arrow rises a few pixels above the party's square.
    expect(box.y + box.height).toBeLessThan(party.y - SQUARE_PX / 2 - 8);
  });
}
