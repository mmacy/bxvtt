import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CatalogProse } from './Parts';

describe('CatalogProse', () => {
  it('sets a pipe table as a table with column and row headers, and the lines around it as paragraphs', () => {
    render(
      <CatalogProse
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

  it('sets a table with no header row without column headers', () => {
    render(<CatalogProse text={'| --- | --- |\n| 2-5 | Snore |'} />);
    const region = screen.getByRole('region', { name: 'Table' });
    expect(within(region).queryAllByRole('columnheader')).toHaveLength(0);
    expect(within(region).getByRole('rowheader', { name: '2-5' })).toBeInTheDocument();
  });

  it('shows markup in the text as text', () => {
    const { container } = render(<CatalogProse text={'<img src=x onerror=alert(1)>\n| <b>a</b> | b |'} />);
    expect(container.querySelector('img, b')).toBeNull();
    expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeInTheDocument();
  });
});
