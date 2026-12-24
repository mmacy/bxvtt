/**
 * What reads differently where the party stands. The browser keeps a short print of the text it last showed for each
 * place of a game, and marks what differs when the view brings other text, on the spot or when the party comes back.
 * `PlayShell` runs `useWatchPlace` once, and the room reads the marks with `usePlaceNews`. A walk can stop on them too.
 */
import { useEffect } from 'react';
import { create } from 'zustand';
import { placeNews, placeText, type PlaceNews, type PlaceText } from './here';
import { useReaderInput } from './readerInput';
import { scopedStorage } from './storage';
import { useTableStore } from './table/context';

const storage = scopedStorage('here');

interface PlaceNewsState {
  /** What reads differently in the place the party is in, until the reader's next input. */
  news: PlaceNews | null;
  /**
   * Compares the place the party is in with what this browser showed there last, and remembers it.
   *
   * @param tableId - The table.
   * @param sessionId - The game. Another game at the same table starts with nothing remembered.
   * @param now - The place's text, or `null` where the party's square has no place of its own.
   */
  observe: (tableId: string, sessionId: string, now: PlaceText | null) => void;
  /** Removes the marks. */
  clear: () => void;
}

/** A short print of a text, so storage never holds the adventure's words. */
function print(text: string): string {
  let hash = 5381;
  for (let index = 0; index < text.length; index += 1) hash = ((hash * 33) ^ text.charCodeAt(index)) >>> 0;
  return `${text.length.toString(36)}.${hash.toString(36)}`;
}

function printed(now: PlaceText): PlaceText {
  return {
    place: now.place,
    text: print(now.text),
    things: Object.fromEntries(Object.entries(now.things).map(([id, text]) => [id, print(text)])),
    uses: now.uses,
    groups: now.groups === '' ? '' : print(now.groups),
  };
}

function isPlaceText(value: unknown): value is PlaceText {
  if (typeof value !== 'object' || value === null) return false;
  // A place that an earlier version of the app stored lacks a field, and counts as one never shown.
  const { place, text, things, uses, groups } = value as Record<string, unknown>;
  return (
    typeof place === 'string' &&
    typeof text === 'string' &&
    typeof things === 'object' &&
    things !== null &&
    typeof uses === 'object' &&
    uses !== null &&
    typeof groups === 'string'
  );
}

function remembered(tableId: string, sessionId: string): Record<string, PlaceText> {
  const stored = storage.read(tableId);
  if (typeof stored !== 'object' || stored === null) return {};
  const { session, places } = stored as Record<string, unknown>;
  if (session !== sessionId || typeof places !== 'object' || places === null) return {};
  return Object.fromEntries(
    Object.entries(places).filter((entry): entry is [string, PlaceText] => isPlaceText(entry[1])),
  );
}

export const usePlaceNews = create<PlaceNewsState>()((set, get) => ({
  news: null,
  observe: (tableId, sessionId, now) => {
    const current = get().news;
    if (now === null) {
      if (current !== null) set({ news: null });
      return;
    }
    const places = remembered(tableId, sessionId);
    const next = printed(now);
    const before = places[now.place];
    const news = before === undefined ? null : placeNews(before, next);
    if (before === undefined || news !== null || before.groups !== next.groups) {
      storage.write(tableId, { session: sessionId, places: { ...places, [now.place]: next } });
    }
    // A view that brings nothing different leaves the marks on, because the reader may not have read them yet.
    if (news !== null) set({ news });
    else if (current !== null && current.place !== now.place) set({ news: null });
  },
  clear: () => {
    if (get().news !== null) set({ news: null });
  },
}));

/** Watches the place the party is in, and takes the marks off at the reader's next input. Mount it once. */
export function useWatchPlace(): void {
  const tableId = useTableStore((s) => s.tableId);
  const sessionId = useTableStore((s) => s.game?.session_id ?? null);
  const view = useTableStore((s) => s.game?.view ?? null);
  const observe = usePlaceNews((s) => s.observe);
  const clear = usePlaceNews((s) => s.clear);
  useEffect(() => {
    if (sessionId !== null && view !== null) observe(tableId, sessionId, placeText(view));
  }, [observe, tableId, sessionId, view]);
  useEffect(() => clear, [clear]);
  useReaderInput(clear);
}
