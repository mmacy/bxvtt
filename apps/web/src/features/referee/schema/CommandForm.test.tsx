import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import schemas from '../testing/commandSchemas.json';
import { refereeApi, withCommands } from '../testing/helpers';
import { SchemaForm } from './CommandForm';
import type { JsonSchema } from './model';

function render(commandType: 'heal_member' | 'roll_dice') {
  const entry = (schemas as unknown as Record<string, { json_schema: unknown }>)[commandType];
  return renderWithTable(<SchemaForm commandType={commandType} schema={entry?.json_schema as JsonSchema} />, {
    snapshot: withCommands(fixtureSnapshot('exploring', 'referee'), commandType),
    api: refereeApi(),
  });
}

describe('the generated form’s `source` field', () => {
  it('shows it where the schema makes it a choice, as for the kind of healing', () => {
    render('heal_member');
    expect(screen.getByRole('combobox', { name: /Kind of healing/ })).toBeVisible();
  });

  it('hides it where it is a note about who issued the command', () => {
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
    // The captured schema predates bxapi 0.10.0's `spell_ids`, so the test adds the field as 0.10.0 states it.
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
