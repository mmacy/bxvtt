/**
 * Helpers for the encounter and battle specs: a Drowned Bell party for two players, the SDK steps that bring it
 * to a fight, and locators for the encounter panel and the battle board.
 */
import type { BxvttClient } from '@bxvtt/shared/client';
import type { GameState } from '@bxvtt/shared/protocol';
import { expect, type Locator, type Page } from '@playwright/test';
import type { Actor, Crew, PersonOptions } from './fixtures';
import { enterDungeon, placeParty, send, setupTable, waitForGame, type MemberSpec, openStory } from './table';

/** A table with a referee (Ruth) and two players (Sam and Ann) in a game of The Drowned Bell. */
export interface CombatTable {
  ruth: Actor;
  sam: Actor;
  ann: Actor;
  tableId: string;
  path: string;
  /** The party member ID of a character, such as `character-0004` for Mazpar. Throws for an unknown name. */
  memberId(name: string): string;
}

/** Options for {@link combatTable}. */
export interface CombatTableOptions {
  /**
   * `strong` is Flarg (fighter) and Tinks (thief) for Sam, and Clarence (cleric) and Mazpar (magic-user with
   * *magic missile* memorized) for Ann. `weak` is Flarg and Mazpar with 1 hit point each, one for each player.
   */
  party?: 'strong' | 'weak';
  /** The session seed. */
  seed?: number;
  autoResolve?: boolean;
  /** Takes the party into the priory. Defaults to `true`. */
  enter?: boolean;
  /** Everyone's combat playback speed. Defaults to the fixture's `fastest`; a spec about playback passes `normal`. */
  playbackSpeed?: PersonOptions['playbackSpeed'];
  /** Whether everyone's rounds start paused. Defaults to the fixture's `false`. */
  startPaused?: boolean;
  /** Everyone's "Suggest actions" setting. Defaults to the fixture's `true`. */
  suggestActions?: boolean;
}

/**
 * Sets up a Drowned Bell table for a fight through the SDK. Sam owns the first seat, so he is the caller. With
 * the strong party, the party rests a night in town and Mazpar memorizes *magic missile* before it sets out.
 */
export async function combatTable(crew: Crew, options: CombatTableOptions = {}): Promise<CombatTable> {
  const browser: PersonOptions = {
    ...(options.playbackSpeed ? { playbackSpeed: options.playbackSpeed } : {}),
    ...(options.startPaused !== undefined ? { startPaused: options.startPaused } : {}),
    ...(options.suggestActions !== undefined ? { suggestActions: options.suggestActions } : {}),
  };
  const ruth = await crew.person('Ruth', browser);
  const sam = await crew.person('Sam', browser);
  const ann = await crew.person('Ann', browser);
  const strong = (options.party ?? 'strong') === 'strong';
  const party: MemberSpec[] = strong
    ? [
        { owner: sam, name: 'Flarg', classId: 'fighter' },
        { owner: sam, name: 'Tinks', classId: 'thief', buy: ['leather', 'sword'] },
        { owner: ann, name: 'Clarence', classId: 'cleric' },
        { owner: ann, name: 'Mazpar', classId: 'magic_user', buy: ['dagger'], spells: ['magic_missile'] },
      ]
    : [
        {
          owner: sam,
          name: 'Flarg',
          classId: 'fighter',
          seed: 106,
          buy: ['leather', 'sword'],
          equip: ['leather', 'sword'],
        },
        {
          owner: ann,
          name: 'Mazpar',
          classId: 'magic_user',
          seed: 110,
          buy: ['dagger'],
          spells: ['magic_missile'],
        },
      ];
  const setup = await setupTable({
    name: 'Fight night',
    referee: ruth,
    players: [sam, ann],
    party,
    seed: options.seed ?? 1981,
    settings: {
      auto_resolve: options.autoResolve ?? true,
      // The weak party's seeds roll a 1 on the hit die, which the standard rules' hit die reroll would roll again.
      ...(strong ? {} : { ruleset: { hp_reroll_at_first_level: false } }),
    },
  });
  const tableId = setup.table.id;
  const game = setup.game as GameState;
  const memberId = (name: string): string => {
    const seat = game.seats.find((candidate) => candidate.name === name);
    if (seat === undefined) throw new Error(`Nobody named ${name} is in the party.`);
    return seat.member_id;
  };
  if (strong) {
    await send(sam.client, tableId, { command_type: 'rest', kind: 'night' });
    await send(ann.client, tableId, {
      command_type: 'prepare_spells',
      character_id: memberId('Mazpar'),
      selections: [{ spell_id: 'magic_missile' }],
    });
  }
  if (options.enter ?? true) await enterDungeon(sam.client, tableId, 'priory');
  return { ruth, sam, ann, tableId, path: setup.path, memberId };
}

/** Walks the party from the priory's entrance three cells north into the guardroom, where two goblins wait. */
export async function walkIntoGuardroom(caller: BxvttClient, tableId: string): Promise<GameState> {
  let game = await caller.getGame(tableId);
  for (let step = 0; step < 3 && game.mode === 'exploring'; step += 1) {
    game = await send(caller, tableId, { command_type: 'move_party', direction: 'north' });
  }
  expect(game.mode).toBe('encounter');
  return game;
}

/**
 * Meets two goblins 30 feet up the priory's corridor at 8, 12, which is two members wide: the referee places the party
 * there facing north and brings the goblins in. The guardroom's goblins open at 20 feet, because osrlib 2.18.0 opens
 * a keyed encounter no farther away than its room, so a spec that needs a member who can't reach the goblins in one
 * round meets them here. With the session seed 5, the goblins open at 30 feet and the encounter waits for the party.
 *
 * @returns The game state with the encounter open.
 */
export async function meetGoblinsUpTheCorridor(table: { ruth: Actor; tableId: string }): Promise<GameState> {
  const { ruth, tableId } = table;
  await placeParty(ruth.client, tableId, { dungeon: 'priory', level: 1, x: 8, y: 12, facing: 'north' });
  const game = await send(ruth.client, tableId, {
    command_type: 'spawn_monsters',
    template_id: 'goblin',
    count_fixed: 2,
    distance_feet: 30,
  });
  expect(game.mode).toBe('encounter');
  expect(game.view.encounter?.groups[0]?.distance_feet).toBe(30);
  return game;
}

/**
 * Brings the party to Gashnak One-Ear in the warden's cell: the referee places it in the dorter, north of the
 * cell's stuck door, Flarg forces the door until it gives way, and the party steps south into the cell, where
 * Gashnak and two goblins wait.
 */
export async function walkIntoWardensCell(table: CombatTable): Promise<GameState> {
  const { ruth, sam, tableId, memberId } = table;
  await placeParty(ruth.client, tableId, { dungeon: 'priory', level: 1, x: 26, y: 15, facing: 'south' });
  let game = await sam.client.getGame(tableId);
  for (let attempt = 0; attempt < 10 && game.mode === 'exploring'; attempt += 1) {
    const result = await sam.client.sendCommand(
      tableId,
      { command_type: 'force_door', direction: 'south', character_id: memberId('Flarg') },
      game.revision,
    );
    game = result.game;
    if (result.accepted && doorOpen(game, 26, 16, 'north')) break;
  }
  expect(game.mode).toBe('exploring');
  game = await send(sam.client, tableId, { command_type: 'move_party', direction: 'south' });
  expect(game.mode).not.toBe('exploring');
  return game;
}

/** Whether the party's map shows a door open on one edge of a cell. */
function doorOpen(game: GameState, x: number, y: number, side: string): boolean {
  const location = game.view.location;
  if (location.kind !== 'dungeon') return false;
  const level = game.view.explored.find(
    (candidate) =>
      candidate.dungeon_id === location.dungeon_id && candidate.level_number === location.level_number,
  );
  return level?.edges[`${x},${y}:${side}`]?.door_open === true;
}

/** A compass direction on the dungeon map. */
export type Compass = 'north' | 'east' | 'south' | 'west';

const CLOCKWISE: readonly Compass[] = ['north', 'east', 'south', 'west'];

/** The arrow key that turns the party by a number of quarter turns clockwise. */
const TURN_KEYS: Record<number, string> = { 1: 'ArrowRight', 2: 'ArrowDown', 3: 'ArrowLeft' };

/**
 * Turns the party to face a direction with the arrow keys on the map, and waits until the map's position text shows
 * the new facing. The left and right arrows turn a quarter turn, and the down arrow turns the party around.
 */
export async function faceParty(page: Page, facing: Compass): Promise<void> {
  const status = page.getByText(/^The party is at \d+, \d+, facing (north|east|south|west)\.$/).first();
  const now = /facing (\w+)\./.exec((await status.textContent()) ?? '')?.[1];
  const from = CLOCKWISE.findIndex((direction) => direction === now);
  expect(from, 'the map should say which way the party faces').toBeGreaterThanOrEqual(0);
  const key = TURN_KEYS[(CLOCKWISE.indexOf(facing) - from + 4) % 4];
  if (key === undefined) return;
  await page.getByRole('application', { name: /^Dungeon map/ }).focus();
  await page.keyboard.press(key);
  await expect(
    page.getByText(new RegExp(`^The party is at \\d+, \\d+, facing ${facing}\\.$`)),
  ).toBeAttached();
}

/**
 * Moves the party one cell in a compass direction with the arrow keys on the map: it turns the party to face that
 * way first, then presses the up arrow, and waits until the map's position text shows the new cell.
 */
export async function stepParty(
  page: Page,
  direction: Compass,
  to: readonly [number, number],
): Promise<void> {
  await faceParty(page, direction);
  await page.getByRole('application', { name: /^Dungeon map/ }).focus();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByText(new RegExp(`The party is at ${to[0]}, ${to[1]}, facing`))).toBeAttached();
}

/** The encounter, in the page column or on a phone over the map. */
export function encounterPanel(page: Page): Locator {
  return page.getByRole('region', { name: 'Encounter' });
}

/** The groups that the party meets, in the encounter. */
export function encounterGroups(page: Page): Locator {
  return encounterPanel(page).getByRole('list', { name: 'Groups the party meets' });
}

/** The party's choices in the encounter, such as Talk. */
export function encounterChoices(page: Page): Locator {
  return encounterPanel(page).getByRole('list', { name: 'Encounter actions' });
}

/** The battle board over the map. */
export function battleBoard(page: Page): Locator {
  return page.getByRole('region', { name: /^Battle, round \d+/ });
}

/** One party member's row on the battle board. */
export function declarationRow(page: Page, name: string): Locator {
  return battleBoard(page)
    .getByRole('list', { name: 'Actions this round' })
    .getByRole('listitem')
    .filter({ hasText: name });
}

/**
 * Runs an action that saves a declaration, and waits for the server to answer. The round can resolve the moment
 * the last declaration arrives, so checking the row afterwards would race the next round.
 */
export async function declaring(page: Page, action: () => Promise<void>): Promise<void> {
  const saved = page.waitForResponse(
    (response) => response.request().method() === 'PUT' && response.url().includes('/game/declarations/'),
  );
  await action();
  expect((await saved).ok()).toBe(true);
}

/**
 * Declares a member's one-click action, the first button in the member's row: last round's action, or the suggestion. The board opens the next
 * undeclared member's choices after each declaration, which hides that member's suggestion, so this closes any
 * open choices first. Waits for the offer to stop loading. Does nothing for a member who can't act or has declared.
 *
 * @returns Whether it declared.
 */
export async function declareSuggested(page: Page, name: string): Promise<boolean> {
  const row = declarationRow(page, name);
  const close = page.getByRole('button', { name: `Close ${name}'s actions` });
  if ((await close.count()) > 0) {
    await close.click();
    await expect(close).toHaveCount(0);
  }
  const quick = row
    .getByRole('button', { name: /^(Close in|Attack|Shoot|Throw|Cast|Hold|Back-stab|Hide)/ })
    .first();
  try {
    await quick.waitFor({ timeout: 2000 });
  } catch {
    return false;
  }
  // The offer shows busy and disabled while bxapi's answer for this round is out, and a loaded machine keeps it
  // that way for seconds. Reading it then would declare Hold, and the board offers last round's action, so one
  // Hold repeats every round after it. A refused offer stays disabled and isn't busy.
  try {
    await expect(quick).not.toHaveAttribute('aria-busy', 'true', { timeout: 15_000 });
  } catch {
    return false;
  }
  if (!(await quick.isEnabled())) return false;
  await declaring(page, () => quick.click());
  return true;
}

/**
 * Declares that a member closes in on a group, through the member's choices. The board's highlighted choice is
 * conservative, so a back-rank member's row offers Hold rather than closing in, and a test that wants the member in
 * melee says so explicitly.
 *
 * @param page - The page of a user who may declare for the member.
 * @param name - The member's name.
 * @param monsters - How the board names the group, such as "the goblins".
 */
export async function declareCloseIn(page: Page, name: string, monsters: string): Promise<void> {
  const composer = page.getByRole('region', { name: `Declare for ${name}` });
  if ((await composer.count()) === 0) {
    await declarationRow(page, name).getByRole('button', { name: 'Actions' }).click();
  }
  await composer
    .getByRole('radiogroup', { name: `What ${name} does this round` })
    .getByRole('radio', { name: 'Move' })
    .click();
  await declaring(page, () => composer.getByRole('button', { name: `Close in on ${monsters}` }).click());
}

/**
 * Declares that a member holds, through the member's choices. Use it after `declareSuggested` returns `false`,
 * such as for a caster whose highlighted choice is "Choose a spell", which opens the choices instead of declaring.
 *
 * @param page - The page of a user who may declare for the member.
 * @param name - The member's name.
 */
export async function declareHold(page: Page, name: string): Promise<void> {
  const composer = page.getByRole('region', { name: `Declare for ${name}` });
  if ((await composer.count()) === 0) {
    await declarationRow(page, name).getByRole('button', { name: 'Actions' }).click();
  }
  await composer
    .getByRole('radiogroup', { name: `What ${name} does this round` })
    .getByRole('radio', { name: 'Hold' })
    .click();
  await declaring(page, () => composer.getByRole('button', { name: /^Hold/ }).first().click());
}

/** The dock tab that shows the feed, and the feed's entries. */
export async function openFeed(page: Page): Promise<Locator> {
  return openStory(page);
}

/**
 * Fights by range until the battle ends. The party waits for the monsters. Whoever is in the front rank of a group that has
 * come close attacks it.
 */
export async function fightOn({ client }: Actor, tableId: string): Promise<GameState> {
  let game = await client.getGame(tableId);
  for (let round = 0; round < 40 && game.mode === 'battle'; round += 1) {
    const { revision } = game;
    const { declarers = [], groups = [] } = game.view.encounter ?? {};
    for (const member of declarers) {
      const near = groups.find(
        (group) =>
          group.count > 0 &&
          !group.fled &&
          (group.member_distance_feet?.[member] ?? group.distance_feet ?? 0) <= 5 &&
          group.front_rank.includes(member),
      );
      await client.declare(
        tableId,
        member,
        near === undefined ? { action: 'hold' } : { action: 'attack', target_group_id: near.id },
      );
    }
    game = await waitForGame(client, tableId, (next) => next.revision > revision, 'the round to resolve');
  }
  return game;
}

/**
 * Plays battle rounds through the SDK until the battle ends or `until` holds: each living declarer closes in on
 * the first group still standing, or attacks it once within 5 feet. Each player declares for their own seats, so
 * the server resolves each round by itself when `auto_resolve` is on.
 *
 * @returns The game state when the loop stops.
 */
export async function fightThroughSdk(
  table: CombatTable,
  until: (game: GameState) => boolean = () => false,
  maxRounds = 12,
): Promise<GameState> {
  const { tableId } = table;
  const clients = new Map([
    [table.sam.id, table.sam.client],
    [table.ann.id, table.ann.client],
  ]);
  let game = await table.ruth.client.getGame(tableId);
  for (let round = 0; round < maxRounds && game.mode === 'battle' && !until(game); round += 1) {
    const encounter = game.view.encounter;
    const group = encounter?.groups.find((candidate) => !candidate.fled && candidate.count > 0);
    if (encounter === null || encounter === undefined || group === undefined) break;
    const before = game.revision;
    for (const memberId of encounter.declarers) {
      const owner = game.seats.find((seat) => seat.member_id === memberId)?.user_id ?? null;
      const client = (owner !== null ? clients.get(owner) : undefined) ?? table.ruth.client;
      // A group the party can't see has no distance, so the member closes in on it. In an abstract battle that's a
      // group no member sees in the dark, and on the map it's a group whose monsters are all invisible.
      const distance = group.member_distance_feet?.[memberId] ?? group.distance_feet;
      await client.declare(
        tableId,
        memberId,
        distance === null || distance > 5
          ? { action: 'move', move: 'close', target_group_id: group.id }
          : { action: 'attack', target_group_id: group.id },
      );
    }
    game = await waitForGame(
      table.ruth.client,
      tableId,
      (next) => next.revision > before,
      'the round to resolve',
    );
  }
  return game;
}

/** The board of a battle on a grid. */
export const boardOf = (page: Page): Locator =>
  page.getByRole('application', { name: /^Battle(?: board|field)\./ });

/**
 * Moves the pointer over the board of a battle on a grid until its tip starts with a text, such as "Move here" or
 * "Goblin 1", and returns the point.
 */
export async function pointWithTip(page: Page, text: string): Promise<{ x: number; y: number }> {
  const box = await boardOf(page).boundingBox();
  if (box === null) throw new Error('The board has no place on the page.');
  for (let y = 0.1; y < 0.9; y += 0.04)
    for (let x = 0.2; x < 0.9; x += 0.03) {
      const point = { x: box.x + box.width * x, y: box.y + box.height * y };
      await page.mouse.move(point.x, point.y);
      const tips = await page.getByTestId('pointer-tip').allInnerTexts();
      if (tips.some((tip) => tip.startsWith(text))) return point;
    }
  throw new Error(`No place on the board has a tip that starts with "${text}".`);
}
