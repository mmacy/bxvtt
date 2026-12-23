import type { User } from '@bxvtt/shared/protocol';
import { expect, it, vi } from 'vitest';

const ana: User = { id: 'usr_ana', name: 'Ana', color: '#3fa7d6', created_at: '2026-11-22T05:00:00Z' };

// The app's own client takes `fetch` when its module loads.
const send = vi.hoisted(() => {
  const mock = vi.fn<typeof fetch>();
  globalThis.fetch = mock;
  return mock;
});
const { getApi } = await import('./api');
const { useIdentity } = await import('./identity');

function refuse(code: string): void {
  send.mockResolvedValueOnce(
    Response.json({ type: 'about:blank', title: '', status: 401, code, detail: '' }, { status: 401 }),
  );
}

it('forgets the user as soon as any request hears that the sign-in ended', async () => {
  useIdentity.getState().adopt('bxt_ana', ana);
  refuse('unauthorized');
  await expect(getApi().listCharacters()).rejects.toThrow();
  expect(useIdentity.getState()).toMatchObject({
    status: 'anonymous',
    token: null,
    notice: 'forgotten',
    ended: { title: 'This browser is signed out', detail: 'Open your return link to play here again.' },
  });
});

it('keeps a newer sign-in when the answer is about the one before', async () => {
  useIdentity.getState().adopt('bxt_old', ana);
  refuse('signed_out_elsewhere');
  const request = getApi().listCharacters();
  useIdentity.getState().adopt('bxt_new', ana);
  await expect(request).rejects.toThrow();
  expect(useIdentity.getState()).toMatchObject({ status: 'ready', token: 'bxt_new', notice: null });
});
