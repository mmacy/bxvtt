import { BxvttProblemError } from '@bxvtt/shared/client';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { setApi } from '@/app';
import { createFakeApi, resetAppState } from '@/app/testing/renderWithTable';
import { KitProvider } from '@/ui';
import rules from './fixtures/rules.json';
import { LicensePage } from './LicensePage';

function renderPage() {
  return render(
    <KitProvider>
      <MemoryRouter initialEntries={['/license']}>
        <LicensePage />
      </MemoryRouter>
    </KitProvider>,
  );
}

describe('LicensePage', () => {
  beforeEach(() => {
    resetAppState();
  });

  it('shows the license exactly as served, with the links of every page', async () => {
    const api = createFakeApi();
    api.rules.mockImplementation(((path: string) =>
      path === 'license' ? Promise.resolve(rules.license) : Promise.reject(new Error(path))) as never);
    setApi(api);
    renderPage();
    expect(await screen.findByRole('heading', { name: rules.license.name })).toBeInTheDocument();
    expect(screen.getByLabelText('License text').textContent).toBe(rules.license.text);
    expect(screen.getByRole('link', { name: /^Open Game License/ })).toHaveAttribute('href', '/license');
  });

  it('offers to try again when the license fails to load', async () => {
    const api = createFakeApi();
    api.rules.mockRejectedValueOnce(
      new BxvttProblemError({
        type: 'about:blank',
        title: 'Down',
        status: 503,
        code: 'bxapi_unavailable',
        detail: 'down',
      }),
    );
    api.rules.mockResolvedValue(rules.license as never);
    setApi(api);
    renderPage();
    expect(await screen.findByText(/Couldn.t load the license/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: rules.license.name })).toBeInTheDocument();
  });
});
