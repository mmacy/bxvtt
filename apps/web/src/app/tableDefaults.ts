/**
 * The signed-in user's default table settings, which each table they create starts with. The home page and the
 * table settings dialog share one copy, which loads on first use and again when the user changes.
 */
import type { TableSettingsFile } from '@bxvtt/shared/protocol';
import { useEffect } from 'react';
import { create } from 'zustand';
import { getApi } from './api';
import { useIdentity } from './identity';

interface TableDefaultsStore {
  /** The user whose default `defaults` holds, or `null` before it loads. */
  userId: string | null;
  defaults: TableSettingsFile | null;
  /** The user whose default is loading, so a second screen doesn't ask again. */
  loading: string | null;
}

const useStore = create<TableDefaultsStore>()(() => ({ userId: null, defaults: null, loading: null }));

function load(userId: string): void {
  if (useStore.getState().loading === userId) return;
  useStore.setState({ loading: userId });
  getApi()
    .getTableDefaults()
    .then(
      (response) => useStore.setState({ userId, defaults: response.defaults, loading: null }),
      // Without the default, the screens show no default. Creating a table still starts from it on the server.
      () => useStore.setState({ loading: null }),
    );
}

/** The user's default table settings, and whether they have loaded. */
export interface TableDefaultsState {
  /** The default as the settings a new table would start with, or `null` for none or until it loads. */
  defaults: TableSettingsFile | null;
  /** Whether the default of the signed-in user has loaded. */
  loaded: boolean;
  /** Records the default after a change, such as the answer of `setTableDefaults`, or `null` after clearing it. */
  receive: (defaults: TableSettingsFile | null) => void;
}

/**
 * The signed-in user's default table settings, from `GET /api/users/me/table-defaults`.
 *
 * ```tsx
 * const { defaults, receive } = useTableDefaults();
 * ```
 */
export function useTableDefaults(): TableDefaultsState {
  const userId = useIdentity((s) => s.user?.id ?? null);
  const loadedFor = useStore((s) => s.userId);
  const defaults = useStore((s) => s.defaults);
  const loaded = userId !== null && loadedFor === userId;
  useEffect(() => {
    if (userId !== null && loadedFor !== userId) load(userId);
  }, [userId, loadedFor]);
  return {
    defaults: loaded ? defaults : null,
    loaded,
    receive: (next) => useStore.setState({ userId, defaults: next }),
  };
}

/** Forgets the loaded default, so a test starts without one. */
export function resetTableDefaults(): void {
  useStore.setState({ userId: null, defaults: null, loading: null });
}
