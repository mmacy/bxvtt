import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Button } from '../components/Button';
import { TableLayout, useCloseDock } from '../layout/TableLayout';

function Control() {
  const closeDock = useCloseDock();
  return <Button onClick={closeDock}>Center map</Button>;
}

function layout() {
  return render(<TableLayout topBar={<span>Top</span>} stage={<div>Stage</div>} dock={<Control />} />);
}

function narrow(matches: boolean) {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query) =>
      ({
        matches,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList,
  );
}

afterEach(() => vi.restoreAllMocks());

describe('the dock on a narrow screen', () => {
  it('closes the drawer when a control in it asks, so the stage behind it shows', async () => {
    narrow(true);
    const user = userEvent.setup();
    layout();
    await user.click(screen.getByRole('button', { name: 'Open table panels' }));
    expect(screen.getByRole('dialog', { name: 'Table panels' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Center map' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('leaves the dock where it is when it sits beside the stage', async () => {
    narrow(false);
    const user = userEvent.setup();
    layout();
    await user.click(screen.getByRole('button', { name: 'Center map' }));
    expect(screen.getByRole('button', { name: 'Center map' })).toBeVisible();
  });
});
