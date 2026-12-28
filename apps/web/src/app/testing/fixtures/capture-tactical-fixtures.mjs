/**
 * Captures the WebSocket snapshots of a battle on the grid, as `capture-fixtures.mjs` captures the abstract one.
 *
 * It plays one short game at a table whose rules set `combat_mode` to `tactical`: the party enters the priory,
 * lights a torch, meets two goblins 30 feet away, and fights. It saves the snapshot that each user's browser
 * receives between rounds (`tactical-declare`) and with the first round open (`tactical-round`), as
 * `<stage>-<role>.json` next to this script.
 *
 * Run it against a server that allows character seeds, so the characters come out the same each time:
 *
 *   BXVTT_PORT=8662 BXVTT_DATA_DIR=.data/fixtures BXVTT_ALLOW_CHARACTER_SEEDS=true npm run dev -w @bxvtt/server
 *   BXVTT_SERVER_URL=http://127.0.0.1:8662 npx tsx apps/web/src/app/testing/fixtures/capture-tactical-fixtures.mjs
 *
 * Then run `npx prettier --write apps/web/src/app/testing/fixtures`.
 */
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { BxvttClient, TableConnection } from '../../../../../../packages/shared/src/client/index.ts';

const serverUrl = (process.env.BXVTT_SERVER_URL ?? 'http://127.0.0.1:8662').replace(/\/$/, '');
const wsUrl = `${serverUrl.replace(/^http/, 'ws')}/ws`;
const directory = fileURLToPath(new URL('.', import.meta.url));

const referee = new BxvttClient({ baseUrl: serverUrl });
const player = new BxvttClient({ baseUrl: serverUrl });

const { token: refereeToken } = await referee.createUser('Ruth');
const { token: playerToken } = await player.createUser('Sam');
const table = await referee.createTable({ name: 'Thursday at the Drowned Bell' });
await player.joinTable(table.invite_code);
await referee.updateTable(table.id, {
  settings: { ruleset: { combat_mode: 'tactical', individual_initiative: false } },
});

/** Saves the snapshot each user would receive now. */
async function capture(stage) {
  for (const [role, token] of [
    ['referee', refereeToken],
    ['player', playerToken],
  ]) {
    const connection = new TableConnection({ url: wsUrl, token, tableId: table.id });
    const snapshot = connection.next('snapshot', () => true, 15_000);
    connection.connect();
    const message = await snapshot;
    connection.close();
    await writeFile(`${directory}${stage}-${role}.json`, `${JSON.stringify(message, null, 2)}\n`);
    console.log(`Saved ${stage}-${role}.json (mode ${message.game?.mode ?? 'lobby'})`);
  }
}

// The cast of `capture-fixtures.mjs`, with a tinder box for Brenna so the party can light a torch.
const characters = [
  [
    player,
    {
      name: 'Brenna',
      class_id: 'fighter',
      alignment: 'lawful',
      seed: 11,
      purchases: [
        { item_id: 'leather' },
        { item_id: 'sword' },
        { item_id: 'torch' },
        { item_id: 'tinder_box' },
      ],
      equip_item_ids: ['leather', 'sword'],
    },
  ],
  [
    player,
    {
      name: 'Wren',
      class_id: 'thief',
      alignment: 'neutral',
      seed: 12,
      purchases: [{ item_id: 'leather' }, { item_id: 'short_sword' }],
      equip_item_ids: ['leather', 'short_sword'],
    },
  ],
  [
    referee,
    {
      name: 'Osric',
      class_id: 'cleric',
      alignment: 'lawful',
      seed: 13,
      purchases: [{ item_id: 'leather' }, { item_id: 'mace' }],
      equip_item_ids: ['leather', 'mace'],
    },
  ],
  [
    referee,
    {
      name: 'Tamsin',
      class_id: 'fighter',
      alignment: 'neutral',
      seed: 14,
      purchases: [{ item_id: 'leather' }, { item_id: 'spear' }, { item_id: 'torch' }],
      equip_item_ids: ['leather', 'spear'],
    },
  ],
];
for (const [client, { seed, ...body }] of characters) {
  const roll = await client.rollAbilities(table.id, { seed });
  const starting = { class_id: body.class_id };
  await client.rollHitPoints(roll.id, starting);
  await client.rollStartingGold(roll.id, starting);
  const character = await client.createCharacter({ ...body, ability_roll_id: roll.id });
  await client.addToRoster(table.id, character.id);
}

let game = await referee.startGame(table.id, { adventure_id: 'sample:the-drowned-bell', seed: 7 });
// The player's client learns the number of the game, which each of its orders names.
await player.getGame(table.id);
const adventures = await referee.listAdventures(table.id);
const bell = adventures.items.find((item) => item.id === 'sample:the-drowned-bell');
const dungeonId = bell?.info.dungeons[0]?.id;
if (dungeonId === undefined) throw new Error('The Drowned Bell has no dungeon.');

/** Sends a command, fails the capture when it is refused, and keeps the game it answers with. */
async function send(client, command) {
  const result = await client.sendCommand(table.id, command, game.revision);
  if (!result.accepted)
    throw new Error(`${command.command_type} was refused: ${JSON.stringify(result.rejections)}`);
  game = result.game;
}

await send(player, { command_type: 'enter_dungeon', dungeon_id: dungeonId });
// The party stands in a corridor of the priory, where a battle has room to move.
await send(referee, {
  command_type: 'place_party',
  location: { kind: 'dungeon', dungeon_id: dungeonId, level_number: 1, position: [8, 12], facing: 'north' },
});
// The party sees only what its light reaches, so the goblins show once a torch burns.
await send(player, {
  command_type: 'light_source',
  character_id: 'character-0001',
  item_id: 'torch',
  until_lit: true,
});
await send(referee, {
  command_type: 'spawn_monsters',
  template_id: 'goblin',
  count_fixed: 2,
  distance_feet: 30,
});
await send(player, { command_type: 'engage_battle' });
await capture('tactical-declare');

await player.openTacticalRound(table.id, game.revision);
await capture('tactical-round');
console.log(`Table ${table.id} is in ${game.mode}.`);
