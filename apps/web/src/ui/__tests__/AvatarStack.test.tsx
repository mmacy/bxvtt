import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AvatarStack, avatarsThatFit } from '../components/Avatar';

const users = ['Ruth', 'Ana', 'Theo', 'Mo'].map((name) => ({ id: name, name }));

afterEach(() => vi.restoreAllMocks());

describe('avatarsThatFit', () => {
  it('keeps a place for the count when someone is left out', () => {
    // An avatar is 26 px wide with 4 px between two, so four people take 116 px.
    expect(avatarsThatFit(4, 6, 116, 'sm')).toBe(4);
    expect(avatarsThatFit(4, 6, 115, 'sm')).toBe(2);
    expect(avatarsThatFit(4, 6, 56, 'sm')).toBe(1);
    expect(avatarsThatFit(4, 6, 55, 'sm')).toBe(0);
    expect(avatarsThatFit(1, 6, 26, 'sm')).toBe(1);
  });

  it('counts the people past the most it shows', () => {
    expect(avatarsThatFit(9, 6, 500, 'sm')).toBe(6);
    expect(avatarsThatFit(9, 6, 206, 'sm')).toBe(6);
    expect(avatarsThatFit(9, 6, 205, 'sm')).toBe(5);
  });
});

describe('AvatarStack with fit', () => {
  it('shows who fits and names the rest on the count', () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(60);
    render(<AvatarStack users={users} fit />);
    expect(screen.getByRole('group', { name: '4 at the table' })).toBeInTheDocument();
    expect(screen.getAllByRole('img').map((image) => image.getAttribute('aria-label'))).toEqual([
      'Ruth',
      '3 more',
    ]);
    expect(screen.getByRole('img', { name: '3 more' })).toHaveAttribute('title', 'Ana, Theo, Mo');
  });

  it('shows the count alone when nobody fits beside it', () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(40);
    render(<AvatarStack users={users} fit />);
    expect(screen.getByRole('img', { name: '4 people' })).toHaveTextContent('4');
  });
});
