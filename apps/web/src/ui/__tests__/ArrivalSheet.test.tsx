import './cleanup';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ArrivalSheet } from '../components/ArrivalSheet';

const dungeon = { name: 'The Old Saltworks', text: 'A square adit is cut into the cliff.' };
const level = {
  name: 'The Brine Galleries',
  text: 'The gallery runs straight back.\n\nWater drips into water.',
};

describe('ArrivalSheet', () => {
  it('names each place in a heading at the level the surface asks for, inside a group named "Players read"', () => {
    render(<ArrivalSheet form="feed" headingLevel={4} showSingleHeading={false} places={[dungeon, level]} />);
    const sheet = screen.getByRole('group', { name: 'Players read' });
    expect(
      within(sheet)
        .getAllByRole('heading', { level: 4 })
        .map((heading) => heading.textContent),
    ).toEqual(['The Old Saltworks', 'The Brine Galleries']);
    expect(within(sheet).getByText('Water drips into water.')).toBeInTheDocument();
  });

  it('prints a lone place without its heading when the element above already names it', () => {
    render(<ArrivalSheet form="card" headingLevel={3} showSingleHeading={false} places={[level]} />);
    expect(screen.getByRole('group', { name: 'Players read' })).toHaveTextContent(
      'The gallery runs straight back.',
    );
    expect(screen.queryByRole('heading')).toBeNull();
  });

  it('keeps a lone place’s heading when nothing above names it, as the title on the Now tab only', () => {
    const { rerender } = render(
      <ArrivalSheet form="dock" headingLevel={3} showSingleHeading places={[level]} />,
    );
    expect(screen.getByRole('heading', { level: 3, name: 'The Brine Galleries' }).className).toMatch(/title/);
    for (const form of ['card', 'feed'] as const) {
      rerender(<ArrivalSheet form={form} headingLevel={3} showSingleHeading places={[level]} />);
      expect(screen.getByRole('heading', { level: 3, name: 'The Brine Galleries' }).className).not.toMatch(
        /title/,
      );
    }
  });

  it('makes the first of two places the sheet’s title', () => {
    render(<ArrivalSheet form="feed" headingLevel={4} showSingleHeading={false} places={[dungeon, level]} />);
    const [first, second] = screen.getAllByRole('heading', { level: 4 });
    expect(first?.className).toMatch(/title/);
    expect(second?.className).not.toMatch(/title/);
  });

  it('leaves out a place with no text, and draws nothing when no place has any', () => {
    const { container, rerender } = render(
      <ArrivalSheet
        form="feed"
        headingLevel={4}
        showSingleHeading={false}
        places={[{ name: 'The Gull Tower', text: '  ' }, level]}
      />,
    );
    expect(screen.queryByRole('heading')).toBeNull();
    expect(screen.queryByText('The Gull Tower')).toBeNull();
    rerender(
      <ArrivalSheet
        form="feed"
        headingLevel={4}
        showSingleHeading
        places={[{ name: 'The Gull Tower', text: '' }]}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('is no named group where the reader is a player', () => {
    render(
      <ArrivalSheet
        form="card"
        headingLevel={3}
        showSingleHeading={false}
        places={[dungeon]}
        named={false}
      />,
    );
    expect(screen.getByText(dungeon.text)).toBeInTheDocument();
    expect(screen.queryByRole('group')).toBeNull();
  });
});
