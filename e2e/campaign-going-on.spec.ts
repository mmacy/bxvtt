import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { campaignServer } from './support/campaign';
import { REPO_ROOT } from './support/env';
import { expect, test } from './support/fixtures';
import { openGame, reedLanding, startGameWithNoReferee } from './support/game';
import { partyActions } from './support/map';

const origin = campaignServer(8686, shortBell);
const barrow = 'The Barrow of the Forgotten King';

// In this copy the party wins on its return from the priory.
function shortBell(dir: string) {
  const file = 'the-drowned-bell.json';
  const doc = JSON.parse(readFileSync(resolve(REPO_ROOT, 'adventures', file), 'utf8')) as {
    payload: {
      quests: {
        concludes_adventure: boolean;
        objectives: { when: { conditions: unknown[] } }[];
        rewards: unknown[];
      }[];
    };
  };
  const quest = doc.payload.quests.find((q) => q.concludes_adventure);
  const home = quest?.objectives.at(-1);
  if (!quest || !home) throw new Error('Missing return to Hollin Ferry');
  home.when.conditions = [];
  quest.objectives = [home];
  quest.rewards.shift();
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, file), JSON.stringify(doc));
  copyFileSync(resolve(REPO_ROOT, 'adventures/the-second-ram.json'), join(dir, 'the-second-ram.json'));
}

test('both friends see why they cannot return to the Bell before they agree to go on', async ({ crew }) => {
  const cy = await crew.person('Cy', { origin });
  const ben = await crew.person('Ben', { origin });
  const { tableId } = await startGameWithNoReferee({ starter: cy, friends: [ben], grid: 'default' });
  for (const actor of [cy, ben]) await openGame(actor.page, tableId);
  const { page } = cy;
  const dialog = page.getByRole('dialog');
  await partyActions(page).getByRole('button', { name: 'Set out' }).click();
  await dialog.getByRole('button', { name: 'Set out' }).click();
  await page.getByRole('button', { name: 'Return to town' }).click();
  await page.getByRole('button', { name: 'Go on with this party' }).click();
  await page.getByRole('button', { name: 'Begin The Second Ram' }).click();
  const warning =
    "The party can't return to The Drowned Bell. This adventure has no place on the party's map.";
  await expect(dialog).toContainText(warning);
  await dialog.getByRole('button', { name: 'Go on' }).click();
  const vote = ben.page.getByRole('group', { name: /Asked by Cy.*The Second Ram/ });
  await expect(vote).toContainText(warning);
  await expect(vote).not.toContainText('starts over');
});

test('two friends win the Bell and take their party into the barrow', async ({ crew }) => {
  const cy = await crew.person('Cy', { origin });
  const ben = await crew.person('Ben', { origin });
  const { page, client } = cy;
  await client.addPlayableAdventure(reedLanding());
  const { tableId } = await startGameWithNoReferee({ starter: cy, friends: [ben], grid: 'default' });
  await client.createSave(tableId, 'At the ferry');
  for (const actor of [cy, ben]) await openGame(actor.page, tableId);
  const menu = page.getByRole('button', { name: 'Game menu' });
  await menu.click();
  await page.getByText('Leave adventure', { exact: true }).click();
  await page.getByRole('button', { name: /Begin .*Reed Landing/ }).click();
  await expect(page.getByRole('dialog')).toContainText('Added by Cy');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Go on' }).click();
  const question = ben.page.getByRole('group', { name: /Asked by Cy.*Reed Landing/ });
  await expect(question).toContainText('Added by Cy');
  await question.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('article', { name: 'The Reed Landing' })).toContainText('Ben declines.');

  await page.getByRole('link', { name: 'Back' }).click();
  await partyActions(page).getByRole('button', { name: 'Set out' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Set out' }).click();
  await page.getByRole('button', { name: 'Return to town' }).click();
  const go = page.getByRole('button', { name: 'Go on with this party' });
  await expect(go).toBeVisible();
  const party = async () =>
    (await client.getGame(tableId)).view.party.map(({ name, inventory }) => ({ name, inventory }));
  const before = await party();
  await go.click();
  await page.getByRole('button', { name: 'Begin ' + barrow }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Go on' }).click();
  await expect(page.getByText('Waiting for Ben to agree.')).toBeVisible();
  await ben.page
    .getByRole('group', { name: /Asked by Cy.*Barrow/ })
    .getByRole('button', { name: 'Go on' })
    .click();
  for (const actor of [cy, ben])
    await expect(actor.page.getByRole('heading', { name: new RegExp(barrow) })).toBeVisible();
  expect(await party()).toEqual(before);
  await expect(page.getByRole('region', { name: 'Story' })).toContainText('A plundered barrow');

  await menu.click();
  await page.getByText('Adventures', { exact: true }).click();
  await expect(page.getByRole('article', { name: 'The Drowned Bell' })).toContainText('Won');
  await page.getByRole('button', { name: 'Read the journal of The Drowned Bell' }).click();
  await expect(page.getByRole('dialog')).toContainText('the iron tongue');
});
