import './cleanup';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Button } from '../components/Button';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('a tooltip on focus', () => {
  it('opens when the person tabs to its button', async () => {
    const user = userEvent.setup();
    render(<Button tooltip="Play the last round again">Replay last round</Button>);
    await user.tab();
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Play the last round again');
  });

  it('stays shut when a script focuses its button well after the last Tab', async () => {
    const user = userEvent.setup();
    render(
      <>
        <Button>Skip playback</Button>
        <Button tooltip="Play the last round again">Replay last round</Button>
      </>,
    );
    await user.tab();
    expect(screen.getByRole('button', { name: 'Skip playback' })).toHaveFocus();
    // A round plays back for a few seconds before the summary moves focus to its Replay.
    const now = performance.now.bind(performance);
    vi.spyOn(performance, 'now').mockImplementation(() => now() + 3000);
    const replay = screen.getByRole('button', { name: /^Replay last round/ });
    act(() => replay.focus());
    expect(replay).toHaveFocus();
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
  });
});
