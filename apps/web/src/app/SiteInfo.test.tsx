import type { Health } from '@bxvtt/shared/protocol';
import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setApi } from './api';
import { useIdentity } from './identity';
import { resetServerVersions } from './serverVersions';
import { DOCS_URL, LICENSE_PATH, SiteInfo } from './SiteInfo';
import { createFakeApi } from './testing/renderWithTable';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('SiteInfo', () => {
  it('links to the documentation, opens it in a new tab, and names the link', () => {
    render(<SiteInfo />);
    const link = screen.getByRole('link', { name: /^Docs/ });
    expect(link).toHaveAttribute('href', 'https://mmacy.github.io/bxvtt/');
    expect(DOCS_URL).toBe('https://mmacy.github.io/bxvtt/');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link.getAttribute('rel')).toMatch(/noreferrer/);
    expect(link).toHaveAccessibleName(/^Docs\s*\(opens in a new tab\)$/);
  });

  it('links to the Open Game License in a new tab, on the page and in the tool rail', () => {
    const names = {
      page: /^Open Game License\s*\(opens in a new tab\)$/,
      stack: /^OGL\s*\(Open Game License\)\s*\(opens in a new tab\)$/,
    };
    for (const layout of ['page', 'stack'] as const) {
      const { unmount } = render(<SiteInfo layout={layout} />);
      const link = screen.getByRole('link', { name: names[layout] });
      expect(link).toHaveAttribute('href', LICENSE_PATH);
      expect(LICENSE_PATH).toBe('/license');
      expect(link).toHaveAttribute('target', '_blank');
      unmount();
    }
    // The rail shows the short name, and the accessible name starts with it.
    render(<SiteInfo layout="stack" />);
    expect(screen.getByRole('link', { name: names.stack }).textContent).toMatch(/^OGL/);
  });

  it('shows the short license name on one line below the phone breakpoint', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(max-width: 640px)',
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    render(<SiteInfo />);
    expect(screen.getByRole('link', { name: /^OGL\s*\(Open Game License\)/ })).toBeInTheDocument();
  });

  it('shows the bxvtt version alone, named, until the game service versions are known', () => {
    vi.stubGlobal('__BXVTT_VERSION__', '9.8.7');
    render(<SiteInfo />);
    expect(screen.getByText('bxvtt 9.8.7')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.queryByText(/bxapi/)).toBeNull();
    // A screen reader gets the words, not the letter.
    expect(screen.getByText('bxvtt version 9.8.7')).toBeInTheDocument();
  });

  it('shows the root package version under the test configuration, as a name over its version in the rail', () => {
    render(<SiteInfo layout="stack" />);
    expect(__BXVTT_VERSION__).toMatch(/^\d+\.\d+\.\d+/);
    expect(screen.getByText('bxvtt')).toBeInTheDocument();
    expect(screen.getByText(__BXVTT_VERSION__)).toBeInTheDocument();
  });
});

describe('SiteInfo versions from the health route', () => {
  const META: NonNullable<Health['bxapi']['meta']> = {
    api_version: '0.40.1',
    engine_version: '2.17.0',
    schema_version: 1,
    auth_enabled: true,
    role: 'referee',
    storage: { used_bytes: 0, max_bytes: null },
  };

  function health(meta: Health['bxapi']['meta']): Health {
    return {
      status: 'ok',
      version: '9.8.7',
      uptime_seconds: 1,
      bxapi: { reachable: true, outdated: false, meta, error: null },
    };
  }

  function signIn(token: string | null) {
    useIdentity.setState({ status: token === null ? 'anonymous' : 'ready', token, user: null });
  }

  beforeEach(() => {
    vi.stubGlobal('__BXVTT_VERSION__', '9.8.7');
    resetServerVersions();
  });

  afterEach(() => {
    useIdentity.setState({ status: 'unknown', token: null, user: null });
  });

  it('names bxapi and osrlib after the bxvtt version on one line, and says all three to a screen reader', async () => {
    const api = createFakeApi();
    api.health.mockResolvedValue(health(META));
    setApi(api);
    signIn('bxt_sam');
    render(<SiteInfo />);
    expect(await screen.findByText('osrlib 2.17.0')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByText('bxvtt 9.8.7')).toBeInTheDocument();
    expect(screen.getByText('bxapi 0.40.1')).toBeInTheDocument();
    expect(
      screen.getByText('bxvtt version 9.8.7, bxapi version 0.40.1, osrlib version 2.17.0'),
    ).toBeInTheDocument();
  });

  it('puts each name over its version in the rail', async () => {
    const api = createFakeApi();
    api.health.mockResolvedValue(health(META));
    setApi(api);
    signIn('bxt_sam');
    render(<SiteInfo layout="stack" />);
    expect(await screen.findByText('0.40.1')).toBeInTheDocument();
    for (const text of ['bxvtt', '9.8.7', 'bxapi', 'osrlib', '2.17.0']) {
      expect(screen.getByText(text)).toBeInTheDocument();
    }
  });

  it('shows the bxvtt version alone when the health has no meta, as it does before sign-in', async () => {
    const api = createFakeApi();
    api.health.mockResolvedValue(health(null));
    setApi(api);
    signIn(null);
    render(<SiteInfo />);
    await waitFor(() => expect(api.health).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/bxapi/)).toBeNull();
    expect(screen.getByText('bxvtt version 9.8.7')).toBeInTheDocument();
  });

  it('shows the bxvtt version alone when the server is down', async () => {
    const api = createFakeApi();
    api.health.mockRejectedValue(new TypeError('Failed to fetch'));
    setApi(api);
    signIn('bxt_sam');
    render(<SiteInfo />);
    await waitFor(() => expect(api.health).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/osrlib/)).toBeNull();
    expect(screen.getByText('bxvtt 9.8.7')).toBeInTheDocument();
  });

  it('reads once for every screen of the page load, and again after sign-in', async () => {
    const api = createFakeApi();
    api.health.mockResolvedValueOnce(health(null)).mockResolvedValue(health(META));
    setApi(api);
    signIn(null);
    const first = render(<SiteInfo />);
    await waitFor(() => expect(api.health).toHaveBeenCalledTimes(1));
    first.unmount();
    render(<SiteInfo layout="stack" />);
    expect(api.health).toHaveBeenCalledTimes(1);
    act(() => signIn('bxt_sam'));
    expect(await screen.findByText('2.17.0')).toBeInTheDocument();
    expect(api.health).toHaveBeenCalledTimes(2);
  });

  it('keeps the versions when the user returns to a token before the read for the other token answers', async () => {
    const api = createFakeApi();
    let answerAnonymous: (health: Health) => void = () => {};
    api.health
      .mockResolvedValueOnce(health(META))
      .mockReturnValueOnce(new Promise<Health>((resolve) => (answerAnonymous = resolve)));
    setApi(api);
    signIn('bxt_sam');
    render(<SiteInfo />);
    expect(await screen.findByText('osrlib 2.17.0')).toBeInTheDocument();
    act(() => signIn(null));
    // A signed-out page shows no versions that it read for the user.
    expect(screen.queryByText('osrlib 2.17.0')).toBeNull();
    act(() => signIn('bxt_sam'));
    await act(async () => answerAnonymous(health(null)));
    expect(screen.getByText('osrlib 2.17.0')).toBeInTheDocument();
    expect(api.health).toHaveBeenCalledTimes(2);
  });

  it('waits for the stored identity before it reads', () => {
    const api = createFakeApi();
    api.health.mockResolvedValue(health(META));
    setApi(api);
    render(<SiteInfo />);
    expect(api.health).not.toHaveBeenCalled();
  });
});
