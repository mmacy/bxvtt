/**
 * The versions of the game service that this server runs, for the version line. They come from `bxapi.meta` in
 * `GET /api/health`, which the server sends only to a request with a user's token, so the line reads them once
 * per page load and once more after each sign-in.
 */
import { useEffect } from 'react';
import { create } from 'zustand';
import { getApi } from './api';
import { useIdentity } from './identity';

/** The versions of the game service, or `null` when they aren't known. */
export interface ServerVersions {
  /** The bxapi version. */
  bxapi: string;
  /** The osrlib version. */
  osrlib: string;
}

interface VersionsState {
  /** The token of the identity that the last read used, or `null` for an anonymous read. `undefined` before any read. */
  readFor: string | null | undefined;
  versions: ServerVersions | null;
}

const useVersionsStore = create<VersionsState>()(() => ({ readFor: undefined, versions: null }));

/** The token of the read in flight, so a second screen that mounts meanwhile doesn't start another. */
let pending: { token: string | null } | null = null;

/** Forgets what the page read. Tests call it between cases. */
export function resetServerVersions(): void {
  pending = null;
  useVersionsStore.setState({ readFor: undefined, versions: null });
}

function read(token: string | null): void {
  const { readFor } = useVersionsStore.getState();
  if (readFor === token) {
    // The store already holds this token's versions, so a read for another token still in flight is stale.
    pending = null;
    return;
  }
  if (pending !== null && pending.token === token) return;
  const mine = { token };
  pending = mine;
  getApi()
    .health()
    .then(
      (health) => {
        if (pending !== mine) return;
        const meta = health.bxapi.meta;
        useVersionsStore.setState({
          readFor: token,
          versions: meta === null ? null : { bxapi: meta.api_version, osrlib: meta.engine_version },
        });
      },
      // A server that is down leaves the versions unknown. The home page's banner says what is wrong.
      () => {
        if (pending === mine) useVersionsStore.setState({ readFor: token, versions: null });
      },
    )
    .finally(() => {
      if (pending === mine) pending = null;
    });
}

/**
 * The bxapi and osrlib versions, or `null` before sign-in, while the game service is down, and until the first read
 * answers. It reads `GET /api/health` once the stored identity is known, and again when the signed-in user's token
 * changes.
 */
export function useServerVersions(): ServerVersions | null {
  const status = useIdentity((state) => state.status);
  const token = useIdentity((state) => state.token);
  useEffect(() => {
    if (status !== 'unknown') read(token);
  }, [status, token]);
  const { readFor, versions } = useVersionsStore();
  // A read for another token (the user signed out or in) is stale, so its versions don't show.
  return status !== 'unknown' && readFor === token ? versions : null;
}
