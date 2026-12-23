import { render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AvatarStack } from './Avatar';

afterEach(() => vi.restoreAllMocks());

describe('AvatarStack', () => {
  const users = [
    { id: 'a', name: 'Ana', color: '#e69f00', presence: 'online' as const },
    { id: 'b', name: 'Ben', color: '#56b4e9', presence: 'online' as const },
    { id: 'c', name: 'Cy', color: '#009e73', presence: 'away' as const },
  ];

  it('asks its parent for the width of everyone', () => {
    const { rerender } = render(<AvatarStack users={users.slice(0, 2)} label="In the game" fit />);
    const stack = screen.getByRole('group', { name: 'In the game' });
    const before = parseFloat(stack.style.width);
    rerender(<AvatarStack users={users} label="In the game" fit />);
    expect(parseFloat(stack.style.width)).toBeGreaterThan(before);
  });

  it('says that someone it leaves out is away', () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(60);
    render(<AvatarStack users={users} label="In the game" fit />);
    const count = within(screen.getByRole('group', { name: 'In the game' })).getByRole('img', {
      name: /, 1 away$/,
    });
    expect(count.title).toContain('Cy (away)');
  });
});
