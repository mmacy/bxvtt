import './cleanup';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { FullMessage } from '../components/FullMessage';

const MESSAGE = 'adventure validation failed:\ncellar level 1: area stair references unknown monster';

describe('FullMessage', () => {
  it('starts closed, and opens to the message with its line breaks', async () => {
    render(<FullMessage message={MESSAGE} />);
    const toggle = screen.getByRole('button', { name: 'Full message' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(/unknown monster/)).not.toBeInTheDocument();
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(/unknown monster/).textContent).toBe(MESSAGE);
  });

  it('starts open when asked, and still closes', async () => {
    render(<FullMessage message={MESSAGE} defaultOpen />);
    const toggle = screen.getByRole('button', { name: 'Full message' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(/unknown monster/)).toBeVisible();
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });
});
