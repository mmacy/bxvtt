import './cleanup';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Literal } from '../components/Literal';

describe('Literal', () => {
  it('shows an authored string exactly as written, in a code element', () => {
    render(
      <p>
        Set <Literal>laid_to_rest</Literal>
      </p>,
    );
    const code = screen.getByText('laid_to_rest');
    expect(code.tagName).toBe('CODE');
    expect(code).toHaveTextContent(/^laid_to_rest$/);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('is a keyboard button named by its text when it links somewhere', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<Literal onClick={onClick}>priory.sluice</Literal>);
    const button = screen.getByRole('button', { name: 'priory.sluice' });
    await user.tab();
    expect(button).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
