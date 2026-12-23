import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setApi, ShortcutLayer, useIdentity, useTableUi } from '@/app';
import { createFakeApi } from '@/app/testing/renderWithTable';
import { KitProvider } from '@/ui';
import { HomePage } from './HomePage';
import { RulesReference } from './RulesReference';

afterEach(() => {
  useTableUi.getState().reset();
  vi.unstubAllGlobals();
});

describe('RulesReference', () => {
  it('opens the compendium on a page outside any table, and B toggles it', async () => {
    setApi(createFakeApi());
    const user = userEvent.setup();
    render(
      <KitProvider>
        <RulesReference away />
        <ShortcutLayer />
      </KitProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'Rules reference' }));
    expect(await screen.findByRole('dialog', { name: 'Rules reference' })).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: 'b', code: 'KeyB' });
    expect(useTableUi.getState().compendiumOpen).toBe(false);
    fireEvent.keyDown(document.body, { key: 'b', code: 'KeyB' });
    expect(useTableUi.getState().compendiumOpen).toBe(true);
  });

  it('is in the header for a visitor with no profile', async () => {
    const api = createFakeApi();
    api.listPlayableAdventures.mockResolvedValue({ items: [] });
    setApi(api);
    useIdentity.setState({ status: 'anonymous', user: null, token: null });
    const user = userEvent.setup();
    render(
      <KitProvider>
        <MemoryRouter>
          <HomePage />
        </MemoryRouter>
      </KitProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'Rules reference' }));
    expect(await screen.findByRole('dialog', { name: 'Rules reference' })).toBeInTheDocument();
    expect(useIdentity.getState().status).toBe('anonymous');
  });

  it('has its label as the tooltip where the button shows its icon alone', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(max-width: 480px)',
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    setApi(createFakeApi());
    const user = userEvent.setup();
    render(
      <KitProvider>
        <RulesReference away />
      </KitProvider>,
    );
    await user.hover(screen.getByRole('button', { name: 'Rules reference' }));
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Rules reference');
  });
});
