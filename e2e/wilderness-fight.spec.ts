import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AdventureDocument, ServerMessage } from '@bxvtt/shared/protocol';
import { battleBoard, boardOf, declarationRow } from './support/combat';
import { REPO_ROOT } from './support/env';
import { expect, readFeedLines, test, type Crew } from './support/fixtures';
import { openTable, send, setupTable } from './support/table';

const marsh = JSON.parse(
  readFileSync(resolve(REPO_ROOT, 'apps/server/test/fixtures/marsh.adventure.json'), 'utf8'),
) as AdventureDocument;
const openGround = 'The fight continues on open ground.';
const phone = { width: 390, height: 844 };
const grid = { combat_mode: 'tactical', individual_initiative: true } as const;

for (const seed of [5, 6]) {
  test(`the march opens a fight without a referee, seed ${seed}`, async ({ crew }, info) => {
    const { client, page } = await crew.person('Wren', {
      suggestActions: false,
      playbackSpeed: 'fastest',
      viewport: seed === 6 ? phone : undefined,
    });
    const { adventure } = await client.addPlayableAdventure(marsh);
    const { id } = await client.createTable({ kind: 'no_referee', adventure_id: adventure.id });
    await client.rollParty(id, { size: 1, seed: 7 });
    await client.startGame(id, { adventure_id: adventure.id, seed });
    await send(client, id, { command_type: 'set_out' });
    let game = await send(client, id, { command_type: 'travel', direction: 'south' });
    expect(game.mode).toBe('battle');
    expect(game.view.encounter?.battle_round).toBe(seed === 5 ? 0 : 1);
    await openTable(page, `/tables/${id}`);
    await expect(battleBoard(page)).toBeVisible();
    await expect(page.getByRole('figure', { name: 'Range track, 0 to 520 feet' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Declare all/ })).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('range.png') });
    await battleBoard(page)
      .getByRole('button', { name: /^Actions for / })
      .first()
      .press('Enter');
    await expect(page.getByRole('region', { name: /^Declare for / })).toBeVisible();
    await page.keyboard.press('Escape');
    const hold = async () => {
      for (const member of game.view.encounter?.declarers ?? [])
        await client.declare(id, member, { action: 'hold' });
      game = await client.getGame(id);
    };
    if (seed === 5) {
      expect(game.view.encounter?.groups.map((g) => g.distance_feet)).toEqual([300, 520]);
      await hold();
      expect(game.view.encounter?.groups.map((g) => g.distance_feet)).toEqual([180, 340]);
    }
    // Keep the first grid scene in view even if this party has nothing to declare.
    let resume!: () => void;
    const nextRound = new Promise<void>((resolve) => {
      resume = resolve;
    });
    await page.route('**/game/tactical/round', async (route) => {
      await nextRound;
      await route.continue();
    });
    await hold();
    expect(game.mode).toBe('tactical');
    const feet = seed === 5 ? 160 : 340;
    expect(game.view.encounter?.battle_round).toBe(2);
    expect(game.view.encounter?.groups.find((g) => g.approaching)).toMatchObject({
      count: 2,
      distance_feet: feet,
    });
    await expect(boardOf(page)).toBeVisible();
    await expect(page.getByRole('list', { name: 'Other foes' })).toContainText(`Wolves ×2 · ${feet} feet`);
    await expect(boardOf(page)).toHaveAccessibleName(/^Battlefield\. The arrow keys move the cursor\./);
    await expect(page.getByRole('group', { name: 'Battlefield view' })).toBeVisible();
    await page.screenshot({ path: info.outputPath('swamp.png') });
    resume();
  });
}

async function refereeGame(
  crew: Crew,
  narrow = false,
  seed = 5,
  playbackSpeed: 'fastest' | 'normal' = 'fastest',
) {
  const ref = await crew.person('Ruth');
  const sam = await crew.person('Sam', {
    viewport: narrow ? phone : undefined,
    playbackSpeed,
    suggestActions: false,
  });
  const { path, table } = await setupTable({
    name: 'Across the marsh',
    referee: ref,
    players: [sam],
    party: [
      { owner: sam, name: 'Wren', classId: 'fighter' },
      { owner: sam, name: 'Maud', classId: 'magic_user' },
      { owner: sam, name: 'Osk', classId: 'fighter' },
      { owner: sam, name: 'Corin', classId: 'cleric' },
    ],
    settings: { ruleset: grid, auto_resolve: false },
    start: false,
  });
  const { id } = table;
  const uploaded = await ref.client.uploadAdventure(id, marsh);
  await ref.client.startGame(id, { adventure_id: uploaded.id, seed });
  await send(sam.client, id, { command_type: 'set_out' });
  const spawn = (template_id: string, count_fixed: number, distance_feet: number) =>
    send(ref.client, id, {
      command_type: 'spawn_monsters',
      template_id,
      count_fixed,
      distance_feet,
      stance: 'attacks',
    });
  const round = async () => (await ref.client.resolveRound(id, true)).game;
  return { id, path, ref: ref.client, sam, page: sam.page, spawn, round };
}

for (const narrow of [false, true]) {
  test(`the last range round and the approaching zombies at ${narrow ? 390 : 1440}`, async ({
    crew,
  }, info) => {
    const { id, path, page, ref, spawn, round, sam } = await refereeGame(crew, narrow);
    await spawn('skeleton', 4, 300);
    await spawn('zombie', 2, 520);
    await openTable(page, path);
    await expect(page.getByRole('figure', { name: 'Range track, 0 to 520 feet' })).toBeVisible();
    await expect(page.getByRole('img', { name: /4 skeletons, 300 feet/i })).toBeVisible();
    await page.screenshot({ path: info.outputPath('groups.png') });
    await round();
    const before = await round();
    expect(before.mode).toBe('battle');
    const range = await ref.createSave(id);
    await expect(page.getByRole('figure', { name: 'Range track, 0 to 400 feet' })).toBeVisible();
    const placed = await round();
    expect(placed.mode).toBe('tactical');
    const closed = await ref.createSave(id);
    await expect(boardOf(page)).toBeVisible({ timeout: 30000 });
    await expect(page.getByRole('region', { name: 'Battlefield, open ground' })).toBeVisible();
    const chip = page.getByRole('listitem', { name: /2 zombies, approaching/i });
    await expect(chip).toContainText('340 feet');
    await page.screenshot({ path: info.outputPath('approach.png') });
    if (!narrow) {
      const story = await page.getByRole('region', { name: 'Story' }).innerText();
      expect(story).toContain(openGround);
      expect(story.match(/340 feet/g)).toHaveLength(1);
      expect(story.indexOf('340 feet')).toBeGreaterThan(story.indexOf(openGround));
    } else {
      const show = page.getByRole('button', { name: /Show .*skeletons.*of the view/i });
      await expect(show).toBeVisible();
      const button = await show.boundingBox();
      const canvas = await boardOf(page).boundingBox();
      if (!button || !canvas) throw new Error('Missing board or group button');
      expect(button.y).toBeGreaterThan(canvas.y + canvas.height / 2);
      await show.press('Enter');
      await expect(show).toHaveCount(0);
      await page.keyboard.press('c');
      await expect(show).toBeVisible();
    }
    for (const feet of [280, 220, 160, 120, null]) {
      expect((await sam.client.openTacticalRound(id)).accepted).toBe(true);
      let game = await sam.client.getGame(id);
      if (feet !== null) await expect(chip).toContainText(`${feet} feet`, { timeout: 30000 });
      else {
        await expect(chip).toHaveCount(0, { timeout: 30000 });
        const group = game.view.encounter?.groups.find((g) => g.label === 'zombie');
        expect(group?.approaching).toBe(false);
        expect(
          game.view.encounter?.tactical?.combatants.filter((c) => c.group_id === group?.id),
        ).toHaveLength(2);
        const { entries } = await sam.client.getFeed(id, { limit: 10 });
        const columns = entries.flatMap((entry) =>
          entry.kind === 'game' && entry.session_id === game.session_id && entry.revision === game.revision
            ? entry.events.flatMap((event) =>
                event.event_type === 'combatant_placed' && event.group_id === group?.id
                  ? [event.square[0]]
                  : [],
              )
            : [],
        );
        expect(columns).toEqual([36, 36]);
        break;
      }
      if (!narrow && feet === 280) {
        const opened = await ref.createSave(id);
        for (const save of [range, closed, opened]) {
          const restored = await ref.restoreSave(id, save.id);
          await sam.client.getGame(id);
          if (save === range) await expect(battleBoard(page)).toBeVisible();
          else {
            await expect(chip).toContainText(save === closed ? '340 feet' : '280 feet');
            expect(restored.view.encounter?.tactical?.round_open).toBe(save === opened);
            if (save === closed)
              await expect(page.getByRole('button', { name: 'Start round 4' })).toBeVisible();
            else await expect(page.getByRole('button', { name: /^End .+'s turn$/ })).toBeVisible();
          }
        }
        game = await sam.client.getGame(id);
      }
      for (let i = 0; i < 4 && game.view.encounter?.tactical?.round_open; i++) {
        const [character_id] = game.view.encounter.tactical.acting;
        game = await send(sam.client, id, { command_type: 'end_tactical_turn', character_id });
      }
    }
  });
}

test('a join opens a stored field without a round and the referee replaces it', async ({ crew }) => {
  const { id, page, path, ref, spawn } = await refereeGame(crew);
  await spawn('orc', 3, 400);
  await openTable(page, path);
  await expect(page.getByRole('figure', { name: 'Range track, 0 to 400 feet' })).toBeVisible();
  const field = (width: number) =>
    send(ref, id, {
      command_type: 'set_battlefield',
      battlefield: {
        width,
        height: 12,
        blocked: [
          [9, 5],
          [9, 6],
        ],
        exits: ['0,5:west', '0,6:west'],
      },
      party_anchor: [3, 6],
      monster_anchor: [16, 6],
    });
  await field(20);
  expect((await readFeedLines(page)).join('\n')).not.toContain('field');
  await battleBoard(page).getByRole('button', { name: 'Actions for Wren' }).press('Enter');
  const placed = await spawn('zombie', 2, 60);
  expect(placed.view.encounter?.tactical).toMatchObject({ round: 0, width: 20 });
  await expect(boardOf(page)).toBeVisible();
  await expect(battleBoard(page)).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Battlefield', exact: true })).toBeVisible();
  const story = (await readFeedLines(page)).join('\n');
  expect(story).toMatch(
    /zombies join the encounter.*60 feet[\s\S]*The fight continues on the referee's field\./i,
  );
  expect((await field(21)).view.encounter?.tactical?.width).toBe(21);
  await expect(
    page.getByRole('region', { name: 'Story' }).getByText('The referee lays out the battlefield again.'),
  ).toBeVisible();
  await spawn('orc', 2, 90);
  const neutral = page.getByRole('listitem', { name: '2 orcs', exact: true });
  await expect(neutral).toHaveText('Orcs ×2');
});

test('hostile wolves surprise the party and take their turns on the open field', async ({ crew }) => {
  const { id, path, page, ref } = await refereeGame(crew, false, 6, 'normal');
  await openTable(page, path);
  const game = await send(ref, id, {
    command_type: 'spawn_monsters',
    template_id: 'normal_wolf',
    count_fixed: 4,
    distance_feet: 90,
    stance: 'hostile',
    party_aware: false,
  });
  expect(game.mode).toBe('tactical');
  await expect(boardOf(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Skip', exact: true })).toBeVisible();
  const account = page.getByRole('region', { name: 'Enemy actions' });
  await expect(account).toContainText("The party was surprised and couldn't act in the first round.", {
    timeout: 30000,
  });
});

test('F waits for the encounter popover and the square menu to close', async ({ crew }) => {
  const { id, page, path, ref, sam } = await refereeGame(crew);
  await send(ref, id, {
    command_type: 'spawn_monsters',
    template_id: 'goblin',
    count_fixed: 1,
    distance_feet: 30,
  });
  await openTable(page, path);
  await page.getByRole('button', { name: 'Drop items', exact: true }).click();
  const drop = page.getByRole('dialog', { name: 'Drop items' });
  await expect(drop).toBeVisible();
  await drop.getByRole('checkbox').first().press('f');
  await page.keyboard.press('Escape');
  await expect(drop).toHaveCount(0);
  expect((await sam.client.getGame(id)).mode).toBe('encounter');
  await page.keyboard.press('f');
  await expect(boardOf(page)).toBeVisible();
  if (!(await sam.client.getGame(id)).view.encounter?.tactical?.round_open)
    await sam.client.openTacticalRound(id);
  await expect(page.getByRole('button', { name: /^End .+'s turn$/ })).toBeVisible();
  await boardOf(page).press('ArrowLeft');
  await page.keyboard.press('Shift+F10');
  const menu = page.getByRole('menu', { name: 'This square' });
  await expect(menu).toBeVisible();
  const follow = page.getByRole('button', { name: 'Follow the fight' });
  await page.keyboard.press('f');
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(follow).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('f');
  await expect(follow).toHaveAttribute('aria-pressed', 'false');
});

async function reachWestExit(crew: Crew, distance: number) {
  const referee = await crew.person('Ruth');
  const sam = await crew.person('Sam', { playbackSpeed: 'fastest', suggestActions: false });
  const { page } = sam;
  const {
    path,
    table: { id },
  } = await setupTable({
    referee,
    players: [sam],
    party: [{ owner: sam, name: 'Wren', classId: 'fighter' }],
    settings: { ruleset: grid, auto_resolve: false },
    start: false,
  });
  const uploaded = await referee.client.uploadAdventure(id, marsh);
  await referee.client.startGame(id, { adventure_id: uploaded.id, seed: 5 });
  await send(sam.client, id, { command_type: 'set_out' });
  await send(referee.client, id, {
    command_type: 'spawn_monsters',
    template_id: 'goblin',
    count_fixed: 1,
    distance_feet: distance,
  });
  await openTable(page, path);
  const entered = await send(sam.client, id, { command_type: 'engage_battle' });
  expect(entered.mode).toBe('tactical');
  await expect(boardOf(page)).toBeVisible();
  expect(await readFeedLines(page)).not.toContain(openGround);
  if (!entered.view.encounter?.tactical?.round_open) {
    expect((await sam.client.openTacticalRound(id)).accepted).toBe(true);
  }
  const game = await sam.client.getGame(id);
  const wren = game.view.encounter?.tactical?.combatants.find((c) => c.side === 'party');
  if (!wren) throw new Error('Wren is missing from the field');
  let column = wren.square[0];
  const row = wren.square[1];
  for (let round = 0; round < 3; round++) {
    const turn = (await sam.client.getTactical(id))?.turns[wren.id];
    if (!turn) throw new Error('Wren has no turn');
    if (turn.exits.some((e) => e.square[0] === 0 && e.square[1] === row)) break;
    const west = turn.moves
      .filter((m) => m.square[1] === row && m.square[0] < column)
      .sort((a, b) => a.square[0] - b.square[0])[0];
    if (!west) throw new Error('No move towards the edge from ' + column);
    const path = [west.square];
    let previous = west.via;
    while (previous[0] !== column) {
      path.unshift(previous);
      const step = turn.moves.find((m) => m.square[0] === previous[0] && m.square[1] === previous[1]);
      if (!step) throw new Error('Missing step');
      previous = step.via;
    }
    path.unshift(previous);
    column = west.square[0];
    const moved = await send(sam.client, id, { command_type: 'move_combatant', character_id: wren.id, path });
    if (moved.view.encounter?.tactical?.round_open)
      await send(sam.client, id, { command_type: 'end_tactical_turn', character_id: wren.id });
    expect((await sam.client.openTacticalRound(id)).accepted).toBe(true);
  }
  const name = 'Leave by the west exit';
  const exit = page.getByRole('button', { name, exact: true });
  await expect(exit).toBeVisible();
  return { page, referee, sam, column, name, exit, id };
}

// Give the browser a field with more groups than the marsh encounter has. Only the player's
// snapshot changes. The party stays on its squares and the camera follows the acting member.
for (const count of [1, 2, 3, 4]) {
  test(`each of ${count} groups on each edge stays in reach above the battle sheet`, async ({ crew }) => {
    const { page, path, spawn, sam, id } = await refereeGame(crew);
    await spawn('normal_wolf', 2, 90);
    await sam.client.openTacticalRound(id);
    await page.routeWebSocket(/\/ws$/, (socket) => {
      const server = socket.connectToServer();
      server.onMessage((message) => {
        const frame = JSON.parse(message.toString()) as ServerMessage;
        if (frame.type !== 'snapshot') return socket.send(message);
        const encounter = frame.game?.view.encounter;
        const field = encounter?.tactical;
        const group = encounter?.groups[0];
        const wolf = field?.combatants.find((c) => c.side === 'monsters');
        if (!encounter || !group || !field || !wolf) throw new Error('Missing wolves');
        field.origin = [-34, -28];
        field.width = field.height = 81;
        field.combatants = field.combatants.filter((c) => c.side === 'party');
        encounter.groups = [];
        for (const [dx, dy] of [
          [1, 0],
          [0, 1],
          [-1, 0],
          [0, -1],
        ] as const) {
          for (let i = 0; i < count; i++) {
            const groupId = 'pack-' + encounter.groups.length;
            const members = group.members.map((member, j) => {
              const id = groupId + '-' + j;
              const offset = 2 * i + j;
              field.combatants.push({
                ...wolf,
                id,
                group_id: groupId,
                square: [6 + 38 * dx + offset * dy, 12 + 38 * dy + offset * dx],
              });
              return { ...member, id };
            });
            encounter.groups.push({ ...group, id: groupId, members });
          }
        }
        socket.send(JSON.stringify(frame));
      });
    });
    await openTable(page, path);
    const sheet = page.getByRole('region', { name: 'Battle', exact: true });
    const edges = page.getByRole('button', { name: /^Show .* of the view/ });
    const check = async () => {
      for (const side of ['north', 'south', 'east', 'west']) {
        await expect(
          page.getByRole('button', { name: new RegExp('^Show .* ' + side + ' of the view') }),
        ).toHaveCount(count);
      }
      const problems = () =>
        edges.evaluateAll((buttons) => {
          const canvas = document.querySelector('canvas[role="application"]')?.getBoundingClientRect();
          if (!canvas || canvas.height <= 0) throw new Error('Missing battlefield');
          return buttons.flatMap((button) => {
            button.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
            const { left, top, right, bottom } = button.getBoundingClientRect();
            // Every square, including the acting member's, must be clear. Test the corners
            // too, since a second button can cover only part of the label.
            const clear = bottom <= canvas.top || top >= canvas.bottom;
            const reachable = [left + 5, right - 5].every((x) =>
              [top + 5, bottom - 5].every((y) => button.contains(document.elementFromPoint(x, y))),
            );
            return clear && reachable ? [] : [button.getAttribute('aria-label')];
          });
        });
      await expect.poll(problems).toEqual([]);
    };
    for (const width of [320, 390, 640, 1099, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      if (width < 1100) {
        const expand = sheet.getByRole('button', { name: 'Expand', exact: true });
        await expect(expand).toBeVisible();
        await check();
        await expand.click();
        const collapse = sheet.getByRole('button', { name: 'Collapse', exact: true });
        await expect(collapse).toBeVisible();
        await check();
        await collapse.click();
      } else await check();
    }
  });
}

test('the east button clears Wren with the sheet open and the west exit focused at 390', async ({
  crew,
}, info) => {
  const { page, exit } = await reachWestExit(crew, 110);
  await page.setViewportSize({ width: 390, height: 700 });
  const sheet = page.getByRole('region', { name: 'Battle', exact: true });
  await sheet.getByRole('button', { name: 'Expand' }).click();
  await exit.focus();
  await expect(exit).toBeFocused();
  await page.screenshot({ path: info.outputPath('focused-exit.png') });
  const edge = page.getByRole('button', { name: /Show .*east of the view/ });
  await expect(edge).toBeVisible();
  const canvas = await boardOf(page).boundingBox();
  const panel = await sheet.boundingBox();
  const button = await edge.boundingBox();
  if (!canvas || !panel || !button) throw new Error('Missing battlefield controls');
  // The camera centres Wren and the exit on the same row in the uncovered part of the canvas.
  expect(button.y).toBeGreaterThan((canvas.y + panel.y + button.height) / 2);
  expect(button.y + button.height).toBeLessThanOrEqual(panel.y + 1);
});

test('fight at 30 feet and leave through the west edge with the keyboard', async ({ crew }) => {
  const { page, referee, sam, column, name, exit, id } = await reachWestExit(crew, 30);
  await exit.focus();
  await exit.press('Enter');
  await expect(page.getByText(/A failed attempt to escape can cost the party a day/)).toBeVisible();
  await page.getByRole('button', { name: 'Cancel', exact: true }).press('Enter');
  await boardOf(page).focus();
  for (let i = 0; i < column; i++) await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Shift+F10');
  const menu = page.getByRole('menu', { name: 'This square' });
  await expect(menu.getByRole('menuitem').first()).toHaveText(/Move here/);
  await menu.getByRole('menuitem', { name }).press('Enter');
  await page.getByRole('button', { name: 'Leave battle', exact: true }).press('Enter');
  // The goblin pursues the party in this game. The summary waits for the encounter to end.
  await expect(page.getByRole('region', { name: 'Encounter', exact: true })).toBeVisible();
  expect((await sam.client.getGame(id)).mode).toBe('encounter');
  const summary = page
    .getByRole('region')
    .filter({ has: page.getByRole('button', { name: 'Close', exact: true }) });
  await expect(summary).toHaveCount(0);
  const ended = await send(referee.client, id, { command_type: 'end_encounter', outcome: 'departed' });
  expect(ended.mode).toBe('traveling');
  await expect(summary).toHaveCount(1);
  await expect(boardOf(page)).toHaveCount(0);
});

test('the range rows keep two refused attacks and a retreat goes behind the line', async ({ crew }) => {
  const { id, path, sam, page, spawn } = await refereeGame(crew);
  await spawn('skeleton', 4, 300);
  await spawn('zombie', 2, 520);
  const game = await sam.client.getGame(id);
  const member = (name: string) => game.seats.find((s) => s.name === name)?.member_id ?? '';
  const target_group_id = game.view.encounter?.groups[0]?.id ?? '';
  // The composer disables a choice the preview already refuses. Store the whole plan first.
  await sam.client.declare(id, member('Osk'), {
    action: 'attack',
    move: 'close',
    weapon_id: 'sword',
    target_group_id,
  });
  await sam.client.declare(id, member('Maud'), { action: 'attack', weapon_id: 'dagger', target_group_id });
  await sam.client.declare(id, member('Corin'), { action: 'hold' });
  await sam.client.declare(id, member('Wren'), { action: 'move', move: 'close', target_group_id });
  await openTable(page, path);
  for (const name of ['Osk', 'Maud']) {
    const row = declarationRow(page, name);
    await expect(row.getByText('Too far', { exact: true })).toBeVisible();
    await expect(row.getByText('Distance 300 feet')).toBeVisible();
    await expect(row.getByText(/would be/)).toHaveClass(/visually-hidden/);
  }
  await expect(
    battleBoard(page).getByText(/(Osk and Maud|Maud and Osk) need different actions/),
  ).toBeVisible();
  await expect(declarationRow(page, 'Osk').getByText(/^Advance to /)).toBeVisible();
  await declarationRow(page, 'Osk').getByRole('button', { name: "Change Osk's action" }).press('Enter');
  const composer = page.getByRole('region', { name: 'Declare for Osk' });
  await expect(composer.getByText('Distance 300 feet')).toBeVisible();
  await composer.getByRole('radio', { name: 'Move' }).press('Space');
  await composer.getByRole('button', { name: 'Retreat', exact: true }).press('Enter');
  await expect(page.getByRole('figure', { name: /^Range track, -\d+ to 520 feet$/ })).toBeVisible();
});
