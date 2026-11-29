import './cleanup';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { FullMessage } from '../components/FullMessage';

describe('FullMessage', () => {
  it('starts closed and shows the message when the reader opens it', async () => {
    const user = userEvent.setup();
    render(<FullMessage message="save document failed validation: party.0.hp" />);
    const trigger = screen.getByRole('button', { name: 'Full message' });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(/party\.0\.hp/)).toBeNull();
    await user.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('save document failed validation: party.0.hp')).toBeInTheDocument();
  });
});
