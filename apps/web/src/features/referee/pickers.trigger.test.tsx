import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import bell from '../../../../../adventures/the-drowned-bell.json';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { asAdventure, type Adventure } from './model/adventure';
import { TriggerPicker } from './pickers';

const adventure = asAdventure(bell.payload as unknown as Record<string, unknown>) as Adventure;

describe('the trigger picker', () => {
  it('describes each trigger as Fired or Waiting, as the Quests tab badges do', async () => {
    const { user } = renderWithTable(
      <TriggerPicker value={null} onChange={() => {}} adventure={adventure} fired={['landing']} />,
    );
    await user.click(screen.getByRole('combobox'));
    expect(await screen.findByRole('option', { name: /Landing/ })).toHaveTextContent('Fired');
    expect(screen.getByRole('option', { name: /Gashnak falls/ })).toHaveTextContent('Waiting');
    expect(screen.queryByText('Not fired')).toBeNull();
  });
});
