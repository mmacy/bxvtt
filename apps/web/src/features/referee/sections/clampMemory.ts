/**
 * Which clamped texts on Now the referee has opened, for as long as the party stays in one place. The memory lives
 * beside the table's store, not in the tab, so it lasts while the referee switches tabs or closes and reopens the
 * dock, and it watches the store itself, so a move the referee didn't see still closes every text again.
 */
import { useCallback, useSyncExternalStore } from 'react';
import { partyHere, useTableStoreApi, type TableState, type TableStore } from '@/app';

interface ClampMemory {
  place: string | null;
  open: ReadonlySet<string>;
  listeners: Set<() => void>;
}

const memories = new WeakMap<TableStore, ClampMemory>();

/**
 * Where the party is, as far as the clamps care: a room it stands in, or the square it stands on outside one, or the
 * town, in one game. A step inside one room keeps the place. A new game, or a restored save, which bxapi runs as a new
 * session, is a new place, so every text starts clamped again.
 */
export function clampPlace(state: TableState): string | null {
  const game = state.game;
  if (!game) return null;
  const view = game.view;
  const location = view.location;
  if (location.kind !== 'dungeon') return `${game.session_id}:${location.kind}`;
  const area = partyHere(view)?.area ?? null;
  const where = area ? `area:${area.id}` : `cell:${location.position?.join(',') ?? ''}`;
  return `${game.session_id}:${location.dungeon_id ?? ''}:${location.level_number ?? ''}:${where}`;
}

function memoryOf(store: TableStore): ClampMemory {
  const known = memories.get(store);
  if (known) return known;
  const memory: ClampMemory = { place: clampPlace(store.getState()), open: new Set(), listeners: new Set() };
  memories.set(store, memory);
  store.subscribe((state) => {
    const place = clampPlace(state);
    if (place === memory.place) return;
    memory.place = place;
    if (memory.open.size === 0) return;
    memory.open = new Set();
    for (const listener of memory.listeners) listener();
  });
  return memory;
}

/** Opens or closes one text in the memory, and tells every text that reads it. */
function remember(memory: ClampMemory, key: string, open: boolean): void {
  const changed = new Set(memory.open);
  if (open) changed.add(key);
  else changed.delete(key);
  memory.open = changed;
  for (const listener of memory.listeners) listener();
}

/**
 * Whether the clamped text with this key is open, and a setter, both through the table's memory for the party's
 * current place. Pass the result to `Prose`'s `expanded` and `onExpandedChange`.
 */
export function useClampOpen(key: string): [boolean, (open: boolean) => void] {
  const memory = memoryOf(useTableStoreApi());
  const subscribe = useCallback(
    (listener: () => void) => {
      memory.listeners.add(listener);
      return () => {
        memory.listeners.delete(listener);
      };
    },
    [memory],
  );
  const open = useSyncExternalStore(subscribe, () => memory.open.has(key));
  const setOpen = useCallback((next: boolean) => remember(memory, key, next), [memory, key]);
  return [open, setOpen];
}
