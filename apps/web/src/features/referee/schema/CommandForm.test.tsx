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
