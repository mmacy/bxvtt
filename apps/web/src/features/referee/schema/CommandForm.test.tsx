import { BxvttProblemError } from '@bxvtt/shared/client';
import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import schemas from '../testing/commandSchemas.json';
import { commandResult, refereeApi, withCommands } from '../testing/helpers';
import { SchemaForm } from './CommandForm';
import type { JsonSchema } from './model';

function render(commandType: 'heal_member' | 'roll_dice') {
  const entry = (schemas as unknown as Record<string, { json_schema: unknown }>)[commandType];
  const api = refereeApi();
  const rendered = renderWithTable(
    <SchemaForm commandType={commandType} schema={entry?.json_schema as JsonSchema} />,
    { snapshot: withCommands(fixtureSnapshot('exploring', 'referee'), commandType), api },
  );
  return { ...rendered, api };
}

describe('the generated form’s `source` field', () => {
  it('hides the note about who issued the command, and shows the kind of healing', () => {
    render('heal_member');
    expect(screen.getByRole('combobox', { name: /Kind of healing/ })).toBeVisible();
    expect(screen.queryByText('Source')).toBeNull();
  });

  it('hides it on a command whose only choice is the note', () => {
    render('roll_dice');
    expect(screen.queryByText('Source')).toBeNull();
  });
});

describe('the spells on a granted scroll', () => {
  function renderGrant(itemId: string) {
    const api = refereeApi();
    const rules = api.rules.getMockImplementation();
    api.rules.mockImplementation((path: string, query?: Record<string, string | number | undefined>) =>
      path === 'magic-items'
        ? Promise.resolve({
            items: [
              { id: 'spell_scroll_1', name: 'Spell Scroll (1 spell)', category: 'scroll' },
              { id: 'sword_plus_1', name: 'Sword +1', category: 'sword' },
            ],
            total: 2,
            limit: 200,
            offset: 0,
          })
        : (rules?.(path, query) ?? Promise.reject(new Error(path))),
    );
    // The test states `spell_ids` itself, so it doesn't depend on the captured schema's limits.
    const entry = (schemas as unknown as Record<string, { json_schema: JsonSchema }>).grant_item;
    const schema = structuredClone(entry?.json_schema ?? {}) as JsonSchema & {
      properties: Record<string, unknown>;
    };
    schema.properties.spell_ids = {
      type: 'array',
      items: { type: 'string' },
      maxItems: 7,
      title: 'Spell Ids',
    };
    return renderWithTable(
      <SchemaForm commandType="grant_item" schema={schema} initial={{ item_id: itemId }} />,
      { snapshot: withCommands(fixtureSnapshot('exploring', 'referee'), 'grant_item'), api },
    );
  }

  it('shows the field, with its help, only for an item the catalog lists as a scroll', async () => {
    const { user } = renderGrant('spell_scroll_1');
    await user.click(await screen.findByRole('button', { name: 'Spells on the scroll' }));
    expect(screen.getByText('Leave it empty to roll the spells.')).toBeVisible();
  });

  it('leaves the field out for any other item', async () => {
    renderGrant('sword_plus_1');
    expect(await screen.findByText('Receiver')).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByText('Spells on the scroll')).toBeNull();
  });
});

describe('the battlefield form', () => {
  it('labels the map fields in the game words and sends a valid body', async () => {
    const entry = (schemas as unknown as Record<string, { json_schema: unknown }>).set_battlefield;
    const snapshot = withCommands(fixtureSnapshot('exploring', 'referee'), 'set_battlefield');
    const api = refereeApi();
    api.sendCommand.mockResolvedValue(commandResult(snapshot));
    const { user } = renderWithTable(
      <SchemaForm commandType="set_battlefield" schema={entry?.json_schema as JsonSchema} />,
      { snapshot, api },
    );
    // The map's own text, not a field name with a full stop.
    expect(await screen.findByText('How many squares from west to east.')).toBeVisible();
    await user.type(screen.getByRole('spinbutton', { name: /^Width/ }), '6');
    await user.type(screen.getByRole('spinbutton', { name: /^Height/ }), '4');
    const [partyX, partyY, monsterX, monsterY] = screen
      .getAllByRole('spinbutton', { name: /^(Column|Row)/ })
      .slice(2);
    await user.type(partyX as HTMLElement, '1');
    await user.type(partyY as HTMLElement, '1');
    await user.type(monsterX as HTMLElement, '4');
    await user.type(monsterY as HTMLElement, '2');
    await user.click(screen.getByRole('button', { name: 'Set battlefield' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        {
          command_type: 'set_battlefield',
          battlefield: { width: 6, height: 4, origin: [0, 0], blocked: [], walls: [], exits: [] },
          party_anchor: [1, 1],
          monster_anchor: [4, 2],
        },
        expect.any(Number),
      ),
    );
  });
});

describe('dice that the game refuses', () => {
  it('says so on the field that has them, in place of the outcome, until the field changes', async () => {
    const { user, api } = render('roll_dice');
    api.sendCommand.mockRejectedValueOnce(
      new BxvttProblemError({
        type: 'about:blank',
        title: 'Unprocessable Entity',
        status: 422,
        code: 'validation_error',
        detail: 'The request failed validation. See `errors` for each field.',
        errors: [{ path: ['roll_dice', 'expression'], message: 'for developers', type: 'dice_invalid' }],
      }),
    );
    const dice = screen.getByRole('textbox');
    await user.type(dice, 'abc');
    await user.click(screen.getByRole('button', { name: /^Roll/ }));
    const sentence = "The game can't roll these dice. Write them as 2d6, 1d6+1, or 1d6x100.";
    expect(await screen.findByRole('alert')).toHaveTextContent(sentence);
    expect(screen.queryByText(/Check what you entered/)).toBeNull();
    await user.type(dice, 'd');
    expect(screen.queryByText(sentence)).toBeNull();
  });
});
