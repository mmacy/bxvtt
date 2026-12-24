/**
 * What an adventure's author wrote for a trap, a hazard, and a lasting effect, as a person alone reads it on a phone: in the
 * story, in the party, and on a character's sheet.
 */
import { adventureFile } from './support/adventure';
import { expect, test } from './support/fixtures';
import { startGameWithNoReferee } from './support/game';
import { clickSquare } from './support/map';
import { enterDungeon, send } from './support/table';

const SPRUNG = 'The flagstone tilts, and a dart hisses out of the wall.';
const COLD = 'A cold weight settles on the party.';
const LONG = 'The long and bitter curse of the drowned abbot of Sallow End and of all his silent brothers';
const BRIEF = 'The chill of the crypt';

const entering = (area_id: string) => ({
  pattern_type: 'area_entered',
  dungeon_id: 'crypt',
  level_number: 1,
  area_id,
});
const hazard = (effect: object, text = '') => ({
  command_type: 'apply_hazard',
  character_ids: ['@party'],
  text,
  effect,
});

/** A crypt whose hall has a trap, whose niche has a hazard with no text, and whose vault lays two lasting effects. */
const CRYPT = adventureFile({
  name: 'The Abbot under Sallow End',
  party: { min_level: 3, max_level: 3, min_size: 3, max_size: 4 },
  dungeons: [
    {
      id: 'crypt',
      name: 'The crypt',
      levels: [
        {
          number: 1,
          width: 4,
          height: 1,
          entrance: [0, 0],
          edges: Object.fromEntries([1, 2, 3].map((x) => [`${x},0:west`, { kind: 'open' }])),
          areas: [
            { id: 'stair', name: 'Stair', description: 'The steps are wet.', cells: [[0, 0]] },
            {
              id: 'hall',
              name: 'Hall',
              description: 'Candles line the hall.',
              cells: [[1, 0]],
              trap: {
                kind: 'room',
                trigger: 'enter',
                affects: 'triggerer',
                chance_in_six: 6,
                effect: { damage_dice: '1d2' },
                sprung_text: SPRUNG,
              },
            },
            { id: 'niche', name: 'Niche', description: 'The niche is empty.', cells: [[2, 0]] },
            { id: 'vault', name: 'Vault', description: 'The abbot lies here.', cells: [[3, 0]] },
          ],
        },
      ],
    },
  ],
  quests: [],
  triggers: [
    {
      id: 'thorns',
      when: entering('niche'),
      consequences: [hazard({ damage_dice: '1d2' })],
    },
    {
      id: 'curses',
      when: entering('vault'),
      consequences: [
        hazard(
          {
            modifier: {
              id: 'abbot_curse',
              label: LONG,
              modifiers: [
                { kind: 'attack_bonus', value: -2 },
                { kind: 'save_bonus', value: -1, save_categories: ['breath', 'wands'] },
              ],
            },
          },
          COLD,
        ),
        hazard({
          modifier: {
            id: 'chill',
            label: BRIEF,
            modifiers: [{ kind: 'ac_bonus', value: -1 }],
            duration_unit: 'turn',
            duration_amount: 1,
          },
        }),
      ],
    },
  ],
});

test("a trap, a hazard, and a lasting effect have their author's words on a phone", async ({ crew }) => {
  const wren = await crew.person('Wren', { viewport: { width: 390, height: 844 } });
  const { client, page } = wren;
  const { adventure } = await client.addPlayableAdventure(JSON.parse(CRYPT));
  const { tableId, game } = await startGameWithNoReferee({ starter: wren, adventure: adventure.id });
  await enterDungeon(client, tableId, 'crypt');
  const first = game.view.party[0]?.name ?? '';
  await page.goto(`/tables/${tableId}`);
  // The line beside the actions shows the author's words whole, and a tap to read them doesn't take them away.
  const line = page.locator('[data-status-line]');
  const words = async (text: string) => {
    await expect(line).toContainText(text);
    await expect(line).toHaveAttribute('data-whole');
    await line.click();
    await page.waitForTimeout(300);
    await expect(line).toContainText(text);
  };
  await expect(page.getByRole('heading', { name: 'Stair' })).toBeVisible();
  await clickSquare(page, 1, 0);
  await words(SPRUNG);
  for (let step = 1; step < 3; step += 1)
    await send(client, tableId, { command_type: 'move_party', direction: 'east' });
  await expect(page.getByRole('heading', { name: 'Vault' })).toBeVisible();

  await page.getByRole('button', { name: 'Open panels' }).click();
  await page.getByRole('tab', { name: /^Story/ }).click();
  const story = page.getByRole('region', { name: 'Story' });
  // The author's words come once, and what the trap did comes after them.
  await expect(story.getByText(SPRUNG)).toHaveCount(1);
  await expect(story.getByText(/^A trap springs/)).toHaveCount(0);
  await expect(story.getByText(COLD)).toHaveCount(1);
  // The hazard in the niche has no text, and the damage says who was hurt.
  await expect(story.getByText(/hazard/i)).toHaveCount(0);
  for (const { name } of game.view.party)
    await expect(story.getByText(new RegExp(`^${name} takes \\d damage\\.$`)).first()).toBeAttached();
  await expect(story.getByText(`${BRIEF} falls on ${first}.`)).toHaveCount(1);

  await page.getByRole('tab', { name: /^Party/ }).click();
  const row = page.getByRole('button', { name: first });
  await expect(row).toHaveAccessibleDescription(new RegExp(`${LONG}, ${BRIEF}`));
  await row.click();
  const sheet = page.getByRole('dialog', { name: first });
  const effects = sheet.getByRole('list', { name: 'Active effects' });
  await expect(effects).toContainText(LONG);
  await expect(effects).toContainText('−2 to hit');
  await expect(effects).toContainText('−1 to saving throws against dragon breath and magic wands');
  await expect(effects).toContainText('Armour class worse by 1');
  // The long label wraps, and nothing of it is past the edge of the sheet.
  const wide = await effects.evaluate((list) => {
    const edge = list.getBoundingClientRect().right;
    return [...list.querySelectorAll('*')].filter((part) => part.getBoundingClientRect().right > edge + 1)
      .length;
  });
  expect(wide).toBe(0);

  await send(client, tableId, { command_type: 'rest', kind: 'turn' });
  await expect(effects).not.toContainText(BRIEF);
  await expect(effects).toContainText(LONG);
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: /^Story/ }).click();
  await expect(story.getByText(`${BRIEF} on ${first} ends.`)).toHaveCount(1);
});
