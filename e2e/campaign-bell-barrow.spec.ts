import type { Command } from '@bxvtt/shared/protocol';
import { campaignServer } from './support/campaign';
import { fightOn } from './support/combat';
import { expect, test, type Actor } from './support/fixtures';
import { lightTorchOf, openGame, widenParty } from './support/game';
import { ADVENTURES, CLASSES, createCharacter, enterDungeon, send, WITHOUT_A_MAP } from './support/table';

const origin = campaignServer(8683);
const bell = 'The Drowned Bell';
const barrow = 'The Barrow of the Forgotten King';

/** Six fighters take the bone hall stair and the crack in the tilted crypt to the bell pit. */
async function winBell(player: Actor) {
  const { client } = player;
  const adventure_id = ADVENTURES.bell;
  const { id } = await client.createTable({ kind: 'no_referee', adventure_id });
  await client.updateTable(id, { settings: { ruleset: WITHOUT_A_MAP } });
  for (const name of ['Wren', 'Pim', 'Bess', 'Jack', 'Hal', 'Walt']) {
    const fighter = await createCharacter(
      client,
      {
        name,
        classId: 'fighter',
        buy: [...CLASSES.fighter.buy, 'tinder_box'],
      },
      id,
    );
    await client.addToRoster(id, fighter.id);
  }
  await client.startGame(id, { adventure_id, seed: 2 });
  await widenParty(client, id);
  const entered = await enterDungeon(client, id, 'priory');
  await lightTorchOf(client, id, entered);
  const leader = entered.view.party[0];
  if (!leader) throw Error('The party has no leader.');
  const act = (command: Command) => send(client, id, command);
  const walk = async (direction: 'north' | 'east' | 'south' | 'west', steps: number) => {
    for (let n = 0; n < steps; n++) {
      const game = await act({ command_type: 'move_party', direction });
      if (game.mode === 'battle') expect((await fightOn(player, id)).mode).toBe('exploring');
    }
  };
  const open = (direction: 'east' | 'west') => act({ command_type: 'open_door', direction });
  await walk('north', 4);
  await walk('east', 2);
  await open('east');
  await walk('east', 4);
  await walk('south', 3);
  await act({ command_type: 'force_door', direction: 'east', character_id: leader.id });
  await walk('east', 7);
  await act({ command_type: 'use_stairs' });
  await walk('north', 1);
  await walk('west', 4);
  await open('west');
  await walk('west', 5);
  await walk('south', 1);
  await walk('west', 4);
  await walk('south', 1);
  await walk('west', 3);
  await walk('north', 1);
  await walk('west', 1);

  const pit = await client.getGame(id);
  const tongue = pit.view.explored
    .flatMap((l) => l.features)
    .find((f) => f.description.includes('iron clapper'));
  if (!tongue) throw Error('The party cannot see the tongue of Mercy.');
  await act({ command_type: 'take_treasure', feature_id: tongue.id });

  await walk('east', 1);
  await walk('south', 1);
  await walk('east', 3);
  await walk('north', 1);
  await walk('east', 4);
  await walk('north', 1);
  await walk('east', 4);
  await open('east');
  await walk('east', 5);
  await walk('south', 1);
  await act({ command_type: 'use_stairs' });
  await walk('west', 6);
  await open('west');
  await walk('west', 1);
  await walk('north', 3);
  await walk('west', 3);
  await open('west');
  await walk('west', 3);
  await walk('south', 4);
  expect((await act({ command_type: 'travel_to_town' })).mode).toBe('victory');
  return id;
}

test('a party without a referee wins the Bell and resumes the barrow after a visit to the Bell', async ({
  crew,
}) => {
  const player = await crew.person('Cy', { origin });
  const { page, client } = player;
  const id = await winBell(player);
  await openGame(page, id);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const dialog = page.getByRole('dialog');
  const go = dialog.getByRole('button', { name: 'Go on', exact: true });
  const inBarrow = page.getByRole('heading', { name: 'Startingdale', exact: true });
  await button('Go on with this party').click();
  await button('Begin ' + barrow).click();
  await expect(dialog).toBeVisible();
  await expect(dialog).not.toContainText(/starts over/i);
  await go.click();
  await expect(inBarrow).toBeVisible();

  await enterDungeon(client, id, 'barrow');
  await send(client, id, { command_type: 'move_party', direction: 'east' });
  await send(client, id, { command_type: 'move_party', direction: 'west' });
  const left = await send(client, id, { command_type: 'travel_to_town' });
  expect(left.view.explored[0]?.cells).toContainEqual([1, 0]);
  const adventures = async () => {
    await button('Game menu').click();
    await page.getByRole('menuitem', { name: 'Adventures', exact: true }).click();
  };
  await adventures();
  const card = page.getByRole('article', { name: bell });
  await expect(card.getByText('Won', { exact: true })).toBeVisible();
  await expect(card).not.toContainText('Starts over');
  await card.getByRole('button', { name: 'Resume ' + bell }).click();
  await go.click();
  await expect(page.getByRole('region', { name: 'Story' })).toContainText('resumes the adventure');
  expect((await client.getGame(id)).view.adventure_name).toBe(bell);

  await adventures();
  await button('Resume ' + barrow).click();
  await go.click();
  await expect(inBarrow).toBeVisible();
  const resumed = await client.getGame(id);
  expect(resumed.view.town_name).toBe('Startingdale');
  expect(resumed.view.explored).toEqual(left.view.explored);
});
