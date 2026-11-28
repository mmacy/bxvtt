import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Prose } from './Parts';

describe('Prose', () => {
  it('sets a pipe table as a table with column and row headers, and the lines around it as paragraphs', () => {
    render(
      <Prose
        text={
          'Behaviour: Roll for each subject.\nSubject Behaviour\n| 2d6 | Behaviour |\n| --- | --- |\n| 2-5 | Attack caster’s group |\n| 6-8 | No action |'
        }
      />,
    );
    const region = screen.getByRole('region', { name: 'Table: 2d6, Behaviour' });
    const table = within(region).getByRole('table');
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent),
    ).toEqual(['2d6', 'Behaviour']);
    expect(
      within(table)
        .getAllByRole('rowheader')
        .map((cell) => cell.textContent),
    ).toEqual(['2-5', '6-8']);
    expect(
      within(table)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual(['Attack caster’s group', 'No action']);
    expect(screen.getByText('Subject Behaviour').tagName).toBe('P');
    expect(screen.queryByText(/---/)).toBeNull();
  });
});
