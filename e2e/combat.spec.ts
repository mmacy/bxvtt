/**
 * Encounters and battle: meeting monsters by walking into a keyed room, talking, fleeing with pursuit, turning
 * undead, declaring for each player's own members, a refused declaration, playback, a single-target spell at one
 * monster, a party member dying, victory with its summary, a total party kill reaching the end screen, and a thief
 * who hides in the back rank and back-stabs the next round.
 *
 * Every game uses a fixed session seed, so each fight repeats. The tests assert on what the table sees, never on
 * a particular die roll.
 */
import type { GameState } from '@bxvtt/shared/protocol';
import type { Locator, Page } from '@playwright/test';
import { expect, test, type Actor, type Crew } from './support/fixtures';
import {
  battleBoard,
  combatTable,
  declarationRow,
  declareCloseIn,
  declareHold,
  declareSuggested,
  declaring,
  encounterGroups,
  encounterPanel,
  fightThroughSdk,
  meetGoblinsUpTheCorridor,
  openFeed,
  stepParty,
  walkIntoGuardroom,
  walkIntoWardensCell,
} from './support/combat';
import { SCREENS_DIR } from './support/env';
import { partyActions, scenePanel } from './support/map';
import {
  ADVENTURES,
  enterDungeon,
  openTable,
  placeParty,
  send,
  setupTable,
  waitForGame,
} from './support/table';

/** Saves a screenshot for the defect report. */
// Each test sets up its own table, so the tests run in parallel. This file holds the longest tests in the suite, and in
// CI its tests spread across the shards instead of setting the length of one.
test.describe.configure({ mode: 'parallel' });

const shot = (page: Page, name: string) => page.screenshot({ path: `${SCREENS_DIR}/combat-${name}.png` });

test.describe('encounters', () => {
  test('walking into a keyed room opens an encounter for the whole table, and the caller talks', async ({
    crew,
  }) => {
    const table = await combatTable(crew);
    const { sam, ann, ruth } = table;
    for (const actor of [sam, ann, ruth]) await openTable(actor.page, table.path);

    // Sam is the caller. He walks north from the entrance with the arrow keys.
    // The client drops a key press while a move is still in flight, so wait for each step to show on the map.
    for (let step = 1; step <= 3; step += 1) await stepParty(sam.page, 'north', [14, 23 - step]);

    for (const actor of [sam, ann, ruth]) {
      await expect(
        encounterPanel(actor.page).getByRole('heading', { name: 'The party meets' }),
      ).toBeVisible();
      await expect(encounterGroups(actor.page)).toContainText('Goblins×2');
      await expect(actor.page.getByRole('banner').getByText('Encounter', { exact: true })).toBeVisible();
    }
    await shot(sam.page, 'encounter-caller');
    // The encounter has the party's choices, and the action bar doesn't repeat them.
    const bar = partyActions(sam.page);
    const panelChoices = encounterPanel(sam.page).getByRole('list', { name: 'Encounter actions' });
    for (const label of ['Talk', 'Wait', 'Flee', 'Fight']) {
      await expect(panelChoices.getByRole('button', { name: label, exact: true })).toBeVisible();
      await expect(bar.getByRole('button', { name: new RegExp(`^${label}\\b`) })).toHaveCount(0);
    }
    // Only the caller and the referee act for the party. Ann sees why her buttons are off in the row above the
    // actions alone, and each choice says why on hover and focus (R-306).
    const annPanel = encounterPanel(ann.page);
    const annChoices = annPanel.getByRole('list', { name: 'Encounter actions' });
    await expect(annChoices.getByRole('button', { name: 'Fight' })).toBeDisabled();
    await expect(annChoices.getByRole('button', { name: 'Fight' })).toHaveAccessibleDescription(
      'Sam is the caller.',
    );
    const reason = 'Sam is the caller.';
    await expect(annPanel.getByText(reason, { exact: true }).filter({ visible: true })).toHaveCount(0);
    await expect(ann.page.getByText(reason, { exact: true }).filter({ visible: true })).toHaveCount(1);
    await expect(annChoices).not.toContainText(reason);
    // Goblins aren't undead, so there is nothing to turn.
    await expect(annChoices.getByRole('button', { name: 'Turn undead' })).toHaveCount(0);
    await shot(ann.page, 'encounter-not-caller');

    // Sam talks, choosing who speaks.
    const samChoices = encounterPanel(sam.page).getByRole('list', { name: 'Encounter actions' });
    const before = (await sam.client.getGame(table.tableId)).revision;
    await samChoices.getByRole('button', { name: 'Talk' }).click();
    // The popover is a dialog named by its title (D-303), and the speakers are options of a list box.
    await sam.page
      .getByRole('dialog', { name: 'Choose a speaker' })
      .getByRole('option', { name: /^Clarence/ })
      .click();
    await waitForGame(sam.client, table.tableId, (game) => game.revision > before, 'the parley to apply');
    // The talk entry names the speaker and the monsters (D-304).
    const feed = await openFeed(ann.page);
    await expect(feed).toContainText(/Clarence talks to the goblins, who [a-z ]+\./);
    await expect(encounterPanel(ann.page).or(battleBoard(ann.page)).first()).toBeVisible();
  });

  test('fleeing from hostile monsters starts a pursuit that the caller can keep running', async ({
    crew,
  }) => {
    // With seed 2, three hobgoblins that the referee brings in are hostile and pursue the party. Zombies would attack
    // on sight with no reaction roll (osrlib 2.18.0).
    const table = await combatTable(crew, { seed: 2 });
    const { sam, ann, ruth, tableId } = table;
    await send(ruth.client, tableId, {
      command_type: 'spawn_monsters',
      template_id: 'hobgoblin',
      count_fixed: 3,
      distance_feet: 90,
    });
    for (const actor of [sam, ann]) await openTable(actor.page, table.path);
    const panel = encounterPanel(sam.page);
    await expect(encounterGroups(sam.page)).toContainText('Hobgoblins×3');

    await panel
      .getByRole('list', { name: 'Encounter actions' })
      .getByRole('button', { name: 'Flee' })
      .click();
    // bxapi's evade answers decide the menu. Nobody in the party carries rations, so Drop food is disabled with
    // the reason, and the party can still run or scatter its coins.
    const menu = sam.page.getByRole('dialog', { name: 'Flee' });
    const food = menu.getByRole('option', { name: /^Drop food\b/ });
    await expect(food).toHaveAttribute('aria-disabled', 'true');
    await expect(food).toContainText('No living party member carries food.');
    await expect(menu.getByRole('option', { name: 'Scatter every coin' })).not.toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await menu.getByRole('option', { name: /^Run\b/ }).click();

    for (const actor of [sam, ann]) {
      const chase = encounterPanel(actor.page);
      // The heading names the group that gives chase, and no card is marked as left behind.
      await expect(chase.getByRole('heading', { name: 'The hobgoblins give chase' })).toBeVisible();
      await expect(chase.getByText(/^The pursuers are \d+ feet behind$/)).toBeVisible();
      await expect(chase.getByText('Left behind')).toHaveCount(0);
    }
    await shot(sam.page, 'pursuit');
    // On a phone, the actions and the pursuit controls stay inside the card.
    await sam.page.setViewportSize({ width: 390, height: 844 });
    const outside = await panel.evaluate((card) => {
      const edge = card.getBoundingClientRect().right;
      return [...card.querySelectorAll('button')]
        .filter((button) => button.getBoundingClientRect().right > edge + 0.5)
        .map((button) => button.textContent?.trim() ?? '');
    });
    expect(outside).toEqual([]);
    await shot(sam.page, 'pursuit-phone');
    await sam.page.setViewportSize({ width: 1440, height: 900 });
    const choices = panel.getByRole('list', { name: 'Encounter actions' });
    await expect(choices.getByRole('button', { name: 'Talk' })).toHaveCount(0);
    await expect(choices.getByRole('button', { name: 'Turn and fight' })).toBeEnabled();
    const before = (await sam.client.getGame(tableId)).revision;
    await choices.getByRole('button', { name: 'Keep running' }).click();
    await waitForGame(sam.client, tableId, (game) => game.revision > before, 'a round of the chase');
    await expect(encounterPanel(ann.page).or(battleBoard(ann.page)).first()).toBeVisible();
  });

  test('a group that stops chasing is left behind, and the panel holds the round before until its playback rests', async ({
    crew,
  }) => {
    // Seed 7: Mira's sleep puts both goblins to sleep in the first round, and the party retreats in the second. The
    // asleep goblins stop pursuing, so the chase starts with the orcs alone, and each round of running leaves the
    // goblins further behind.
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam', { playbackSpeed: 'slowest' });
    const setup = await setupTable({
      name: 'Left behind',
      referee: ruth,
      players: [sam],
      adventure: ADVENTURES.barrow,
      seed: 7,
      settings: { auto_resolve: true },
      party: [
        // No armour or kit, so the party outruns the orcs.
        { owner: sam, name: 'Flo', classId: 'fighter', seed: 7, buy: [], equip: [] },
        { owner: sam, name: 'Fen', classId: 'fighter', seed: 8, buy: [], equip: [] },
        { owner: sam, name: 'Mira', classId: 'magic_user', seed: 9, spells: ['sleep'], buy: [], equip: [] },
      ],
    });
    const tableId = setup.table.id;
    const members = (setup.game as GameState).seats;
    const id = (name: string) => members.find((seat) => seat.name === name)?.member_id ?? '';
    await send(sam.client, tableId, { command_type: 'rest', kind: 'night' });
    await send(sam.client, tableId, {
      command_type: 'prepare_spells',
      character_id: id('Mira'),
      selections: [{ spell_id: 'sleep' }],
    });
    await enterDungeon(sam.client, tableId, 'barrow');
    await send(ruth.client, tableId, {
      command_type: 'spawn_monsters',
      template_id: 'goblin',
      count_fixed: 2,
      distance_feet: 30,
    });
    await send(ruth.client, tableId, {
      command_type: 'spawn_monsters',
      template_id: 'orc',
      count_fixed: 2,
      distance_feet: 60,
    });
    let game = await send(sam.client, tableId, { command_type: 'engage_battle' });
    const goblins = game.view.encounter?.groups.find((group) => group.label === 'goblin')?.id ?? '';
    const declareRound = async (declare: (name: string) => Parameters<typeof sam.client.declare>[2]) => {
      const before = (await sam.client.getGame(tableId)).revision;
      for (const name of ['Flo', 'Fen', 'Mira']) await sam.client.declare(tableId, id(name), declare(name));
      await waitForGame(sam.client, tableId, (next) => next.revision > before, 'the round to resolve');
    };
    await declareRound((name) =>
      name === 'Mira'
        ? { action: 'cast', spell_id: 'sleep', spell_mode: 'hd_budget', target_group_id: goblins }
        : { action: 'hold' },
    );
    await declareRound(() => ({ action: 'move', move: 'retreat' }));
    game = await sam.client.getGame(tableId);
    expect(game.mode).toBe('encounter');
    expect(game.view.encounter?.pursuit_gap_feet).not.toBeNull();

    await openTable(sam.page, setup.path);
    const panel = encounterPanel(sam.page);
    // The goblins sleep and stop pursuing, so only the orcs give chase, and the goblins are marked as left behind.
    await expect(panel.getByRole('heading', { name: 'The orcs give chase' })).toBeVisible();
    const cards = panel.getByRole('list', { name: 'Groups the party meets' }).getByRole('listitem');
    const goblinCard = cards.filter({ hasText: 'Goblins' });
    await expect(goblinCard).toContainText('Left behind');
    await expect(cards.filter({ hasText: 'Orcs' })).not.toContainText('Left behind');
    const distance = async () => /(\d+) feet away/.exec(await goblinCard.innerText())?.[1];
    const first = await distance();

    // A round of running, with the column folded: the panel over the map plays it, and keeps the round before until the
    // playback rests. Beside the story, the story tells the round and nothing plays.
    await sam.page.getByRole('button', { name: 'Collapse the room and story' }).click();
    await panel
      .getByRole('list', { name: 'Encounter actions' })
      .getByRole('button', { name: 'Keep running' })
      .click();
    const pause = panel.getByRole('button', { name: 'Pause', exact: true });
    await pause.click({ timeout: 30_000 });
    await expect(panel.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
    await expect(panel.getByRole('heading', { name: 'The orcs give chase' })).toBeVisible();
    expect(await distance()).toBe(first);
    await shot(sam.page, 'chase-left-behind-playing');
    await panel.getByRole('button', { name: 'Skip', exact: true }).click();
    await expect(panel.getByRole('button', { name: /^(Play|Pause)$/ })).toHaveCount(0);
    expect(Number(await distance())).toBeGreaterThan(Number(first));
    await expect(panel.getByRole('heading', { name: 'The orcs give chase' })).toBeVisible();
    await expect(goblinCard).toContainText('Left behind');
    await shot(sam.page, 'chase-left-behind-rest');
  });

  test('an encounter that ends in parley closes with no summary, and the scene returns', async ({ crew }) => {
    const table = await combatTable(crew);
    const { ruth, sam, ann, tableId } = table;
    await walkIntoGuardroom(sam.client, tableId);
    // Ann plays on a phone, where a summary would fill the stage.
    await ann.page.setViewportSize({ width: 390, height: 844 });
    for (const actor of [ruth, sam, ann]) await openTable(actor.page, table.path);
    await expect(encounterPanel(sam.page)).toBeVisible();

    // Sam's focus is on Talk in the panel when the encounter ends.
    await encounterPanel(sam.page).getByRole('button', { name: 'Talk', exact: true }).focus();
    const before = (await ruth.client.getGame(tableId)).revision;
    const panel = encounterPanel(ruth.page);
    await panel.getByText('Monsters and referee tools').click();
    await panel.getByRole('button', { name: 'End in parley' }).click();
    await ruth.page
      .getByRole('alertdialog', { name: 'End encounter in parley with the goblins?' })
      .getByRole('button', { name: 'End encounter' })
      .click();
    await waitForGame(ruth.client, tableId, (game) => game.revision > before, 'the encounter to end');

    // The panel closes and the map returns with the scene panel. No summary sits on the stage and nothing plays back.
    for (const actor of [ruth, sam, ann]) {
      await expect(encounterPanel(actor.page)).toHaveCount(0);
      await expect(scenePanel(actor.page)).toBeVisible();
      await expect(actor.page.locator('[data-slot="aftermath"]')).toHaveCount(0);
      await expect(actor.page.getByRole('button', { name: 'Replay last round' })).toHaveCount(0);
    }
    // Focus was on Sam's Talk button, so it moves to the scene panel's title.
    await expect(scenePanel(sam.page).getByRole('heading', { level: 2 })).toBeFocused();
    // The stage says once how the encounter ended, and the feed's line says the same.
    for (const actor of [ruth, sam, ann])
      await expect(
        actor.page
          .locator('[aria-live="polite"]')
          .filter({ hasText: 'The party and the goblins come to terms.' }),
      ).toHaveCount(1);
    await expect(await openFeed(sam.page)).toContainText('The party and the goblins come to terms.');
    // A reload shows no summary either.
    await sam.page.reload();
    await expect(scenePanel(sam.page)).toBeVisible();
    await expect(sam.page.locator('[data-slot="aftermath"]')).toHaveCount(0);
    await shot(sam.page, 'parley-closes');
  });

  test('a battle the referee breaks off before a round resolves closes with no summary', async ({ crew }) => {
    const table = await combatTable(crew);
    const { ruth, sam, tableId } = table;
    await walkIntoGuardroom(sam.client, tableId);
    await send(sam.client, tableId, { command_type: 'engage_battle' });
    await openTable(sam.page, table.path);
    const board = battleBoard(sam.page);
    await expect(board).toBeVisible();
    await board.getByRole('button').first().focus();

    // Nobody has declared when the referee lets the goblins go.
    await send(ruth.client, tableId, { command_type: 'end_encounter', outcome: 'departed' });
    await expect(board).toHaveCount(0);
    await expect(scenePanel(sam.page)).toBeVisible();
    await expect(sam.page.locator('[data-slot="aftermath"]')).toHaveCount(0);
    await expect(
      sam.page.locator('[aria-live="polite"]').filter({ hasText: 'The party and the goblins part ways.' }),
    ).toHaveCount(1);
    await expect(scenePanel(sam.page).getByRole('heading', { level: 2 })).toBeFocused();
    // A reload shows no summary either.
    await sam.page.reload();
    await expect(scenePanel(sam.page)).toBeVisible();
    await expect(sam.page.locator('[data-slot="aftermath"]')).toHaveCount(0);
  });

  test('the cleric turns undead from the encounter panel', async ({ crew }) => {
    // With seed 4, three skeletons appear without attacking, and Clarence's turning destroys them.
    const table = await combatTable(crew, { seed: 4 });
    const { sam, ann, ruth, tableId } = table;
    await send(ruth.client, tableId, {
      command_type: 'spawn_monsters',
      template_id: 'skeleton',
      count_fixed: 3,
      distance_feet: 90,
    });
    for (const actor of [sam, ann]) await openTable(actor.page, table.path);

    // Turning is a member's act, so Ann, who plays Clarence, can do it although she isn't the caller.
    const choices = encounterPanel(ann.page).getByRole('list', { name: 'Encounter actions' });
    const turn = choices.getByRole('button', { name: 'Turn undead' });
    await expect(turn).toBeEnabled();
    await turn.click();
    await waitForGame(
      ann.client,
      tableId,
      (game) => game.mode !== 'encounter',
      'the turning to end the encounter',
    );

    // The encounter is over, and the feed says what happened.
    for (const actor of [sam, ann]) {
      await expect(encounterPanel(actor.page)).toHaveCount(0);
      const feed = await openFeed(actor.page);
      await expect(feed).toContainText(/Clarence/);
      await expect(feed).toContainText(/skeleton/i);
    }
  });
});

test.describe('waiting on indifferent monsters', () => {
  /** Brings a Toll party to the counting room, where the clerk and his bandit take no interest in the party. */
  async function countingRoom(crew: Crew) {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const ann = await crew.person('Ann');
    const setup = await setupTable({
      referee: ruth,
      players: [sam, ann],
      party: [
        { owner: sam, name: 'Flarg', classId: 'fighter' },
        { owner: sam, name: 'Clarence', classId: 'cleric' },
        { owner: ann, name: 'Mazpar', classId: 'magic_user' },
        { owner: ann, name: 'Elfy', classId: 'elf' },
      ],
      adventure: ADVENTURES.toll,
    });
    const tableId = setup.table.id;
    await enterDungeon(sam.client, tableId, 'bridge');
    await placeParty(ruth.client, tableId, { dungeon: 'bridge', level: 1, x: 12, y: 5, facing: 'north' });
    await send(sam.client, tableId, { command_type: 'open_door', direction: 'north' });
    const game = await send(sam.client, tableId, { command_type: 'move_party', direction: 'north' });
    expect(game.view.encounter?.stance).toBe('indifferent');
    for (const actor of [sam, ann]) await openTable(actor.page, setup.path);
    return { ruth, sam, ann, tableId };
  }

  test('the story beside the encounter says what a wait did, for the caller and the other player (R-517)', async ({
    crew,
  }) => {
    const { sam, ann, tableId } = await countingRoom(crew);
    const before = (await sam.client.getGame(tableId)).revision;
    await encounterPanel(sam.page)
      .getByRole('list', { name: 'Encounter actions' })
      .getByRole('button', { name: 'Wait' })
      .click();
    await waitForGame(sam.client, tableId, (game) => game.revision > before, 'the wait to apply');
    for (const actor of [sam, ann])
      await expect(
        actor.page.getByRole('region', { name: 'Story' }).getByText(/The party waits\. \S/),
      ).toBeVisible();
    await shot(ann.page, 'wait-indifferent');
  });

  test('the feed says that the party waited a round (F-103)', async ({ crew }) => {
    const { sam, ann, tableId } = await countingRoom(crew);
    const before = (await sam.client.getGame(tableId)).revision;
    await encounterPanel(sam.page)
      .getByRole('list', { name: 'Encounter actions' })
      .getByRole('button', { name: 'Wait' })
      .click();
    await waitForGame(sam.client, tableId, (game) => game.revision > before, 'the wait to apply');
    await expect(await openFeed(ann.page)).toContainText(/The party waits\./);
  });
});

test.describe('console errors fixed in the first round', () => {
  // D-311: the dialog's description nested a paragraph and a checkbox inside a paragraph, and React logged it.
  test('the referee ends an encounter by coming to terms without a console error', async ({ crew }) => {
    const table = await combatTable(crew);
    const { ruth, sam, tableId } = table;
    await walkIntoGuardroom(sam.client, tableId);
    await openTable(ruth.page, table.path);
    const panel = encounterPanel(ruth.page);
    await panel.getByText('Monsters and referee tools').click();
    await panel.getByRole('button', { name: 'End in parley' }).click();
    const dialog = ruth.page.getByRole('alertdialog', { name: 'End encounter in parley with the goblins?' });
    await dialog.getByRole('checkbox', { name: 'Mark area encounter resolved' }).click();
    await dialog.getByRole('button', { name: 'End encounter' }).click();
    await expect(panel).toHaveCount(0);
  });

  // D-310: the composer looked up `monsters/<family_id>`, and a family such as `veteran` isn't a catalog entry.
  test('declaring against a monster whose family isn’t a catalog entry requests nothing that fails', async ({
    crew,
  }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const setup = await setupTable({
      referee: ruth,
      players: [sam],
      party: [{ owner: sam, name: 'Flarg', classId: 'fighter' }],
      adventure: ADVENTURES.toll,
    });
    const tableId = setup.table.id;
    await send(sam.client, tableId, { command_type: 'enter_dungeon', dungeon_id: 'bridge' });
    await send(ruth.client, tableId, {
      command_type: 'spawn_monsters',
      template_id: 'veteran_2',
      count_fixed: 1,
      distance_feet: 20,
    });
    const game = await sam.client.getGame(tableId);
    if (game.mode === 'encounter') await send(sam.client, tableId, { command_type: 'engage_battle' });
    await openTable(sam.page, setup.path);
    await declarationRow(sam.page, 'Flarg')
      .getByRole('button', { name: /^(Actions|Change)/ })
      .click();
    await expect(sam.page.getByRole('region', { name: 'Declare for Flarg' })).toBeVisible();
  });
});

test.describe('battle', () => {
  test('two players declare for their own members, see each other’s choices, and watch the round play back', async ({
    crew,
  }) => {
    // This test is about playback, so everyone watches at the normal pace.
    // The goblins wait 30 feet up the corridor, where Flarg can't reach them in one round and Tinks can.
    const table = await combatTable(crew, { playbackSpeed: 'normal', seed: 5 });
    const { sam, ann, ruth } = table;
    await meetGoblinsUpTheCorridor(table);
    for (const actor of [sam, ann, ruth]) await openTable(actor.page, table.path);

    await encounterPanel(sam.page).getByRole('button', { name: 'Fight' }).click();
    for (const actor of [sam, ann, ruth]) {
      await expect(battleBoard(actor.page).getByRole('heading', { name: 'Round 1' })).toBeVisible();
      // The top bar and the board agree on the round (D-012).
      await expect(actor.page.getByRole('banner')).toContainText(/Round\s*1(?!\d)/);
    }

    // Each player declares only for their own seats.
    await expect(declarationRow(sam.page, 'Clarence')).toContainText('Waiting for Ann');
    await expect(declarationRow(sam.page, 'Clarence').getByRole('button')).toHaveCount(0);
    await expect(declarationRow(ann.page, 'Flarg')).toContainText('Waiting for Sam');

    await declaring(sam.page, () =>
      declarationRow(sam.page, 'Flarg').getByRole('button', { name: 'Close in on the goblins' }).click(),
    );
    // Ann sees Sam's plan for Flarg, because the party plans together.
    await expect(declarationRow(ann.page, 'Flarg')).toContainText('Close in on the goblins');
    await expect(battleBoard(ann.page)).toContainText('1 of 4 declared');

    // bxapi judges Mazpar's dagger attack from 30 feet as a missile attack, so her quick action is a throw.
    await expect(
      declarationRow(ann.page, 'Mazpar').getByRole('button', { name: 'Throw a dagger at the goblins' }),
    ).toBeVisible();
    // Ann opens Mazpar's choices. The attack row reads as a throw too (D-301).
    await declarationRow(ann.page, 'Mazpar').getByRole('button', { name: 'Actions' }).click();
    const composer = ann.page.getByRole('region', { name: 'Declare for Mazpar' });
    await expect(composer.getByRole('radio', { name: 'Attack' })).toBeChecked();
    const throwRow = composer.getByRole('button', { name: 'Throw: the goblins, 30 feet away' });
    await expect(throwRow).toBeVisible();
    await expect(throwRow).toContainText('Throws a dagger.');
    await expect(composer).not.toContainText(/shoot/i);
    // She aims her magic missile at the second goblin instead.
    await composer
      .getByRole('radiogroup', { name: 'What Mazpar does this round' })
      .getByRole('radio', { name: 'Cast' })
      .click();
    await composer.getByRole('group', { name: 'Enemies' }).getByRole('button', { name: 'Goblin 2' }).click();
    await declaring(ann.page, () =>
      composer.getByRole('button', { name: 'Cast magic missile at Goblin 2' }).click(),
    );
    await expect(declarationRow(sam.page, 'Mazpar')).toContainText(/magic missile/i);
    await expect(declarationRow(sam.page, 'Mazpar')).toContainText('Goblin 2');
    await expect(battleBoard(sam.page)).not.toContainText(/monster-\d/);
    await shot(ann.page, 'battle-declaring');

    // The board opens the next undeclared member's choices for Ann: Clarence's.
    const clarence = ann.page.getByRole('region', { name: 'Declare for Clarence' });
    // Clarence stands in the back rank with no missile weapon, so the board suggests that he holds (F-207), and Ann
    // sends him in by choice.
    await expect(clarence).toBeVisible();
    // Clarence can't reach the goblins this round, so bxapi refuses every attack on them, and the row says so with
    // a badge and can't be chosen.
    await clarence
      .getByRole('radiogroup', { name: 'What Clarence does this round' })
      .getByRole('radio', { name: 'Attack' })
      .click();
    const unreachable = clarence.getByRole('button', { name: /: the goblins, 30 feet away$/ });
    await expect(unreachable).toHaveAttribute('aria-disabled', 'true');
    await expect(unreachable).toContainText('Too far');
    await shot(ann.page, 'battle-too-far');
    await declareCloseIn(ann.page, 'Clarence', 'the goblins');
    await declaring(sam.page, () =>
      declarationRow(sam.page, 'Tinks')
        .getByRole('button', { name: /^Close in and attack the goblins/ })
        .click(),
    );

    // The last declaration resolves the round by itself, and each page plays it back. Sam pauses his own
    // playback and steps through it by keyboard.
    const board = battleBoard(sam.page);
    await expect(board.getByRole('button', { name: 'Pause', exact: true })).toBeVisible({ timeout: 30_000 });
    await sam.page.keyboard.press('k');
    await expect(board.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
    const beat = board.getByRole('status').first();
    const before = await beat.innerText();
    await sam.page.keyboard.press('.');
    await expect(beat).not.toHaveText(before);
    await sam.page.keyboard.press(',');
    await expect(beat).toHaveText(before);
    // Sam's pause holds up nobody else: everyone else's playback ends, and they see the next round.
    for (const actor of [ann, ruth]) {
      await expect(battleBoard(actor.page).getByRole('heading', { name: 'Round 2' })).toBeVisible({
        timeout: 30_000,
      });
    }
    await expect(board.getByRole('heading', { name: 'Round 1' })).toBeVisible();
    // Until Sam's playback rests, his footer names the round on screen, not the next round's count (D-9), and each
    // row shows what its member declared for that round (N-1).
    await expect(board.getByText('Round 1 is playing', { exact: true })).toBeVisible();
    await expect(declarationRow(sam.page, 'Tinks')).toContainText(
      /Declared:\s*Close in and attack the goblins/,
    );
    await expect(board).not.toContainText(/\d of \d declared/);
    await board.getByRole('button', { name: 'Skip' }).click();
    await expect(board.getByRole('heading', { name: 'Round 2' })).toBeVisible();
    await expect(board).toContainText(/0 of \d declared/);
    // When the playback ends, the board sums the round up, and anyone can replay it at another speed.
    await expect(board.getByText('Round 1 result')).toBeVisible();
    await board.getByRole('button', { name: 'Replay' }).click();
    await board.getByRole('button', { name: 'Playback speed: Normal' }).click();
    await sam.page.getByRole('menuitemcheckbox', { name: 'Very fast' }).click();
    await shot(sam.page, 'battle-playback');
    await expect(board.getByRole('button', { name: 'Playback speed: Very fast' })).toBeVisible();
    await board.getByRole('button', { name: 'Skip' }).click();
    await expect(board.getByText('Round 1 result')).toBeVisible();
    // A replay of the round Sam has watched leaves his choice for round 2 open as it was.
    await declarationRow(sam.page, 'Tinks').getByRole('button', { name: 'Actions' }).click();
    const tinks = sam.page.getByRole('region', { name: 'Declare for Tinks' });
    await tinks.getByRole('radio', { name: 'Hold' }).click();
    await board.getByRole('button', { name: 'Replay' }).click();
    await expect(board.getByRole('button', { name: /^(Play|Pause)$/ })).toBeVisible();
    await expect(tinks.getByRole('radio', { name: 'Hold' })).toBeChecked();
    await expect(board).not.toContainText('Round 1 is playing');
    await board.getByRole('button', { name: 'Skip' }).click();
    await expect(tinks.getByRole('radio', { name: 'Hold' })).toBeChecked();
    const feed = await openFeed(sam.page);
    await expect(feed).toContainText(/magic missile/i);
    await expect(feed).toContainText(/Mazpar/);
  });

  test('a declaration that bxapi refuses is shown to the table, and changing it resolves the round', async ({
    crew,
  }) => {
    const table = await combatTable(crew, { autoResolve: false });
    const { sam, ann, tableId, memberId } = table;
    const game = await walkIntoGuardroom(sam.client, tableId);
    await send(sam.client, tableId, { command_type: 'engage_battle' });
    for (const actor of [sam, ann]) await openTable(actor.page, table.path);

    // Sam's stale plan from another tab: Flarg attacks the goblins without closing the 30 feet to them.
    const goblins = game.view.encounter?.groups[0]?.id ?? '';
    await sam.client.declare(tableId, memberId('Flarg'), { action: 'attack', target_group_id: goblins });
    await declaring(sam.page, () =>
      declarationRow(sam.page, 'Tinks')
        .getByRole('button', { name: /^Close in and attack the goblins/ })
        .click(),
    );
    await declareCloseIn(ann.page, 'Clarence', 'the goblins');
    await declaring(ann.page, () =>
      declarationRow(ann.page, 'Mazpar')
        .getByRole('button', { name: /^(Attack|Shoot|Throw)/ })
        .first()
        .click(),
    );
    await expect(battleBoard(sam.page)).toContainText('4 of 4 declared');

    // The server previews the declarations, so both players see which action won't work and why, on Flarg's
    // row, and the round can't resolve until Flarg's action changes.
    for (const actor of [sam, ann]) {
      await expect(declarationRow(actor.page, 'Flarg')).toContainText(/Won't work: /);
      await expect(declarationRow(actor.page, 'Flarg')).toContainText(/too far to attack in melee/);
      await expect(battleBoard(actor.page).getByRole('heading', { name: 'Round 1' })).toBeVisible();
    }
    await expect(battleBoard(sam.page).getByRole('button', { name: 'Resolve round' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await shot(ann.page, 'refused-declaration');

    // Sam changes Flarg's declaration to closing in, and the round resolves.
    await declarationRow(sam.page, 'Flarg').getByRole('button', { name: 'Change' }).click();
    const composer = sam.page.getByRole('region', { name: 'Declare for Flarg' });
    await composer.getByRole('radio', { name: 'Move' }).click();
    await declaring(sam.page, () =>
      composer.getByRole('button', { name: 'Close in on the goblins' }).click(),
    );
    await battleBoard(sam.page).getByRole('button', { name: 'Resolve round' }).click();
    await expect(battleBoard(ann.page).getByRole('heading', { name: 'Round 2' })).toBeVisible({
      timeout: 30_000,
    });
  });

  test('a magic missile at Gashnak One-Ear names him in the target list and in the feed', async ({
    crew,
  }) => {
    const table = await combatTable(crew);
    const { sam, ann, tableId } = table;
    const game = await walkIntoWardensCell(table);
    if (game.mode === 'encounter') await send(sam.client, tableId, { command_type: 'engage_battle' });
    for (const actor of [sam, ann]) await openTable(actor.page, table.path);

    // The board names Gashnak by his own label, without an article or a count.
    await expect(battleBoard(ann.page)).toContainText('Gashnak One-Ear');
    await declarationRow(ann.page, 'Mazpar').getByRole('button', { name: 'Actions' }).click();
    const composer = ann.page.getByRole('region', { name: 'Declare for Mazpar' });
    await composer.getByRole('radio', { name: 'Cast' }).click();
    const monsters = composer.getByRole('group', { name: 'Enemies' });
    await expect(monsters.getByRole('button', { name: 'Gashnak One-Ear', exact: true })).toBeVisible();
    await expect(monsters.getByRole('button', { name: /^Goblin \d$/ })).toHaveCount(2);
    await monsters.getByRole('button', { name: 'Gashnak One-Ear', exact: true }).click();
    await shot(ann.page, 'spell-at-gashnak');
    await declaring(ann.page, () =>
      composer.getByRole('button', { name: 'Cast magic missile at Gashnak One-Ear' }).click(),
    );
    await expect(declarationRow(sam.page, 'Mazpar')).toContainText(/magic missile at Gashnak One-Ear/i);

    // Everyone else holds, and the round resolves.
    const before = (await sam.client.getGame(tableId)).revision;
    for (const [actor, name] of [
      [sam, 'Flarg'],
      [sam, 'Tinks'],
      [ann, 'Clarence'],
    ] as const) {
      await actor.client.declare(tableId, table.memberId(name), { action: 'hold' });
    }
    await waitForGame(sam.client, tableId, (next) => next.revision > before, 'the round to resolve');
    const feed = await openFeed(sam.page);
    await expect(feed).toContainText(/Mazpar casts magic missile/i);
    await expect(feed.getByText(/magic missile/i).first()).toBeVisible();
    // The lines name him by his label. The adventure's texts on the start divider, on arrival sheets, and in a
    // room's detail are the author's words, so they don't count.
    const lines = await feedLineTexts(feed);
    expect(lines.some((line) => /Gashnak One-Ear/.test(line))).toBe(true);
    expect(lines.filter((line) => /the Gashnak|Gashnak One-Ears|hobgoblin/i.test(line))).toEqual([]);
  });

  test('the board names a refused declaration before the round resolves, and the round waits for it', async ({
    crew,
  }) => {
    const table = await combatTable(crew, { autoResolve: false });
    const { sam, tableId, memberId } = table;
    const game = await walkIntoGuardroom(sam.client, tableId);
    await send(sam.client, tableId, { command_type: 'engage_battle' });
    const goblins = game.view.encounter?.groups[0]?.id ?? '';
    await sam.client.declare(tableId, memberId('Flarg'), { action: 'attack', target_group_id: goblins });
    for (const name of ['Tinks', 'Clarence', 'Mazpar']) {
      const client = name === 'Tinks' ? sam.client : table.ann.client;
      await client.declare(tableId, memberId(name), { action: 'hold' });
    }
    // The server previews the declarations as they arrive, so the board names Flarg's before anyone resolves.
    await openTable(sam.page, table.path);
    await expect(declarationRow(sam.page, 'Flarg')).toContainText(/too far to attack in melee/);
    // The board's button and the action bar's button both wait for Flarg.
    const resolveButtons = sam.page.getByRole('button', { name: 'Resolve round' });
    await expect(resolveButtons).toHaveCount(2);
    for (const button of await resolveButtons.all())
      await expect(button).toHaveAttribute('aria-disabled', 'true');
    const result = await sam.client.resolveRound(tableId);
    expect(result.accepted).toBe(false);
    expect(result.declarations?.refusals.map((refusal) => refusal.member_id)).toEqual([memberId('Flarg')]);
  });

  test('a party member dies, and the board and the party panel show it', async ({ crew }) => {
    const table = await combatTable(crew, { party: 'weak' });
    const { sam, ann, tableId } = table;
    await walkIntoGuardroom(sam.client, tableId);
    await send(sam.client, tableId, { command_type: 'engage_battle' });
    for (const actor of [sam, ann]) await openTable(actor.page, table.path);

    // With this seed on osrlib 2.18.0, the goblins kill Flarg, one of the two, each of whom has 1 hit point.
    const game = await fightThroughSdk(table, (next) =>
      next.view.party.some((member) => member.current_hp <= 0),
    );
    expect(game.mode).toBe('battle');
    const dead = game.view.party.find((member) => member.current_hp <= 0)?.name ?? '';
    expect(dead).toBe('Flarg');

    for (const actor of [sam, ann]) {
      // The board and the party panel use the same word for a dead member (D-306).
      await expect(declarationRow(actor.page, dead)).toContainText('Dead', { timeout: 30_000 });
      await expect(declarationRow(actor.page, dead)).not.toContainText('Down');
      await expect(declarationRow(actor.page, dead).getByRole('button')).toHaveCount(0);
      await expect(
        actor.page
          .getByRole('list', { name: 'Marching order' })
          .getByRole('button', { name: dead, exact: true }),
      ).toHaveAccessibleDescription(/0 of 1 hit points.*dead/);
    }
    await expect(battleBoard(ann.page)).toContainText(/of 1 declared/);
    await shot(ann.page, 'member-down');
  });

  test('a total party kill ends the game, and everyone reaches the end screen', async ({ crew }) => {
    const table = await combatTable(crew, { party: 'weak' });
    const { sam, ann, ruth, tableId } = table;
    await walkIntoGuardroom(sam.client, tableId);
    await send(sam.client, tableId, { command_type: 'engage_battle' });
    for (const actor of [sam, ann, ruth]) await openTable(actor.page, table.path);

    const game = await fightThroughSdk(table);
    expect(game.mode).toBe('game_over');
    for (const actor of [sam, ann, ruth]) {
      await expect(actor.page.getByRole('heading', { name: 'The party has fallen', level: 2 })).toBeVisible({
        timeout: 30_000,
      });
      const party = actor.page.getByRole('list', { name: 'The party' });
      await expect(party.getByRole('listitem')).toHaveCount(2);
      await expect(party).toContainText('Flarg');
      await expect(party).toContainText('Mazpar');
    }
    await expect(ann.page.getByText('The referee decides what comes next')).toBeVisible();
    await shot(ann.page, 'end-screen-player');
    await shot(ruth.page, 'end-screen-referee');
    await expect(ruth.page.getByRole('button', { name: /lobby/i }).first()).toBeVisible();
  });

  test('the party wins through the board and sees the summary of the fight', async ({ crew }) => {
    const table = await combatTable(crew);
    const { sam, ann, ruth, tableId } = table;
    await walkIntoGuardroom(sam.client, tableId);
    await send(sam.client, tableId, { command_type: 'engage_battle' });
    for (const actor of [sam, ann, ruth]) await openTable(actor.page, table.path);

    // Each player clicks the suggested action for each of their members, round after round.
    for (let round = 1; round <= 10; round += 1) {
      const game = await sam.client.getGame(tableId);
      if (game.mode !== 'battle') break;
      for (const actor of [sam, ann]) {
        await expect(battleBoard(actor.page)).toContainText(/(?<!\d)0 of \d declared/, { timeout: 30_000 });
      }
      for (const [actor, names] of [
        [sam, ['Flarg', 'Tinks']],
        [ann, ['Clarence', 'Mazpar']],
      ] as const) {
        for (const name of names) {
          // A caster's highlighted choice opens the spell list instead of declaring, so she holds this round. A
          // member who can't act, or whose choices are already open for another member, is left as it is.
          if (await declareSuggested(actor.page, name)) continue;
          const row = declarationRow(actor.page, name);
          const open = actor.page.getByRole('region', { name: `Declare for ${name}` });
          if ((await row.getByRole('button', { name: 'Actions' }).count()) > 0 || (await open.count()) > 0) {
            await declareHold(actor.page, name);
          }
        }
      }
      await waitForGame(
        sam.client,
        tableId,
        (next) => next.revision > game.revision,
        `round ${round} to resolve`,
      );
    }
    await waitForGame(sam.client, tableId, (game) => game.mode === 'exploring', 'the battle to end');

    for (const actor of [sam, ann]) {
      const summary = actor.page.getByRole('region', { name: 'The goblins are beaten' });
      await expect(summary).toBeVisible({ timeout: 30_000 });
      await expect(summary.getByRole('term').filter({ hasText: 'Defeated' })).toBeVisible({
        timeout: 30_000,
      });
      // The summary names what became of each goblin in words, such as "A goblin slain and a goblin driven off".
      await expect(summary.getByRole('definition').first()).toContainText(/goblins? (slain|driven off)/);
      // A monster's experience value gives away its Hit Dice, so a player sees experience only once it's awarded
      // (L-12c), and this table awards it later.
      await expect(summary.getByRole('term').filter({ hasText: 'Experience' })).toHaveCount(0);
      await expect(summary).not.toContainText(/worth|undefined/);
      // The summary calls the coins dropped goods, as the scene does (D-308).
      await expect(summary).toContainText('Dropped goods lie here.');
      await expect(summary.getByRole('button', { name: 'Pick up', exact: true })).toBeVisible();
      await expect(battleBoard(actor.page)).toHaveCount(0);
    }
    // The referee sees what the defeated monsters are worth, in experience points (D-307).
    const refereeSummary = ruth.page.getByRole('region', { name: 'The goblins are beaten' });
    await expect(refereeSummary).toBeVisible({ timeout: 30_000 });
    await expect(refereeSummary.getByRole('term').filter({ hasText: 'Experience' })).toBeVisible();
    await expect(refereeSummary).toContainText(/worth \d+ experience points/);
    await shot(sam.page, 'aftermath-victory');
    await sam.page
      .getByRole('region', { name: 'The goblins are beaten' })
      .getByRole('button', { name: 'Close' })
      .click();
    await expect(sam.page.getByRole('region', { name: 'The goblins are beaten' })).toHaveCount(0);
  });
});

test.describe('the battle board keeps its size (#64)', () => {
  test('the board stays one size through two rounds, closes a stale composer, and only Collapse makes it smaller', async ({
    crew,
  }) => {
    // This test watches the board during playback, so everyone plays back at the normal pace.
    const table = await combatTable(crew, { playbackSpeed: 'normal' });
    const { sam, ann, ruth, tableId, memberId } = table;
    await walkIntoGuardroom(sam.client, tableId);
    await send(sam.client, tableId, { command_type: 'engage_battle' });
    for (const actor of [sam, ann]) await openTable(actor.page, table.path);
    const track = (page: Page) => battleBoard(page).getByRole('figure', { name: /^Battlefield/ });
    const height = async (page: Page) => Math.round((await track(page).boundingBox())?.height ?? 0);
    await expect(battleBoard(sam.page).getByRole('heading', { name: 'Round 1' })).toBeVisible();
    const full = await height(sam.page);
    expect(full).toBeGreaterThan(0);

    // Round 1, declaring: opening a composer, and the board moving it on to the next character, leave the track
    // as it was.
    await declarationRow(sam.page, 'Flarg').getByRole('button', { name: 'Actions' }).click();
    await expect(sam.page.getByRole('region', { name: 'Declare for Flarg' })).toBeVisible();
    expect(await height(sam.page)).toBe(full);
    await declareHold(sam.page, 'Flarg');
    await expect(sam.page.getByRole('region', { name: 'Declare for Tinks' })).toBeVisible();
    expect(await height(sam.page)).toBe(full);
    await declareHold(sam.page, 'Tinks');
    await expect(sam.page.getByRole('region', { name: /^Declare for/ })).toHaveCount(0);

    // Ann leaves Mazpar's composer open, and the referee's declarations resolve the round for her.
    await declarationRow(ann.page, 'Mazpar').getByRole('button', { name: 'Actions' }).click();
    await expect(ann.page.getByRole('region', { name: 'Declare for Mazpar' })).toBeVisible();
    const annFull = await height(ann.page);
    await ruth.client.declare(tableId, memberId('Clarence'), { action: 'hold' });
    await ruth.client.declare(tableId, memberId('Mazpar'), { action: 'hold' });

    // Playing back: the stale composer has closed, and the track keeps its height.
    const annBoard = battleBoard(ann.page);
    await expect(annBoard.getByRole('button', { name: 'Pause', exact: true })).toBeVisible({
      timeout: 30_000,
    });
    await expect(ann.page.getByRole('region', { name: 'Declare for Mazpar' })).toHaveCount(0);
    expect(await height(ann.page)).toBe(annFull);
    await shot(ann.page, 'board-size-playback');

    // Result shown, then the next round: the Result card and Replay are on the full board.
    await expect(annBoard.getByRole('heading', { name: 'Round 2' })).toBeVisible({ timeout: 30_000 });
    await expect(annBoard.getByText('Round 1 result')).toBeVisible({ timeout: 30_000 });
    await expect(annBoard.getByRole('button', { name: 'Replay' })).toBeVisible();
    expect(await height(ann.page)).toBe(annFull);
    await expect(annBoard.getByRole('list', { name: 'Actions this round' })).toBeVisible();

    // Round 2: Sam collapses the board. It stays collapsed through the round's playback, which it still shows.
    const samBoard = battleBoard(sam.page);
    await expect(samBoard.getByRole('heading', { name: 'Round 2' })).toBeVisible({ timeout: 30_000 });
    await samBoard.getByRole('button', { name: 'Collapse the battle board' }).click();
    const expand = samBoard.getByRole('button', { name: 'Expand the battle board' });
    await expect(expand).toHaveText('Expand');
    await expect(expand).toHaveAttribute('aria-expanded', 'false');
    await expect(samBoard.getByRole('list', { name: 'Actions this round' })).toHaveCount(0);
    // A collapsed board draws no track. One line says where each group stands.
    await expect(track(sam.page)).toHaveCount(0);
    await expect(samBoard.getByText(/goblins?, (in melee|\d+' away)/)).toBeVisible();
    for (const name of ['Flarg', 'Tinks'])
      await sam.client.declare(tableId, memberId(name), { action: 'hold' });
    for (const name of ['Clarence', 'Mazpar'])
      await ann.client.declare(tableId, memberId(name), { action: 'hold' });
    await expect(samBoard.getByRole('button', { name: 'Pause', exact: true })).toBeVisible({
      timeout: 30_000,
    });
    await expect(track(sam.page)).toHaveCount(0);
    await expect(samBoard.getByRole('heading', { name: 'Round 3' })).toBeVisible({ timeout: 30_000 });
    await expect(expand).toBeVisible();
    await shot(sam.page, 'board-size-collapsed');
    await expand.click();
    await expect(samBoard.getByRole('list', { name: 'Actions this round' })).toBeVisible();
    expect(await height(sam.page)).toBe(full);
  });
});

/** Four characters whose names run long, so a beat that moves three of them is longer than the strip's lines. */
const LONG_NAMES = [
  'Bartholomew Underhill-Smythe of Marches',
  'Cornelius Featherstonehaugh of Marches',
  'Wilhelmina Ravenscroft the Third Jr',
  'Ignatius Pennywhistle Thornbury III',
];

/**
 * Brings a party with long names to round 1 of the guardroom battle, with three of them closing in, so the round's
 * move beat has three long lines. The round starts paused on its first beat.
 */
/**
 * The text of each line in the feed's game rows, without the adventure's texts that a line can carry: an arrival
 * sheet, and a room's or a path's detail while it is closed.
 */
async function feedLineTexts(feed: Locator): Promise<string[]> {
  return feed.locator('article li').evaluateAll((items) =>
    items.map((item) => {
      const copy = item.cloneNode(true) as HTMLElement;
      for (const extra of copy.querySelectorAll('[role="group"], [hidden]')) extra.remove();
      return (copy.textContent ?? '').trim();
    }),
  );
}

async function longNameBattle(crew: Crew, viewport: { width: number; height: number }) {
  const ruth = await crew.person('Ruth');
  const sam = await crew.person('Sam', {
    viewport,
    playbackSpeed: 'normal',
    startPaused: true,
    // The board at its full width beside the dock.
    pageCollapsed: true,
  });
  const classes = ['fighter', 'fighter', 'cleric', 'fighter'] as const;
  const setup = await setupTable({
    name: 'Long names',
    referee: ruth,
    players: [sam],
    party: LONG_NAMES.map((name, i) => ({ owner: sam, name, classId: classes[i] ?? 'fighter' })),
    seed: 5,
    settings: { auto_resolve: true },
  });
  const tableId = setup.table.id;
  await enterDungeon(sam.client, tableId, 'priory');
  // Three members close in on goblins 30 feet away, so the round's moves name all three in one beat.
  await meetGoblinsUpTheCorridor({ ruth, tableId });
  const engaged = await send(sam.client, tableId, { command_type: 'engage_battle' });
  const group = engaged.view.encounter?.groups[0]?.id ?? '';
  await openTable(sam.page, setup.path);
  await expect(battleBoard(sam.page).getByRole('heading', { name: 'Round 1' })).toBeVisible();
  const seats = (await sam.client.getGame(tableId)).seats;
  for (const [index, seat] of seats.entries())
    await sam.client.declare(
      tableId,
      seat.member_id,
      index < 3 ? { action: 'move', move: 'close', target_group_id: group } : { action: 'hold' },
    );
  await expect(battleBoard(sam.page).getByRole('button', { name: 'Play', exact: true })).toBeVisible({
    timeout: 30_000,
  });
  return { sam, board: battleBoard(sam.page) };
}

/** What the playback strip shows now: its lines, whether any are folded, and whether anything is clipped or focusable. */
async function stripState(page: Page) {
  return page.evaluate(() => {
    const board = document.querySelector('[role="region"][aria-label^="Battle, round"]');
    const slot = board?.querySelector('[class*="stripSlot"]');
    const body = slot?.querySelector('[class*="stripBody"]');
    const status = slot?.querySelector('[role="status"]');
    const content = status?.firstElementChild;
    if (!(board instanceof HTMLElement) || !(slot instanceof HTMLElement)) return null;
    if (!(body instanceof HTMLElement) || !(status instanceof HTMLElement)) return null;
    if (!(content instanceof HTMLElement)) return null;
    const shown = [...status.querySelectorAll('p, li')].filter(
      (node) => node.getBoundingClientRect().width > 2 && getComputedStyle(node).position !== 'absolute',
    );
    return {
      lines: shown.map((node) => (node.textContent ?? '').trim()),
      folded: status.querySelectorAll('.visually-hidden').length > 0,
      clipped: content.offsetHeight > body.clientHeight + 1,
      scrolls: ['auto', 'scroll'].includes(getComputedStyle(body).overflowY),
      focusable:
        slot.querySelectorAll('[class*="stripBody"] [tabindex]').length +
        (body.hasAttribute('tabindex') ? 1 : 0),
      board: Math.round(board.getBoundingClientRect().height),
    };
  });
}

/** Steps the round's playback forward until the strip's first line matches. */
async function stepToBeat(page: Page, first: RegExp) {
  const board = battleBoard(page);
  for (let beat = 0; beat < 12; beat += 1) {
    const state = await stripState(page);
    if (state?.lines[0] !== undefined && first.test(state.lines[0])) return;
    await board.getByRole('button', { name: 'Step forward' }).click();
  }
  throw new Error(`No beat starts with ${String(first)}.`);
}

test.describe('a long beat folds in the playback strip (#94)', () => {
  for (const size of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    test(`at ${size.width} px every beat shows its first line, and nothing scrolls, clips, or takes focus`, async ({
      crew,
    }) => {
      const { sam, board } = await longNameBattle(crew, size);
      let boardHeight: number | undefined;
      let folded = false;
      for (let beat = 0; beat < 12; beat += 1) {
        const state = await stripState(sam.page);
        if (state === null) throw new Error('The strip is missing.');
        boardHeight ??= state.board;
        expect(state.board, `the board's height at beat ${beat}`).toBe(boardHeight);
        expect(state.clipped, `a clipped line at beat ${beat}: ${state.lines.join(' / ')}`).toBe(false);
        expect(state.scrolls, `a scrolling strip at beat ${beat}`).toBe(false);
        expect(state.focusable, `a focusable strip at beat ${beat}`).toBe(0);
        expect(state.lines[0]).toBeTruthy();
        if (state.folded) {
          folded = true;
          // A beat that folds ends its visible lines with the count of the lines left out.
          expect(state.lines.at(-1)).toMatch(/^And \d+ more\.$/);
          await shot(sam.page, `strip-fold-${size.width}`);
        }
        if (/^Round 1 result/.test(state.lines[0] ?? '')) break;
        await board.getByRole('button', { name: 'Step forward' }).click();
      }
      // Four names this long don't fit one beat's lines in the narrow strip beside the controls at full width.
      if (size.width >= 640) expect(folded).toBe(true);
      await shot(sam.page, `strip-summary-${size.width}`);
    });
  }

  test('a resize that wraps the lines folds them again, and one that gives room unfolds them', async ({
    crew,
  }) => {
    // The widest phone view has four lines of text, and a line this long takes one of them.
    const wide = { width: 620, height: 844 };
    const { sam } = await longNameBattle(crew, wide);
    await stepToBeat(sam.page, /closes in/);
    const closing = async () =>
      (await stripState(sam.page))?.lines.filter((line) => /closes in/.test(line)).length;
    // The strip folds a frame after its size changes.
    const clipped = async () => (await stripState(sam.page))?.clipped;
    const folded = async () => (await stripState(sam.page))?.folded;
    await expect.poll(folded).toBe(false);
    await expect.poll(closing).toBe(3);
    // On a narrow phone each line wraps, and at full width the strip has two lines, so both fold.
    for (const size of [
      { width: 390, height: 844 },
      { width: 1440, height: 900 },
    ]) {
      await sam.page.setViewportSize(size);
      await expect.poll(folded).toBe(true);
      await expect.poll(clipped).toBe(false);
      expect(await closing()).toBeLessThan(3);
      expect((await stripState(sam.page))?.lines.at(-1)).toMatch(/^And \d+ more\.$/);
    }
    // Back at the first width, the strip has room again, and the lines unfold.
    await sam.page.setViewportSize(wide);
    await expect.poll(folded).toBe(false);
    await expect.poll(clipped).toBe(false);
    await expect.poll(closing).toBe(3);
  });

  test('a resize across 640 px while a round plays gives the phone board the height of the stage (#136)', async ({
    crew,
  }) => {
    const { sam, board } = await longNameBattle(crew, { width: 640, height: 900 });
    const height = async () => Math.round((await board.boundingBox())?.height ?? 0);
    await sam.page.setViewportSize({ width: 390, height: 844 });
    await expect(board.getByRole('button', { name: 'Map', exact: true })).toBeVisible();
    await expect.poll(height).toBeLessThan(844);
    const playing = await height();
    // At rest the board is as tall as it was while the round played.
    await sam.page.keyboard.press('Escape');
    await expect(board.getByRole('button', { name: 'Replay' })).toBeVisible();
    expect(await height()).toBe(playing);
  });

  for (const width of [640, 768, 900]) {
    test(`at ${width} px the strip's text keeps room beside the controls`, async ({ crew }) => {
      const { sam } = await longNameBattle(crew, { width, height: 900 });
      await stepToBeat(sam.page, /closes in/);
      const state = await stripState(sam.page);
      expect(state?.clipped).toBe(false);
      expect(state?.lines[0]).toMatch(/^Bartholomew Underhill-Smythe of Marches closes in/);
      const columnWidth = await sam.page.evaluate(
        () =>
          document
            .querySelector('[role="region"][aria-label^="Battle, round"] [class*="stripBody"]')
            ?.getBoundingClientRect().width ?? 0,
      );
      expect(columnWidth).toBeGreaterThanOrEqual(200);
      await shot(sam.page, `strip-${width}`);
    });
  }
});

test.describe('hide in shadows and back-stab', () => {
  test('a thief in the back rank is offered Hide, the one in front isn’t, and the hidden thief can back-stab next round', async ({
    crew,
  }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    // Two thieves: Tinks leads the march, and Wren walks behind Flarg.
    const setup = await setupTable({
      name: 'Two thieves',
      referee: ruth,
      players: [sam],
      party: [
        { owner: sam, name: 'Tinks', classId: 'thief', buy: ['leather', 'sword'] },
        { owner: sam, name: 'Flarg', classId: 'fighter' },
        { owner: sam, name: 'Wren', classId: 'thief', buy: ['leather', 'sword'] },
        { owner: sam, name: 'Clarence', classId: 'cleric' },
      ],
      seed: 1981,
      settings: { auto_resolve: true },
    });
    const tableId = setup.table.id;
    await enterDungeon(sam.client, tableId, 'priory');
    // The cloister walk is two abreast, so Tinks and Flarg form the front rank.
    await placeParty(ruth.client, tableId, { dungeon: 'priory', level: 1, x: 8, y: 12, facing: 'north' });
    let game = await send(ruth.client, tableId, {
      command_type: 'spawn_monsters',
      template_id: 'goblin',
      count_fixed: 2,
      distance_feet: 40,
    });
    if (game.mode === 'encounter') game = await send(sam.client, tableId, { command_type: 'engage_battle' });
    expect(game.mode).toBe('battle');
    const seat = (name: string): string => {
      const found = game.seats.find((candidate) => candidate.name === name);
      if (found === undefined) throw new Error(`Nobody named ${name} is in the party.`);
      return found.member_id;
    };
    await openTable(sam.page, setup.path);
    const board = battleBoard(sam.page);
    await expect(board).toBeVisible();

    const openChoices = async (name: string) => {
      const close = sam.page.getByRole('button', { name: /^Close .*'s actions$/ });
      if ((await close.count()) > 0) await close.first().click();
      await declarationRow(sam.page, name)
        .getByRole('button', { name: /^(Actions|Change)/ })
        .click();
      const composer = sam.page.getByRole('region', { name: `Declare for ${name}` });
      await expect(composer).toBeVisible();
      return composer;
    };
    const tabs = (composer: Locator, name: string) =>
      composer.getByRole('radiogroup', { name: `What ${name} does this round` });

    // Round 1: Tinks stands in the front rank, so her Hide tab says why she can't hide. Wren can.
    const tinks = await openChoices('Tinks');
    await tabs(tinks, 'Tinks').getByRole('radio', { name: 'Hide' }).click();
    const tinksHide = tinks.getByRole('button', { name: 'Hide in shadows' });
    await expect(tinksHide).toHaveAttribute('aria-disabled', 'true');
    await expect(tinksHide).toHaveAccessibleDescription('Tinks will be in the front rank this round.');
    const wren = await openChoices('Wren');
    await tabs(wren, 'Wren').getByRole('radio', { name: 'Hide' }).click();
    await expect(wren).toContainText('The referee rolls in secret.');
    // Nobody has hidden yet, so nobody is offered a back-stab.
    await tabs(wren, 'Wren').getByRole('radio', { name: 'Attack' }).click();
    await expect(wren.getByRole('checkbox', { name: /^Back-stab/ })).toHaveCount(0);
    await tabs(wren, 'Wren').getByRole('radio', { name: 'Hide' }).click();
    await declaring(sam.page, () => wren.getByRole('button', { name: 'Hide in shadows' }).click());
    await expect(declarationRow(sam.page, 'Wren')).toContainText('Hide in shadows');

    // The rest of the party holds, and the round resolves.
    const before = (await sam.client.getGame(tableId)).revision;
    for (const name of ['Tinks', 'Flarg', 'Clarence']) {
      await sam.client.declare(tableId, seat(name), { action: 'hold' });
    }
    game = await waitForGame(sam.client, tableId, (next) => next.revision > before, 'round 1 to resolve');
    expect(game.mode).toBe('battle');
    await expect(board.getByRole('heading', { name: 'Round 2' })).toBeVisible({ timeout: 30_000 });

    // Round 2: Wren is hiding, so her attack offers a back-stab, checked. Tinks's doesn't.
    const wrenAgain = await openChoices('Wren');
    await tabs(wrenAgain, 'Wren').getByRole('radio', { name: 'Attack' }).click();
    const backStab = wrenAgain.getByRole('checkbox', { name: /^Back-stab/ });
    await expect(backStab).toBeVisible();
    await expect(backStab).toBeChecked();
    await expect(wrenAgain).toContainText("Strike an enemy that hasn't noticed Wren.");
    const tinksAgain = await openChoices('Tinks');
    await tabs(tinksAgain, 'Tinks').getByRole('radio', { name: 'Attack' }).click();
    await expect(tinksAgain.getByRole('checkbox', { name: /^Back-stab/ })).toHaveCount(0);
    await tabs(tinksAgain, 'Tinks').getByRole('radio', { name: 'Hide' }).click();
    await expect(tinksAgain.getByRole('button', { name: 'Hide in shadows' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });
});

test.describe('choosing an action (R-7, R-8, R-9)', () => {
  test('a new browser offers only Actions in round 1, and round 2 offers last round’s Hold, after a reload too', async ({
    crew,
  }) => {
    const table = await combatTable(crew, { suggestActions: false });
    const { sam, ann, tableId, memberId } = table;
    await walkIntoGuardroom(sam.client, tableId);
    await send(sam.client, tableId, { command_type: 'engage_battle' });
    for (const actor of [sam, ann]) await openTable(actor.page, table.path);

    // Round 1: nothing is guessed, so every row offers only Actions.
    for (const [actor, name] of [
      [sam, 'Flarg'],
      [sam, 'Tinks'],
      [ann, 'Clarence'],
      [ann, 'Mazpar'],
    ] as const) {
      await expect(declarationRow(actor.page, name)).toContainText('Not declared');
      await expect(declarationRow(actor.page, name).getByRole('button')).toHaveText(['Actions']);
    }

    // Mazpar holds, and so does everyone else.
    const before = (await sam.client.getGame(tableId)).revision;
    await declareHold(ann.page, 'Mazpar');
    for (const name of ['Flarg', 'Tinks'])
      await sam.client.declare(tableId, memberId(name), { action: 'hold' });
    await ann.client.declare(tableId, memberId('Clarence'), { action: 'hold' });
    await waitForGame(sam.client, tableId, (next) => next.revision > before, 'round 1 to resolve');

    // Round 2: Mazpar's one button is last round's Hold, and nothing else is offered beside it.
    const offer = () => declarationRow(ann.page, 'Mazpar').getByRole('button', { name: 'Hold', exact: true });
    for (let pass = 0; pass < 2; pass += 1) {
      await expect(battleBoard(ann.page).getByRole('heading', { name: 'Round 2' })).toBeVisible({
        timeout: 30_000,
      });
      await expect(offer()).toBeVisible();
      await expect(offer()).toHaveAccessibleDescription("Declare last round's action again for Mazpar");
      await expect(declarationRow(ann.page, 'Mazpar').getByRole('button')).toHaveCount(2);
      if (pass === 0) await ann.page.reload();
    }
    await declaring(ann.page, () => offer().click());
    await expect(declarationRow(sam.page, 'Mazpar')).toContainText('Declared: Hold');
  });

  test('with suggestions off, a character who closed in to melee is offered only Actions, not the close again', async ({
    crew,
  }) => {
    const table = await combatTable(crew, { suggestActions: false, seed: 5 });
    const { sam, ann, tableId, memberId } = table;
    const game = await meetGoblinsUpTheCorridor(table);
    await send(sam.client, tableId, { command_type: 'engage_battle' });
    await openTable(sam.page, table.path);

    // Flarg closes in and doesn't attack, and the goblins come the rest of the way.
    const goblins = game.view.encounter?.groups[0]?.id ?? '';
    const before = (await sam.client.getGame(tableId)).revision;
    await sam.client.declare(tableId, memberId('Flarg'), {
      action: 'move',
      move: 'close',
      target_group_id: goblins,
    });
    await sam.client.declare(tableId, memberId('Tinks'), { action: 'hold' });
    for (const name of ['Clarence', 'Mazpar'])
      await ann.client.declare(tableId, memberId(name), { action: 'hold' });
    await waitForGame(sam.client, tableId, (next) => next.revision > before, 'round 1 to resolve');
    await expect(battleBoard(sam.page).getByRole('heading', { name: 'Round 2' })).toBeVisible({
      timeout: 30_000,
    });

    // Tinks's repeated hold shows that the offers have arrived, and Flarg's row has none.
    await expect(
      declarationRow(sam.page, 'Tinks').getByRole('button', { name: 'Hold', exact: true }),
    ).toBeVisible();
    await expect(declarationRow(sam.page, 'Flarg').getByRole('button')).toHaveText(['Actions']);
    const bar = sam.page.getByRole('toolbar', { name: 'Party actions' });
    await expect(bar.getByRole('button', { name: /^Actions for Flarg/ })).toBeVisible();
  });

  test('with suggestions on, one vocabulary says who closes in and attacks and who only closes in', async ({
    crew,
  }) => {
    const table = await combatTable(crew, { seed: 5 });
    const { sam, tableId } = table;
    await meetGoblinsUpTheCorridor(table);
    await send(sam.client, tableId, { command_type: 'engage_battle' });
    await openTable(sam.page, table.path);

    // Tinks reaches the goblins this round, so her suggestion moves and attacks.
    await expect(
      declarationRow(sam.page, 'Tinks').getByRole('button', {
        name: 'Close in and attack the goblins with a sword',
      }),
    ).toBeVisible();
    // Chainmail slows Flarg, so bxapi refuses his close and attack, and his close in says why.
    const flarg = declarationRow(sam.page, 'Flarg').getByRole('button', { name: 'Close in on the goblins' });
    await expect(flarg).toBeVisible();
    await expect(flarg).toHaveAccessibleDescription(/too far to attack in melee/);
    await expect(battleBoard(sam.page)).not.toContainText(', closing in');
  });

  test('a thief in a wide front rank sees why she can’t hide, and can once Flarg’s close moves the line', async ({
    crew,
  }) => {
    const table = await combatTable(crew, { suggestActions: false });
    const { sam, tableId, memberId } = table;
    const game = await walkIntoGuardroom(sam.client, tableId);
    await send(sam.client, tableId, { command_type: 'engage_battle' });
    await openTable(sam.page, table.path);

    // The guardroom is six abreast, so the track draws all four members in one front rank column.
    const track = battleBoard(sam.page).getByRole('figure', { name: /^Battlefield/ });
    for (const name of ['Flarg', 'Tinks', 'Clarence', 'Mazpar'])
      await expect(track).toContainText(`${name}, front rank`);
    await expect(track).toContainText('Front rank');
    await expect(track).not.toContainText('Behind');

    // Before anyone declares, Tinks has a Hide tab, and bxapi says why she can't hide.
    await declarationRow(sam.page, 'Tinks').getByRole('button', { name: 'Actions' }).click();
    const composer = sam.page.getByRole('region', { name: 'Declare for Tinks' });
    const hideTab = composer
      .getByRole('radiogroup', { name: 'What Tinks does this round' })
      .getByRole('radio', { name: 'Hide' });
    await hideTab.click();
    const hide = composer.getByRole('button', { name: 'Hide in shadows' });
    await expect(hide).toHaveAttribute('aria-disabled', 'true');
    await expect(hide).toHaveAccessibleDescription('Tinks will be in the front rank this round.');

    // Flarg's planned close puts him ahead of her, so she can hide, and the tab stays where it was.
    const goblins = game.view.encounter?.groups[0]?.id ?? '';
    await sam.client.declare(tableId, memberId('Flarg'), {
      action: 'move',
      move: 'close',
      target_group_id: goblins,
    });
    await expect(hide).not.toHaveAttribute('aria-disabled', 'true');
    await expect(hideTab).toBeChecked();
  });

  test('the labels under an advanced front rank and the ranks behind it never cover one another (A-21, K-6)', async ({
    crew,
  }) => {
    // The goblins wait 30 feet up the corridor, so the members who close in stop short of them.
    const table = await combatTable(crew, { suggestActions: false, seed: 5 });
    const { sam, tableId, memberId } = table;
    const game = await meetGoblinsUpTheCorridor(table);
    await send(sam.client, tableId, { command_type: 'engage_battle' });
    await openTable(sam.page, table.path);
    const board = battleBoard(sam.page);
    await expect(board).toBeVisible();

    // Flarg and Tinks close in, and the others hold, so the front rank stands 5 feet past the party line.
    const goblins = game.view.encounter?.groups[0]?.id ?? '';
    const before = (await sam.client.getGame(tableId)).revision;
    for (const name of ['Flarg', 'Tinks'])
      await sam.client.declare(tableId, memberId(name), {
        action: 'move',
        move: 'close',
        target_group_id: goblins,
      });
    for (const name of ['Clarence', 'Mazpar'])
      await table.ann.client.declare(tableId, memberId(name), { action: 'hold' });
    await waitForGame(sam.client, tableId, (next) => next.revision > before, 'round 1 to resolve');
    await expect(board.getByText('Round 1 result')).toBeVisible({ timeout: 30_000 });

    const track = board.getByRole('figure', { name: /^Battlefield/ });
    await expect(track).toContainText('Flarg, front rank');
    await expect(track).not.toContainText('Clarence, front rank');
    await expect(track.getByText('Front rank', { exact: true })).toBeVisible();
    // The ranks behind stay at the line with a label of their own (spec 217, K-6). The party line's label stands
    // beside the others only where the row has room for it, and no label covers another (A-21).
    await expect(track.getByText('Rank 2', { exact: true })).toBeVisible();
    const boxes = [];
    for (const text of ['Front rank', 'Rank 2', 'Party line']) {
      const label = track.getByText(text, { exact: true });
      if ((await label.count()) === 0) continue;
      const box = await label.boundingBox();
      if (box) boxes.push(box);
    }
    for (const [i, a] of boxes.entries())
      for (const b of boxes.slice(i + 1)) expect(a.x + a.width <= b.x || b.x + b.width <= a.x).toBe(true);
    await shot(sam.page, 'party-line-advanced');
  });
});

test.describe('the label row under the track (spec 217, D-1 and D-2)', () => {
  /** The gaps, in pixels, between each pair of neighbouring labels the row shows. */
  const labelGaps = async (track: Locator) => {
    const boxes: Array<{ text: string; x: number; width: number }> = [];
    for (const label of await track.locator('[class*="_labels_"] > span').all()) {
      const box = await label.boundingBox();
      if (box && box.width > 0) boxes.push({ text: (await label.innerText()).trim(), ...box });
    }
    boxes.sort((a, b) => a.x - b.x);
    return boxes.slice(1).map((box, index) => {
      const before = boxes[index];
      return {
        pair: `${before?.text} | ${box.text}`,
        gap: box.x - ((before?.x ?? 0) + (before?.width ?? 0)),
      };
    });
  };

  /** A party of `names` in the priory, `spot` on its first level, facing goblins 40 feet off, at 390 px. */
  const labelsBattle = async (
    crew: Crew,
    names: readonly string[],
    spot: { x: number; y: number },
    columns?: number,
    autoResolve = true,
  ) => {
    const ruth = await crew.person('Ruth', { playbackSpeed: 'fastest', startPaused: false });
    const sam = await crew.person('Sam', {
      playbackSpeed: 'fastest',
      startPaused: false,
      pageCollapsed: true,
    });
    const classes = [
      'fighter',
      'thief',
      'cleric',
      'magic_user',
      'fighter',
      'dwarf',
      'fighter',
      'thief',
    ] as const;
    const setup = await setupTable({
      name: 'Labels',
      referee: ruth,
      players: [sam],
      party: names.map((name, index) => ({ owner: sam, name, classId: classes[index] ?? 'fighter' })),
      seed: 7,
      settings: { auto_resolve: autoResolve },
    });
    const tableId = setup.table.id;
    await enterDungeon(sam.client, tableId, 'priory');
    if (columns !== undefined)
      await send(sam.client, tableId, { command_type: 'set_party_columns', columns });
    await placeParty(ruth.client, tableId, { dungeon: 'priory', level: 1, ...spot, facing: 'north' });
    let game = await send(ruth.client, tableId, {
      command_type: 'spawn_monsters',
      template_id: 'goblin',
      count_fixed: 4,
      distance_feet: 40,
    });
    if (game.mode === 'encounter') game = await send(sam.client, tableId, { command_type: 'engage_battle' });
    expect(game.mode).toBe('battle');
    await sam.page.setViewportSize({ width: 390, height: 844 });
    await openTable(sam.page, setup.path);
    return { sam, tableId, game, track: battleBoard(sam.page).getByRole('figure', { name: /^Battlefield/ }) };
  };

  /** Every pair of neighbouring labels keeps at least 8 px at 1440, 640, and 390 px (ruling 1). */
  const expectGapsAtEveryWidth = async (page: Page, track: Locator, name: string) => {
    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 640, height: 900 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(viewport);
      await expect(track.getByText('Front rank', { exact: true })).toBeVisible();
      // The label row places "Party line" after it measures the others, so wait for it to settle.
      await expect
        .poll(async () => Math.min(...(await labelGaps(track)).map((g) => g.gap)), { message: name })
        .toBeGreaterThanOrEqual(8);
      for (const { pair, gap } of await labelGaps(track))
        expect(gap, `${pair} at ${viewport.width}`).toBeGreaterThanOrEqual(8);
      await shot(page, `labels-${name}-${viewport.width}`);
    }
  };

  test('in a room, "Party line" keeps its distance from "Rank 2" when Flarg closes in alone', async ({
    crew,
  }) => {
    const { sam, tableId, game, track } = await labelsBattle(
      crew,
      ['Flarg', 'Tinks', 'Clarence', 'Mazpar', 'Huge', 'Doke'],
      { x: 3, y: 11 },
    );
    const goblins = game.view.encounter?.groups[0]?.id ?? '';
    const before = game.revision;
    for (const seat of game.seats)
      await sam.client.declare(
        tableId,
        seat.member_id,
        seat.name === 'Flarg'
          ? { action: 'move', move: 'close', target_group_id: goblins }
          : { action: 'hold' },
      );
    await waitForGame(sam.client, tableId, (next) => next.revision > before, 'round 1 to resolve');
    await expect(battleBoard(sam.page).getByText('Round 1 result')).toBeVisible({ timeout: 30_000 });
    await expect(track).toContainText('Flarg, front rank');
    await expect(track.getByText('Rank 2', { exact: true })).toBeVisible();
    // Every pair of labels keeps at least --space-2 (8 px) between them. Before the fix, "Rank 2" ran 1 px into
    // "Party line".
    const gaps = await labelGaps(track);
    expect(gaps.map((g) => g.pair)).toContain('Rank 2 | Party line');
    for (const { pair, gap } of gaps) expect(gap, pair).toBeGreaterThanOrEqual(8);
    await shot(sam.page, 'labels-room-390');
  });

  test('a count of the ranks that don’t fit is labelled with the range alone, and named in full', async ({
    crew,
  }) => {
    const { sam, track } = await labelsBattle(
      crew,
      ['Flarg', 'Tinks', 'Clarence', 'Mazpar', 'Huge', 'Doke', 'Osric', 'Wren'],
      { x: 8, y: 12 },
      1,
    );
    await expect(track.getByText('3 to 8', { exact: true })).toBeVisible();
    await expect(
      track.getByText(/^Ranks 3 to 8: Clarence, Mazpar, Huge, Doke, Osric, and Wren$/),
    ).toHaveCount(1);
    // Ruling 1: the band reads "Front rank", and each later rank its number alone.
    const gaps = await labelGaps(track);
    expect(gaps.map((g) => g.pair)).toContain('3 to 8 | 2');
    expect(gaps.map((g) => g.pair)).toContain('2 | Front rank');
    await expectGapsAtEveryWidth(sam.page, track, 'width1');
    // At 1320 px two ranks are left over, and their count is named with "and", as its label reads (N-6).
    await sam.page.setViewportSize({ width: 1320, height: 900 });
    await expect(track.getByText('7 and 8', { exact: true })).toBeVisible();
    await expect(track.getByText(/^Ranks 7 and 8: Osric and Wren$/)).toHaveCount(1);
  });

  test('six in a corridor two abreast keep 8 px between their labels at every width', async ({ crew }) => {
    const { sam, track } = await labelsBattle(
      crew,
      ['Flarg', 'Tinks', 'Clarence', 'Mazpar', 'Huge', 'Doke'],
      { x: 8, y: 12 },
    );
    await expect(track.getByText('3', { exact: true })).toBeVisible();
    await expectGapsAtEveryWidth(sam.page, track, 'corridor');
  });

  // In the room the party stands against the refectory's south wall, so the room reaches the goblins' 40 feet. The
  // game caps a spawn's distance at the room's extent from the party, which from the middle of the room is 30 feet.
  for (const [place, spot] of [
    ['corridor', { x: 8, y: 12 }],
    ['room', { x: 3, y: 13 }],
  ] as const) {
    test(`at 390 px no planned mark comes within 4 px of a standing token or the band in a ${place} (ruling 2)`, async ({
      crew,
    }) => {
      const { sam, tableId, game, track } = await labelsBattle(
        crew,
        ['Flarg', 'Tinks', 'Clarence', 'Mazpar', 'Huge', 'Doke'],
        spot,
        undefined,
        false,
      );
      const goblins = game.view.encounter?.groups[0]?.id ?? '';
      for (const seat of game.seats)
        await sam.client.declare(tableId, seat.member_id, {
          action: 'move',
          move: 'close',
          target_group_id: goblins,
        });
      // The planned stacks join behind Mazpar, and the standing ranks leave room for one count alone.
      const chip = track.getByTitle('Planned: Mazpar, Tinks, Flarg, Clarence, Huge, and Doke');
      await expect(chip).toBeVisible();
      await expect(chip).toHaveText(/\+6$/);
      const boxes = async (selector: string) =>
        (await Promise.all((await track.locator(selector).all()).map((el) => el.boundingBox()))).filter(
          (box): box is NonNullable<typeof box> => box !== null,
        );
      const planned = await boxes('[class*="_planned_"]');
      const standing = [
        ...(await boxes('[class*="_band_"]')),
        ...(await boxes('[class*="_member_"]:not([class*="_planned_"])')),
      ];
      expect(planned.length).toBeGreaterThan(0);
      expect(standing.length).toBeGreaterThan(0);
      for (const mark of planned)
        for (const box of standing) {
          const apart =
            mark.x >= box.x + box.width + 4 ||
            box.x >= mark.x + mark.width + 4 ||
            mark.y >= box.y + box.height + 4 ||
            box.y >= mark.y + mark.height + 4;
          expect(apart, `a planned mark at ${mark.x},${mark.y} and a token at ${box.x},${box.y}`).toBe(true);
        }
      await shot(sam.page, `planned-${place}-390`);
    });
  }

  test('at 640 px with six in a room the board shows every row whole, and keeps its height (N-3)', async ({
    crew,
  }) => {
    const { sam } = await labelsBattle(
      crew,
      ['Flarg', 'Tinks', 'Clarence', 'Mazpar', 'Huge', 'Doke'],
      { x: 3, y: 11 },
      undefined,
      false,
    );
    await sam.page.setViewportSize({ width: 640, height: 900 });
    await sam.page.reload();
    const board = battleBoard(sam.page);
    const list = board.getByRole('list', { name: 'Actions this round' });
    await expect(list.getByRole('listitem')).toHaveCount(6);
    // The list doesn't scroll. The board does.
    expect(await list.evaluate((node) => node.scrollHeight - node.clientHeight)).toBeLessThanOrEqual(0);
    const height = (await board.boundingBox())?.height;
    // Doke's composer changes nothing about the board's size, and opens whole between the header and the footer.
    const doke = list.getByRole('listitem').filter({ hasText: /^Doke/ });
    await doke.getByRole('button', { name: 'Actions' }).click();
    await expect(sam.page.getByRole('region', { name: 'Declare for Doke' })).toBeVisible();
    expect((await board.boundingBox())?.height).toBe(height);
    await expect
      .poll(async () => {
        const [row, head, foot] = await Promise.all(
          [doke, board.locator('> header'), board.locator('> footer')].map((part) => part.boundingBox()),
        );
        if (!row || !head || !foot) return false;
        return row.y >= head.y + head.height - 1 && row.y + row.height <= foot.y + 1;
      })
      .toBe(true);
    await shot(sam.page, 'list-640-room');
  });
});

test('with a large party the board scrolls as one, and its footer stays in view', async ({ crew }) => {
  const ruth = await crew.person('Ruth');
  const sam = await crew.person('Sam');
  const ann = await crew.person('Ann');
  const names = ['Flarg', 'Tinks', 'Clarence', 'Mazpar', 'Huge', 'Doke', 'Wren', 'Osric'];
  const setup = await setupTable({
    name: 'Eight at the table',
    referee: ruth,
    players: [sam, ann],
    party: names.map((name, index) => ({ owner: index < 4 ? sam : ann, name, classId: 'fighter' })),
    seed: 5,
    settings: { auto_resolve: true },
  });
  await enterDungeon(sam.client, setup.table.id, 'priory');
  await meetGoblinsUpTheCorridor({ ruth, tableId: setup.table.id });
  await send(sam.client, setup.table.id, { command_type: 'engage_battle' });
  await sam.page.setViewportSize({ width: 1440, height: 800 });
  await openTable(sam.page, setup.path);
  const board = battleBoard(sam.page);
  const list = board.getByRole('list', { name: 'Actions this round' });
  await expect(list.getByRole('listitem')).toHaveCount(8);
  const footer = board.getByRole('contentinfo').or(board.locator('footer')).first();
  const footerInView = async () => {
    const [outer, inner] = [await board.boundingBox(), await footer.boundingBox()];
    if (!outer || !inner) return false;
    return inner.y >= outer.y && inner.y + inner.height <= outer.y + outer.height + 1;
  };
  expect(await list.evaluate((node) => node.scrollHeight - node.clientHeight)).toBeLessThanOrEqual(0);
  expect(await footerInView()).toBe(true);
  // One turn of the wheel over the list scrolls the board, and brings the last row above the footer.
  await list.hover();
  await sam.page.mouse.wheel(0, 2000);
  await expect
    .poll(async () => {
      const [last, foot] = [
        await list.getByRole('listitem').last().boundingBox(),
        await footer.boundingBox(),
      ];
      return last !== null && foot !== null && last.y + last.height <= foot.y + 1;
    })
    .toBe(true);
  expect(await footerInView()).toBe(true);
});

test('a round plays with the whole track and strip in view, however far down the board was scrolled', async ({
  crew,
}) => {
  const ruth = await crew.person('Ruth');
  const sam = await crew.person('Sam', { startPaused: true, playbackSpeed: 'normal', suggestActions: false });
  const names = ['Flarg', 'Tinks', 'Clarence', 'Mazpar', 'Huge', 'Doke', 'Wren'];
  const setup = await setupTable({
    name: 'Seven at the table',
    referee: ruth,
    players: [sam],
    party: names.map((name) => ({ owner: sam, name, classId: 'fighter' })),
    seed: 5,
    settings: { auto_resolve: true },
  });
  const tableId = setup.table.id;
  await enterDungeon(sam.client, tableId, 'priory');
  const game = await meetGoblinsUpTheCorridor({ ruth, tableId });
  await send(sam.client, tableId, { command_type: 'engage_battle' });
  const { page } = sam;
  await page.setViewportSize({ width: 1440, height: 700 });
  await openTable(page, setup.path);
  const board = battleBoard(page);
  const inView = async () => {
    const strip = board.locator('[class*="_stripSlot_"]');
    const parts = [board.getByRole('figure', { name: /^Battlefield/ }), strip, board.locator('> header')];
    const [track, slot, head] = await Promise.all(parts.map((part) => part.boundingBox()));
    const outer = await board.boundingBox();
    if (!track || !slot || !head || !outer) return false;
    return track.y >= head.y + head.height - 1 && slot.y + slot.height <= outer.y + outer.height;
  };
  const scrollDown = async (by: number) => {
    await board.getByRole('list', { name: 'Actions this round' }).hover();
    await page.mouse.wheel(0, by);
    await expect.poll(inView).toBe(false);
  };
  const holds = async (names: readonly string[]) => {
    for (const name of names)
      await sam.client.declare(tableId, game.seats.find((seat) => seat.name === name)?.member_id ?? '', {
        action: 'hold',
      });
  };

  // The browser plays only a round that resolves while the board is open.
  await expect(board.getByRole('heading', { name: 'Round 1' })).toBeVisible();
  // Round 1 resolves first, because only then does the board have a strip and more than it can show at once.
  await holds(names);
  await expect(board.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await board.getByRole('button', { name: 'Skip' }).click();
  await expect(board.getByRole('heading', { name: 'Round 2' })).toBeVisible();

  // The last action is declared on the last row, with the board scrolled to its end.
  await holds(names.slice(0, -1));
  await expect(declarationRow(page, 'Huge')).toContainText('Declared');
  await scrollDown(2000);
  await declarationRow(page, 'Wren').getByRole('button', { name: 'Hold', exact: true }).click();
  await expect(board.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await expect.poll(inView).toBe(true);
  // The footer's background covers the rows that pass under it while its text is dim.
  expect(await board.locator('> footer').evaluate((node) => getComputedStyle(node).opacity)).toBe('1');
  await shot(page, 'round-plays-seven-1440');
  await board.getByRole('button', { name: 'Skip' }).click();
  await expect(board.getByRole('heading', { name: 'Round 3' })).toBeVisible();
  expect(await inView()).toBe(true);

  // One notch of the wheel leaves Replay on screen and hides the top of the track.
  await scrollDown(100);
  await board.getByRole('button', { name: 'Replay' }).click();
  await expect(board.getByRole('button', { name: 'Skip' })).toBeVisible();
  await expect.poll(inView).toBe(true);
});

test.describe('each round starts paused (#87)', () => {
  test('a new round stops on its first beat with Play, K plays it, and turning the setting off lasts', async ({
    crew,
  }) => {
    // Everyone chose Start each round paused.
    const table = await combatTable(crew, { playbackSpeed: 'fastest', startPaused: true });
    const { sam, ann, tableId, memberId } = table;
    await walkIntoGuardroom(sam.client, tableId);
    await send(sam.client, tableId, { command_type: 'engage_battle' });
    await openTable(sam.page, table.path);
    const board = battleBoard(sam.page);
    await expect(board.getByRole('heading', { name: 'Round 1' })).toBeVisible();
    const holdAll = async () => {
      for (const name of ['Flarg', 'Tinks'])
        await sam.client.declare(tableId, memberId(name), { action: 'hold' });
      for (const name of ['Clarence', 'Mazpar'])
        await ann.client.declare(tableId, memberId(name), { action: 'hold' });
    };

    await holdAll();
    await expect(board.getByText('Round 1 begins.')).toBeVisible({ timeout: 30_000 });
    await expect(board.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
    await expect(board.getByText('Paused', { exact: true })).toHaveCount(0);
    await expect(board.getByText(/^1\/\d+$/)).toBeVisible();
    // It waits on the first beat until Sam plays it.
    await sam.page.waitForTimeout(2000);
    await expect(board.getByText('Round 1 begins.')).toBeVisible();
    await sam.page.keyboard.press('k');
    await expect(board.getByText('Round 1 result')).toBeVisible({ timeout: 30_000 });

    // Round 2 starts paused too.
    await holdAll();
    await expect(board.getByText('Round 2 begins.')).toBeVisible({ timeout: 30_000 });
    await expect(board.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
    await board.getByRole('button', { name: 'Playback speed: Very fast' }).click();
    const items = sam.page.getByRole('menuitemcheckbox');
    await expect(items).toHaveText([
      'Very slow',
      'Slow',
      'Normal',
      'Fast',
      'Very fast',
      'Start each round paused',
    ]);
    await sam.page.getByRole('menuitemcheckbox', { name: 'Start each round paused' }).click();
    await shot(sam.page, 'start-paused-menu');
    await board.getByRole('button', { name: 'Skip' }).click();

    // After a reload, the next round plays by itself.
    await sam.page.reload();
    await expect(board.getByRole('heading', { name: 'Round 3' })).toBeVisible({ timeout: 30_000 });
    await holdAll();
    await expect(board.getByRole('button', { name: 'Pause', exact: true })).toBeVisible({ timeout: 30_000 });
  });
});

test.describe('the end of a battle (#86)', () => {
  test('the screen stays in the battle until each viewer’s playback of the last round ends, then the summary takes the board’s place', async ({
    crew,
  }) => {
    // Everyone's rounds start paused, so the last round waits on its first beat for each viewer.
    const table = await combatTable(crew, { playbackSpeed: 'fastest', startPaused: true });
    const { sam, ann, ruth, tableId } = table;
    await walkIntoGuardroom(sam.client, tableId);
    await send(sam.client, tableId, { command_type: 'engage_battle' });
    for (const actor of [sam, ann, ruth]) await openTable(actor.page, table.path);
    const board = battleBoard(sam.page);
    await expect(board).toBeVisible();
    const width = Math.round((await board.boundingBox())?.width ?? 0);

    // A second tab of Sam's plays each round by itself, as a browser with the setting off does.
    const second = await sam.context.newPage();
    await second.addInitScript(() =>
      localStorage.setItem(
        'bxvtt.preferences',
        JSON.stringify({ playbackSpeed: 'fastest', startPaused: false }),
      ),
    );
    await openTable(second, table.path);

    const game = await fightThroughSdk(table);
    expect(game.mode).toBe('exploring');

    // Sam is paused on the last round's first beat: the screen still shows the battle.
    await expect(board.getByRole('button', { name: 'Play', exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(sam.page.getByRole('banner').getByText('Exploring', { exact: true })).toHaveCount(0);
    await expect(sam.page.getByRole('region', { name: /are beaten$/ })).toHaveCount(0);
    await expect(board.getByText('Fight over')).toHaveCount(0);
    expect(Math.round((await board.boundingBox())?.width ?? 0)).toBe(width);
    const bar = sam.page.getByRole('toolbar', { name: 'Party actions' });
    await expect(bar.getByRole('button', { name: /^Skip playback/ })).toBeVisible();
    await expect(bar.getByRole('button', { name: /^Search/ })).toHaveCount(0);
    await expect(sam.page.getByText('Dropped goods lie here.')).toHaveCount(0);
    await shot(sam.page, 'battle-end-held');

    // Sam's second tab didn't wait for him: its playback ended, and it shows the summary.
    const secondSummary = second.getByRole('region', { name: 'The goblins are beaten' });
    await expect(secondSummary).toBeVisible({ timeout: 30_000 });
    // The summary moved focus to what to do next, which is to take what the goblins left.
    await expect(secondSummary.getByRole('button', { name: /^(Pick up|Take)/ }).first()).toBeFocused();
    await expect(second.getByRole('tooltip')).toHaveCount(0);
    await second.close();

    // Ann reloads during the last round and sees the summary at rest, with the round ready to replay.
    await ann.page.reload();
    const annSummary = ann.page.getByRole('region', { name: 'The goblins are beaten' });
    await expect(annSummary).toBeVisible({ timeout: 30_000 });
    await expect(annSummary.getByRole('button', { name: 'Replay last round' })).toBeVisible();
    await expect(annSummary.getByRole('button', { name: 'Pause', exact: true })).toHaveCount(0);

    // Ruth skips with the action bar's Skip playback, and focus moves to what to do next (E-19).
    const ruthBar = ruth.page.getByRole('toolbar', { name: 'Party actions' });
    await ruthBar.getByRole('button', { name: /^Skip playback/ }).click({ timeout: 30_000 });
    await expect(
      ruth.page
        .getByRole('region', { name: 'The goblins are beaten' })
        .getByRole('button', { name: /^(Pick up|Take)/ })
        .first(),
    ).toBeFocused();

    // Sam skips with Esc. The summary takes the board's place at the board's width and stays, and focus, which
    // was on the page, moves to what the goblins left.
    await sam.page.keyboard.press('Escape');
    const summary = sam.page.getByRole('region', { name: 'The goblins are beaten' });
    await expect(summary).toBeVisible();
    await expect(summary.getByRole('button', { name: /^(Pick up|Take)/ }).first()).toBeFocused();
    await expect(battleBoard(sam.page)).toHaveCount(0);
    await expect(sam.page.getByRole('banner').getByText('Exploring', { exact: true })).toBeVisible();
    expect(Math.round((await summary.boundingBox())?.width ?? 0)).toBe(width);
    await expect(summary.getByRole('figure', { name: /^Battlefield/ })).toBeVisible();
    await expect(summary.getByRole('term').filter({ hasText: 'Defeated' })).toBeVisible();
    await expect(summary.getByText('Dropped goods lie here.')).toBeVisible();
    // The pick up row lists the coins, so the facts don't list them again.
    await expect(summary.getByRole('term').filter({ hasText: 'Left behind' })).toHaveCount(0);
    await sam.page.waitForTimeout(500);
    await expect(summary).toBeVisible();
    await shot(sam.page, 'battle-end-summary');
    // A second, fresh Esc closes it.
    await sam.page.keyboard.press('Escape');
    await expect(summary).toHaveCount(0);
  });
});

test.describe('the phone battle view', () => {
  for (const [size, party] of [
    [{ width: 390, height: 844 }, 6],
    [{ width: 375, height: 667 }, 8],
  ] as const) {
    test(`fills the screen at ${size.width} by ${size.height} with ${party} members, and Map shows the map until Back to the battle`, async ({
      crew,
    }) => {
      const ruth = await crew.person('Ruth');
      const sam = await crew.person('Sam', { startPaused: true });
      const members = [
        { owner: sam, name: 'Flarg', classId: 'fighter' as const },
        { owner: sam, name: 'Huge', classId: 'halfling' as const },
        { owner: sam, name: 'Clarence', classId: 'cleric' as const },
        { owner: sam, name: 'Tinks', classId: 'thief' as const, buy: ['leather', 'sword'] },
        { owner: sam, name: 'Doke', classId: 'dwarf' as const },
        { owner: sam, name: 'Mazpar', classId: 'magic_user' as const, buy: ['dagger'] },
        { owner: sam, name: 'Elowen', classId: 'elf' as const },
        { owner: sam, name: 'Brand', classId: 'fighter' as const },
      ].slice(0, party);
      const setup = await setupTable({
        name: 'Phone',
        referee: ruth,
        players: [sam],
        party: members,
        seed: 1981,
        settings: { auto_resolve: true },
      });
      const tableId = setup.table.id;
      await enterDungeon(sam.client, tableId, 'priory');
      let game = await send(ruth.client, tableId, {
        command_type: 'spawn_monsters',
        template_id: 'skeleton',
        count_fixed: 4,
        distance_feet: 30,
      });
      if (game.mode === 'encounter')
        game = await send(sam.client, tableId, { command_type: 'engage_battle' });
      expect(game.mode).toBe('battle');

      await sam.page.setViewportSize(size);
      await openTable(sam.page, setup.path);
      const board = battleBoard(sam.page);
      await expect(board).toBeVisible();
      // The battle fills the stage at full width, with no tool rail and no Collapse.
      const box = await board.boundingBox();
      expect(Math.round(box?.width ?? 0)).toBe(size.width);
      await expect(sam.page.getByRole('toolbar', { name: 'Map tools' })).toHaveCount(0);
      await expect(board.getByRole('button', { name: /Collapse/ })).toHaveCount(0);
      // Nothing runs past the right edge: each row's Actions shows in full.
      expect(await board.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      for (const button of await board.getByRole('button', { name: /^Actions for / }).all()) {
        const right = (await button.boundingBox())?.x ?? 0;
        expect(right + ((await button.boundingBox())?.width ?? 0)).toBeLessThanOrEqual(size.width);
      }
      await shot(sam.page, `phone-${party}-${size.width}`);

      // A round resolves: the track and the strip show together.
      const before = game.revision;
      for (const seat of game.seats) await sam.client.declare(tableId, seat.member_id, { action: 'hold' });
      await waitForGame(sam.client, tableId, (next) => next.revision > before, 'round 1 to resolve');
      const play = board.getByRole('button', { name: 'Play', exact: true });
      await expect(play).toBeVisible({ timeout: 30_000 });
      const strip = await play.boundingBox();
      expect((strip?.y ?? 0) + (strip?.height ?? 0)).toBeLessThanOrEqual(size.height);
      await expect(board.getByRole('figure', { name: /^Battlefield/ })).toBeInViewport();
      await shot(sam.page, `phone-${party}-${size.width}-playing`);

      // Map hides the battle and shows the map, and Back to the battle returns to it.
      await board.getByRole('button', { name: 'Map', exact: true }).click();
      await expect(board).toBeHidden();
      const back = sam.page.getByRole('button', { name: /^Back to the battle/ });
      await expect(back).toBeVisible();
      // Focus moves with the player: to Back to the battle, and then back to Map.
      await expect(back).toBeFocused();
      await expect(sam.page.getByRole('toolbar', { name: 'Map tools' })).toBeVisible();
      await back.click();
      await expect(board).toBeVisible();
      await expect(board.getByRole('button', { name: 'Map', exact: true })).toBeFocused();
      await expect(board.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
    });
  }
});

/** The battle board, or the summary that takes its place, in one animation frame. */
interface FrameSample {
  /** Which panel is on screen: the battle board, the fight's summary, or neither. */
  panel: 'board' | 'summary' | 'none';
  top: number;
  height: number;
  width: number;
  /** Whether a beat is on screen, playing or paused: the strip shows Play or Pause. */
  playing: boolean;
  /** The height of each of the panel's children, for the report when a check fails. */
  parts: string;
}

/** Records the battle board, or the summary after it, in every animation frame from now on. */
async function recordFrames(page: Page): Promise<void> {
  await page.evaluate(() => {
    const samples: FrameSample[] = [];
    (window as unknown as { panelFrames: FrameSample[] }).panelFrames = samples;
    const tick = () => {
      const regions = [...document.querySelectorAll('[role="region"]')];
      const board = regions.find((r) => r.getAttribute('aria-label')?.startsWith('Battle, round'));
      const summary = regions.find((r) =>
        /are (beaten|driven off)$/.test(r.getAttribute('aria-label') ?? ''),
      );
      const panel = board ?? summary;
      if (panel === undefined) {
        samples.push({ panel: 'none', top: 0, height: 0, width: 0, playing: false, parts: '' });
      } else {
        const box = panel.getBoundingClientRect();
        const parts = [...panel.children]
          .map(
            (child) => `${child.tagName.toLowerCase()}:${Math.round(child.getBoundingClientRect().height)}`,
          )
          .join(' ');
        samples.push({
          panel: board ? 'board' : 'summary',
          top: box.top,
          height: box.height,
          width: box.width,
          playing: panel.querySelector('button[aria-keyshortcuts="K"]') !== null,
          parts,
        });
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

/** Opens a member's composer and closes it again, waiting for each. */
async function openAndCloseComposer(page: Page, name: string): Promise<void> {
  await declarationRow(page, name).getByRole('button', { name: 'Actions' }).click();
  const composer = page.getByRole('region', { name: `Declare for ${name}` });
  await expect(composer).toBeVisible();
  await page.waitForTimeout(300);
  await page.getByRole('button', { name: `Close ${name}'s actions` }).click();
  await expect(composer).toHaveCount(0);
}

/** The largest difference between two values in a list, or 0 for an empty list. */
function spread(values: readonly number[]): number {
  return values.length === 0 ? 0 : Math.max(...values) - Math.min(...values);
}

test.describe('the board keeps one place and size through a whole battle (R-4)', () => {
  for (const seed of [1981, 7]) {
    for (const size of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
    ]) {
      for (const startPaused of [true, false]) {
        test(`seed ${seed} at ${size.width} px, ${startPaused ? 'each round paused at its start' : 'each round playing by itself'}`, async ({
          crew,
        }) => {
          const table = await combatTable(crew, { seed, playbackSpeed: 'fastest', startPaused });
          const { sam, ruth, tableId } = table;
          await walkIntoGuardroom(sam.client, tableId);
          await send(sam.client, tableId, { command_type: 'engage_battle' });
          // Sam plays at this width, and Ruth referees at 1440 px, where her footer holds Resolve now.
          await sam.page.setViewportSize(size);
          const viewers = [
            { page: sam.page, width: size.width },
            { page: ruth.page, width: 1440 },
          ];
          for (const { page } of viewers) {
            await openTable(page, table.path);
            await expect(battleBoard(page).getByRole('heading', { name: 'Round 1' })).toBeVisible();
            await recordFrames(page);
          }

          // Round after round: the players declare, the round resolves, and each viewer watches it to the end. In
          // round 1 Sam opens a composer and closes it first, which leaves the board as it was (#118).
          for (let round = 0; round < 12; round += 1) {
            if (round === 0) await openAndCloseComposer(sam.page, 'Flarg');
            const game = await fightThroughSdk(table, () => false, 1);
            for (const { page } of viewers) {
              const board = battleBoard(page);
              if (startPaused)
                await board.getByRole('button', { name: 'Play', exact: true }).click({ timeout: 30_000 });
              await expect(board.getByRole('button', { name: /^(Play|Pause)$/ })).toHaveCount(0, {
                timeout: 60_000,
              });
            }
            if (game.mode !== 'battle') break;
          }

          for (const { page, width } of viewers) {
            const summary = page.getByRole('region', { name: /are (beaten|driven off)$/ });
            await expect(summary).toBeVisible({ timeout: 30_000 });
            // The summary's height settles from the board's (`--duration-slow`).
            await page.waitForTimeout(1000);
            const frames = await page.evaluate(
              () => (window as unknown as { panelFrames: FrameSample[] }).panelFrames,
            );
            await test.info().attach(`frames-${width}.json`, {
              body: JSON.stringify(frames),
              contentType: 'application/json',
            });
            const boardFrames = frames.filter((f) => f.panel === 'board');
            const summaryFrames = frames.filter((f) => f.panel === 'summary');
            // Every round played here, and the board gave way to the summary with nothing in between.
            expect(boardFrames.some((f) => f.playing)).toBe(true);
            expect(frames.findIndex((f) => f.panel === 'summary')).toBe(
              frames.findLastIndex((f) => f.panel === 'board') + 1,
            );
            // From round 1 at rest, through each round's arrival, its playback, and the last round's hold, the
            // board keeps one top edge and one height.
            expect(spread(boardFrames.map((f) => f.top))).toBeLessThanOrEqual(1);
            expect(spread(boardFrames.map((f) => f.height))).toBeLessThanOrEqual(1);

            // Spec section 1 (E-10, F-12): the summary takes the board's place at the board's width. Over the
            // map, its height then changes from the board's to fit the summary, so its bottom edge stays where the
            // board's was and its first frame has the board's height. In the phone battle view, it fills the same
            // frame as the board.
            const last = boardFrames.at(-1);
            const first = summaryFrames[0];
            const settled = summaryFrames.at(-1);
            if (!last || !first || !settled) throw new Error('The board or the summary never showed.');
            expect(Math.abs(first.width - last.width)).toBeLessThanOrEqual(1);
            expect(Math.abs(first.height - last.height)).toBeLessThanOrEqual(1);
            expect(Math.abs(settled.top + settled.height - (last.top + last.height))).toBeLessThanOrEqual(1);
            if (width < 640) {
              expect(Math.abs(settled.top - last.top)).toBeLessThanOrEqual(1);
              expect(Math.abs(settled.height - last.height)).toBeLessThanOrEqual(1);
            }
          }
        });
      }
    }
  }
});

test.describe('the board keeps one height with a party of two (#118, spec 217 K-16)', () => {
  test('at 1440 px the board is as tall as the screen allows at rest, with a composer open, and once everyone has declared', async ({
    crew,
  }) => {
    const table = await combatTable(crew, { party: 'weak', autoResolve: false });
    const { sam, ann, tableId, memberId } = table;
    await walkIntoGuardroom(sam.client, tableId);
    await send(sam.client, tableId, { command_type: 'engage_battle' });
    await sam.page.setViewportSize({ width: 1440, height: 900 });
    await openTable(sam.page, table.path);
    const board = battleBoard(sam.page);
    await expect(board.getByRole('heading', { name: 'Round 1' })).toBeVisible();
    await recordFrames(sam.page);
    await openAndCloseComposer(sam.page, 'Flarg');
    // Everyone declares, and the footer says the round is ready, before the referee resolves it.
    await sam.client.declare(tableId, memberId('Flarg'), { action: 'hold' });
    await ann.client.declare(tableId, memberId('Mazpar'), { action: 'hold' });
    for (const name of ['Flarg', 'Mazpar'])
      await expect(declarationRow(sam.page, name)).toContainText('Declared', { timeout: 30_000 });
    await sam.page.waitForTimeout(500);
    const frames = await sam.page.evaluate(
      () => (window as unknown as { panelFrames: FrameSample[] }).panelFrames,
    );
    const heights = frames.filter((f) => f.panel === 'board').map((f) => f.height);
    expect(heights.length).toBeGreaterThan(0);
    expect(spread(heights)).toBeLessThanOrEqual(1);
    // The board fills the stage from the first frame, not the height its two rows would need.
    const maxHeight = await board.evaluate((node) => {
      const slot = node.parentElement as HTMLElement;
      const { paddingTop, paddingBottom } = getComputedStyle(slot);
      return slot.clientHeight - parseFloat(paddingTop) - parseFloat(paddingBottom);
    });
    expect(Math.abs((heights[0] ?? 0) - maxHeight)).toBeLessThanOrEqual(1);
    await shot(sam.page, 'board-two-members-1440');
  });
});

test.describe('the summary after a reload (R-4, E-31)', () => {
  test('a reload and a second tab show the same summary as the browser that watched, with the range track', async ({
    crew,
  }) => {
    const table = await combatTable(crew, { seed: 1981 });
    const { sam, ann, tableId } = table;
    await walkIntoGuardroom(sam.client, tableId);
    await send(sam.client, tableId, { command_type: 'engage_battle' });
    for (const actor of [sam, ann]) await openTable(actor.page, table.path);
    const game = await fightThroughSdk(table);
    expect(game.mode).toBe('exploring');

    // Ann watched the battle to its end.
    const watched = ann.page.getByRole('region', { name: 'The goblins are beaten' });
    await expect(watched).toBeVisible({ timeout: 30_000 });
    await expect(watched.getByRole('figure', { name: /^Battlefield/ })).toBeVisible();
    const size = async (locator: Locator) => Math.round((await locator.boundingBox())?.height ?? 0);
    // The summary's height settles from the board's.
    await ann.page.waitForTimeout(1000);
    const height = await size(watched);
    const ended = (await watched.getByRole('figure', { name: /^Battlefield/ }).textContent()) ?? '';
    // Seed 1981 on osrlib 2.18.0 ends with every member standing and the last goblin escaped.
    expect(ended).toContain('The goblin, escaped');
    expect(ended).toContain('Flarg, front rank, 10 of 10 hit points');

    // Sam reloads, and his second tab opens the table after the battle ended.
    await sam.page.reload();
    const second = await sam.context.newPage();
    await openTable(second, table.path);
    for (const page of [sam.page, second]) {
      const summary = page.getByRole('region', { name: 'The goblins are beaten' });
      await expect(summary).toBeVisible({ timeout: 30_000 });
      const track = summary.getByRole('figure', { name: /^Battlefield/ });
      await expect(track).toBeVisible();
      // The track shows the battle as it ended, as it did for Ann.
      await expect(track).toHaveText(ended);
      await expect(summary.getByRole('button', { name: 'Replay last round' })).toBeVisible();
      await page.waitForTimeout(1000);
      expect(Math.abs((await size(summary)) - height)).toBeLessThanOrEqual(1);
    }
    await shot(sam.page, 'summary-after-reload');
    await second.close();
  });
});

/**
 * A battle with `count` goblins `distance` feet from the party in the priory corridor at 8, 12, which is two members
 * wide. Sam plays Flarg (a fighter with a sword and a lit torch) and Tinks (a thief with a sling and flasks of oil).
 */
async function corridorGoblins(
  crew: Crew,
  count: number,
  distance: number,
  seed = 5,
  options: { flasks?: number; startPaused?: boolean; suggestActions?: boolean } = {},
) {
  const browser = {
    ...(options.startPaused === undefined ? {} : { startPaused: options.startPaused }),
    ...(options.suggestActions === undefined ? {} : { suggestActions: options.suggestActions }),
  };
  const ruth = await crew.person('Ruth', browser);
  const sam = await crew.person('Sam', browser);
  const setup = await setupTable({
    name: 'Goblins in the corridor',
    referee: ruth,
    players: [sam],
    seed,
    settings: { auto_resolve: false },
    party: [
      {
        owner: sam,
        name: 'Flarg',
        classId: 'fighter',
        buy: ['chainmail', 'shield', 'sword', 'torch', 'tinder_box'],
      },
      {
        owner: sam,
        name: 'Tinks',
        classId: 'thief',
        buy: [
          'leather',
          'sling',
          'sling_stones',
          ...Array.from({ length: options.flasks ?? 2 }, () => 'oil_flask'),
          'torch',
        ],
        equip: ['leather', 'sling'],
      },
    ],
  });
  const tableId = setup.table.id;
  const seats = (setup.game as GameState).seats;
  const memberId = (name: string) => seats.find((s) => s.name === name)?.member_id ?? '';
  await enterDungeon(sam.client, tableId, 'priory');
  await placeParty(ruth.client, tableId, { dungeon: 'priory', level: 1, x: 8, y: 12, facing: 'north' });
  await send(sam.client, tableId, {
    command_type: 'light_source',
    character_id: memberId('Flarg'),
    item_id: 'torch',
    until_lit: true,
  });
  let game = await send(ruth.client, tableId, {
    command_type: 'spawn_monsters',
    template_id: 'goblin',
    count_fixed: count,
    distance_feet: distance,
  });
  if (game.mode === 'encounter') game = await send(sam.client, tableId, { command_type: 'engage_battle' });
  expect(game.view.encounter?.in_battle).toBe(true);
  return { ruth, sam, tableId, path: setup.path, memberId };
}

/** Opens a member's choices on a tab, such as "Attack" or "Item". */
async function openTab(page: Page, name: string, tab: string): Promise<Locator> {
  const composer = page.getByRole('region', { name: `Declare for ${name}` });
  if ((await composer.count()) === 0)
    await declarationRow(page, name)
      .getByRole('button', { name: /^(Actions for|Change) / })
      .click();
  await composer
    .getByRole('radiogroup', { name: `What ${name} does this round` })
    .getByRole('radio', { name: tab })
    .click();
  return composer;
}

test.describe('choosing which monster a blow lands on (spec 218, section 1)', () => {
  test('melee offers the front rank the engine accepts, a sling and a flask every goblin, and the keyboard declares one', async ({
    crew,
  }) => {
    const { sam, path } = await corridorGoblins(crew, 8, 5);
    await openTable(sam.page, path);
    const board = battleBoard(sam.page);
    await expect(board.getByRole('heading', { name: 'Round 1' })).toBeVisible();
    const height = () => board.evaluate((node) => node.getBoundingClientRect().height);

    // Flarg's sword reaches only the two goblins of the front rank, which is all the judgement accepts.
    const flarg = await openTab(sam.page, 'Flarg', 'Attack');
    const trigger = flarg.getByRole('button', { name: /^Choose one goblin to attack/ }).first();
    await expect(trigger).toHaveText('One goblin');
    const shut = await height();
    await trigger.click();
    const menu = sam.page.getByRole('menu');
    await expect(menu.getByRole('menuitemradio')).toHaveText(['Any goblin', 'Goblin 1', 'Goblin 2']);
    await expect(menu.getByText('Standing')).toBeVisible();
    expect(Math.abs((await height()) - shut)).toBeLessThanOrEqual(1);
    await sam.page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();

    // Keyboard: open on "Any goblin", move to Goblin 2, and choose it.
    await sam.page.keyboard.press('Enter');
    await expect(menu.getByRole('menuitemradio', { name: 'Any goblin' })).toBeFocused();
    await declaring(sam.page, async () => {
      await sam.page.keyboard.press('ArrowDown');
      await expect(menu.getByRole('menuitemradio', { name: 'Goblin 1' })).toBeFocused();
      await sam.page.keyboard.press('ArrowDown');
      await expect(menu.getByRole('menuitemradio', { name: 'Goblin 2' })).toBeFocused();
      await sam.page.keyboard.press('Enter');
    });
    const row = declarationRow(sam.page, 'Flarg');
    await expect(row).toContainText('Attack Goblin 2 with a sword');
    // Tinks is next to declare, so her choices open with focus on the first one that works.
    await expect(
      sam.page.getByRole('region', { name: 'Declare for Tinks' }).locator('button:focus'),
    ).toBeVisible();
    expect(Math.abs((await height()) - shut)).toBeLessThanOrEqual(1);

    // The trigger names the chosen goblin, and "Any goblin" takes the blow back to the group.
    const again = await openTab(sam.page, 'Flarg', 'Attack');
    const chosen = again.getByRole('button', { name: 'Goblin 2, chosen. Choose one goblin to attack' });
    await expect(chosen).toHaveText('Goblin 2');
    await chosen.click();
    await expect(menu.getByRole('menuitemradio', { name: 'Goblin 2' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await declaring(sam.page, () => menu.getByRole('menuitemradio', { name: 'Any goblin' }).click());
    await expect(row).toContainText('Attack the goblins with a sword');

    // Tinks's flask can land on any of the eight.
    const tinks = await openTab(sam.page, 'Tinks', 'Item');
    await tinks
      .getByRole('button', { name: /^Choose one goblin to throw a flask of oil at/ })
      .first()
      .click();
    await expect(menu.getByRole('menuitemradio')).toHaveCount(9);
    await sam.page.keyboard.press('Escape');
  });

  test('twenty goblins: the flask menu scrolls inside itself on a phone and opens on the chosen goblin', async ({
    crew,
  }) => {
    const { sam, path, tableId, memberId } = await corridorGoblins(crew, 20, 5);
    const game = await sam.client.getGame(tableId);
    const group = game.view.encounter?.groups[0];
    const last = group?.members.at(-1)?.id ?? '';
    await sam.client.declare(tableId, memberId('Tinks'), {
      action: 'use_item',
      item_id: 'oil_flask',
      target_group_id: group?.id ?? '',
      targets: [last],
    });
    await sam.page.setViewportSize({ width: 390, height: 844 });
    await openTable(sam.page, path);
    const tinks = await openTab(sam.page, 'Tinks', 'Item');
    await tinks
      .getByRole('button', { name: /^Goblin 20, chosen\. Choose one goblin to throw/ })
      .first()
      .click();
    const menu = sam.page.getByRole('menu');
    const checked = menu.getByRole('menuitemradio', { name: 'Goblin 20' });
    await expect(checked).toBeFocused();
    await expect(checked).toBeInViewport();
    const box = await menu.evaluate((node) => ({
      bottom: node.getBoundingClientRect().bottom,
      scroll: node.scrollHeight > node.clientHeight,
    }));
    expect(box.scroll).toBe(true);
    expect(box.bottom).toBeLessThanOrEqual(844);
  });
});

test.describe('the playback on osrlib 2.18.0 (spec 218, section 2)', () => {
  test('a row keeps its declaration as the round began until the playback rests (N-13, Q-17)', async ({
    crew,
  }) => {
    // Seed 5: Tinks's last flask kills Goblin 2 before Flarg's blow at it, which lands on Goblin 1.
    const { ruth, sam, tableId, path, memberId } = await corridorGoblins(crew, 4, 5, 5, {
      flasks: 1,
      startPaused: true,
      suggestActions: false,
    });
    const game = await sam.client.getGame(tableId);
    const group = game.view.encounter?.groups[0];
    const goblin2 = group?.members[1]?.id ?? '';
    const at = { target_group_id: group?.id ?? '', targets: [goblin2] };
    await sam.client.declare(tableId, memberId('Flarg'), { action: 'attack', weapon_id: 'sword', ...at });
    await sam.client.declare(tableId, memberId('Tinks'), { action: 'use_item', item_id: 'oil_flask', ...at });
    await openTable(sam.page, path);
    const flarg = declarationRow(sam.page, 'Flarg');
    const tinks = declarationRow(sam.page, 'Tinks');
    await expect(flarg).toContainText('Declared: Attack Goblin 2 with a sword');
    expect((await ruth.client.resolveRound(tableId)).accepted).toBe(true);
    // The round opens paused on its first beat. Step through it: no row says Goblin 2 fell or the flask is gone.
    const board = battleBoard(sam.page);
    const forward = board.getByRole('button', { name: 'Step forward' });
    await expect(forward).toBeVisible({ timeout: 30_000 });
    while (await forward.isVisible()) {
      await expect(flarg).toContainText('Declared: Attack Goblin 2 with a sword');
      await expect(tinks).toContainText('Declared: Throw a flask of oil at Goblin 2');
      if (!(await forward.isEnabled())) break;
      await forward.click();
    }
    // The last step forward ends the playback.
    await expect(board.getByRole('heading', { name: 'Round 2' })).toBeVisible();
    // Tinks has no flask left, but last round's offer at the goblins still reads as a throw.
    await expect(tinks.getByRole('button', { name: /^Throw a flask of oil at the goblins/ })).toBeVisible();
  });

  test('a flask’s second die lands at the end of the next round, after that round’s attacks', async ({
    crew,
  }) => {
    const { ruth, sam, tableId, path, memberId } = await corridorGoblins(crew, 2, 5);
    const game = await sam.client.getGame(tableId);
    const group = game.view.encounter?.groups[0]?.id ?? '';
    await sam.client.declare(tableId, memberId('Tinks'), {
      action: 'use_item',
      item_id: 'oil_flask',
      target_group_id: group,
      targets: ['monster-0001'],
    });
    await sam.client.declare(tableId, memberId('Flarg'), { action: 'hold' });
    const first = await ruth.client.resolveRound(tableId);
    expect(first.accepted).toBe(true);
    await openTable(sam.page, path);
    await expect(battleBoard(sam.page).getByRole('heading', { name: 'Round 2' })).toBeVisible();
    const second = await ruth.client.resolveRound(tableId, true);
    expect(second.accepted).toBe(true);
    // The player's line for the second die names no thrower, and it comes after the round's last attack.
    const feed = await openFeed(sam.page);
    const lines = feed.getByRole('listitem');
    await expect(feed.getByText(/^Goblin 1 takes \d+ damage\./).last()).toBeVisible({ timeout: 30_000 });
    const texts = await lines.allInnerTexts();
    const drip = texts.findLastIndex((t) => /Goblin 1 takes \d+ damage\./.test(t));
    const lastAttack = texts.findLastIndex((t) => /Goblin \d (hits|misses)/.test(t));
    expect(drip).toBeGreaterThan(lastAttack);
  });
});

/**
 * A battle with two goblins 60 feet up the priory corridor at 8, 12. Sam plays Flarg, a fighter whom the referee gives
 * a short bow, 20 arrows, and `silver` silver tipped arrows, and Tinks, a thief with a sling and one sling stone.
 */
async function archerGoblins(crew: Crew, silver: number, seed = 5) {
  const ruth = await crew.person('Ruth');
  const sam = await crew.person('Sam');
  const setup = await setupTable({
    name: 'Arrows in the corridor',
    referee: ruth,
    players: [sam],
    seed,
    settings: { auto_resolve: false },
    party: [
      {
        owner: sam,
        name: 'Flarg',
        classId: 'fighter',
        buy: ['leather', 'torch', 'tinder_box'],
        equip: ['leather'],
      },
      {
        owner: sam,
        name: 'Tinks',
        classId: 'thief',
        buy: ['leather', 'sling', 'sling_stones'],
        equip: ['leather', 'sling'],
      },
    ],
  });
  const tableId = setup.table.id;
  const seats = (setup.game as GameState).seats;
  const memberId = (name: string) => seats.find((s) => s.name === name)?.member_id ?? '';
  const flarg = memberId('Flarg');
  await send(ruth.client, tableId, { command_type: 'grant_item', character_id: flarg, item_id: 'short_bow' });
  await send(ruth.client, tableId, {
    command_type: 'grant_item',
    character_id: flarg,
    item_id: 'arrows',
    quantity: 20,
  });
  if (silver > 0)
    await send(ruth.client, tableId, {
      command_type: 'grant_item',
      character_id: flarg,
      item_id: 'silver_tipped_arrow',
      quantity: silver,
    });
  await send(sam.client, tableId, { command_type: 'equip_item', character_id: flarg, item_id: 'short_bow' });
  await enterDungeon(sam.client, tableId, 'priory');
  await placeParty(ruth.client, tableId, { dungeon: 'priory', level: 1, x: 8, y: 12, facing: 'north' });
  await send(sam.client, tableId, {
    command_type: 'light_source',
    character_id: flarg,
    item_id: 'torch',
    until_lit: true,
  });
  let game = await send(ruth.client, tableId, {
    command_type: 'spawn_monsters',
    template_id: 'goblin',
    count_fixed: 2,
    distance_feet: 60,
  });
  if (game.mode === 'encounter') game = await send(sam.client, tableId, { command_type: 'engage_battle' });
  expect(game.view.encounter?.in_battle).toBe(true);
  return { ruth, sam, tableId, path: setup.path, memberId };
}

/** Resolves the round as the referee and waits until the board names the next one, once the playback rests. */
async function resolveAndRest(ruth: Actor, page: Page, tableId: string, next: number): Promise<void> {
  expect((await ruth.client.resolveRound(tableId, true)).accepted).toBe(true);
  await expect(battleBoard(page).getByRole('heading', { name: `Round ${next}` })).toBeVisible({
    timeout: 30_000,
  });
}

test.describe('ammunition and waking in the composer (bxapi 0.11.0, spec B)', () => {
  for (const size of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    test(`at ${size.width} px Tinks shoots her one sling stone, and next round her option reads 0 with the refusal on the tile`, async ({
      crew,
    }) => {
      const { ruth, sam, tableId, path, memberId } = await archerGoblins(crew, 0);
      await sam.page.setViewportSize(size);
      await openTable(sam.page, path);
      await expect(battleBoard(sam.page).getByRole('heading', { name: 'Round 1' })).toBeVisible();
      const tinks = await openTab(sam.page, 'Tinks', 'Attack');
      // One kind is quiet text, not a control.
      await expect(tinks.getByText('Sling stones, 1', { exact: true })).toBeVisible();
      await expect(tinks.getByRole('combobox', { name: 'Ammunition' })).toHaveCount(0);
      const shot = tinks.getByRole('button', { name: /^Shoot: the goblins/ });
      await declaring(sam.page, () => shot.click());
      await sam.client.declare(tableId, memberId('Flarg'), { action: 'hold' });
      await resolveAndRest(ruth, sam.page, tableId, 2);

      const again = await openTab(sam.page, 'Tinks', 'Attack');
      await expect(again.getByText('Sling stones, 0', { exact: true })).toBeVisible();
      const tile = again.getByRole('button', { name: /: the goblins/ }).first();
      await expect(tile).toHaveAccessibleDescription('Tinks has nothing to shoot from the sling.');
      await expect(tile).toHaveAttribute('aria-disabled', 'true');
      await shot.page().screenshot({ path: `${SCREENS_DIR}/combat-ammunition-empty-${size.width}.png` });
    });
  }

  test('Flarg chooses silver tipped arrows, the row names them, and after the round 5 are left beside 20 arrows', async ({
    crew,
  }) => {
    const { ruth, sam, tableId, path, memberId } = await archerGoblins(crew, 6);
    await openTable(sam.page, path);
    const flarg = await openTab(sam.page, 'Flarg', 'Attack');
    const select = flarg.getByRole('combobox', { name: 'Ammunition' });
    await expect(select).toHaveText('Arrows, 20');
    await select.click();
    await expect(sam.page.getByRole('option')).toHaveText(['Arrows, 20', 'Silver tipped arrows, 6']);
    await sam.page.getByRole('option', { name: 'Silver tipped arrows, 6' }).click();
    await declaring(sam.page, () => flarg.getByRole('button', { name: /^Shoot: the goblins/ }).click());
    await expect(declarationRow(sam.page, 'Flarg')).toContainText(
      'Shoot at the goblins with a short bow and silver tipped arrows',
    );
    await sam.client.declare(tableId, memberId('Tinks'), { action: 'hold' });
    await resolveAndRest(ruth, sam.page, tableId, 2);

    const next = await openTab(sam.page, 'Flarg', 'Attack');
    await next.getByRole('combobox', { name: 'Ammunition' }).click();
    await expect(sam.page.getByRole('option')).toHaveText(['Arrows, 20', 'Silver tipped arrows, 5']);
    await sam.page.keyboard.press('Escape');
  });

  test('a repeat of a silver shot falls back to plain arrows once the last silver tipped arrow is gone', async ({
    crew,
  }) => {
    const { ruth, sam, tableId, path, memberId } = await archerGoblins(crew, 1);
    const group = (await sam.client.getGame(tableId)).view.encounter?.groups[0]?.id ?? '';
    await sam.client.declare(tableId, memberId('Flarg'), {
      action: 'attack',
      weapon_id: 'short_bow',
      ammunition_id: 'silver_tipped_arrow',
      target_group_id: group,
    });
    await sam.client.declare(tableId, memberId('Tinks'), { action: 'hold' });
    await openTable(sam.page, path);
    await expect(declarationRow(sam.page, 'Flarg')).toContainText('and silver tipped arrows');
    await resolveAndRest(ruth, sam.page, tableId, 2);

    const offer = declarationRow(sam.page, 'Flarg').getByRole('button', {
      name: 'Shoot at the goblins with a short bow',
      exact: true,
    });
    await expect(offer).toHaveAccessibleDescription("Declare last round's action again for Flarg");
    await declaring(sam.page, () => offer.click());
    const declared = (await sam.client.getDeclarations(tableId))?.declarations[memberId('Flarg')];
    expect(declared?.ammunition_id ?? null).toBeNull();
  });

  test('with Flarg asleep from the referee, Tinks gets a Wake tab whose tile shows why nothing wakes him', async ({
    crew,
  }) => {
    const { ruth, sam, tableId, path, memberId } = await archerGoblins(crew, 0);
    await openTable(sam.page, path);
    const composer = await openTab(sam.page, 'Tinks', 'Attack');
    const tabs = composer.getByRole('radiogroup', { name: 'What Tinks does this round' });
    await expect(tabs.getByRole('radio', { name: 'Wake' })).toHaveCount(0);
    await send(ruth.client, tableId, {
      command_type: 'set_member_condition',
      character_id: memberId('Flarg'),
      condition: 'asleep',
    });
    await tabs.getByRole('radio', { name: 'Wake' }).click();
    const tile = composer.getByRole('button', { name: 'Wake Flarg' });
    await expect(tile).toHaveAccessibleDescription("Shaking won't wake Flarg.");
    await expect(tile).toHaveAttribute('aria-disabled', 'true');
    // The tile states no distance: two members of one rank would read 0'.
    await expect(tile).not.toContainText(/\d+'/);
  });
});
