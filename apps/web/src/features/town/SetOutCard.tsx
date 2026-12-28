import type { FeedEntry, GameEntry } from '@bxvtt/shared/protocol';
import { nameInSentence } from '@bxvtt/shared/text';
import { useEffect, useRef, useState } from 'react';
import {
  isEndedMode,
  useControllableMembers,
  useFeed,
  useGameMode,
  useMember,
  usePartyLocation,
  useTableStore,
  useTableStoreApi,
  useTableUser,
} from '@/app';
import { Banner } from '@/ui';
import { cartCount } from './cartLines';
import { useDungeons } from './hooks';
import { useTownUi } from './townUi';

/** Whether an entry brought the party into a town. */
function reachedTown(entry: GameEntry): boolean {
  return entry.events.some(
    (event) => event.event_type === 'location_entered' && event.location_kind === 'town',
  );
}

/**
 * The newest departure since the party last came home, or `null` before its feed entry arrives.
 *
 * @param onMap - Whether the game has a map. The party then sets out onto it, and enters its dungeons from there.
 */
function lastDeparture(feed: readonly FeedEntry[], onMap: boolean): GameEntry | null {
  if (onMap) {
    const last = feed.findLast(
      (other): other is GameEntry =>
        other.kind === 'game' && (other.command_type === 'set_out' || reachedTown(other)),
    );
    return last?.command_type === 'set_out' ? last : null;
  }
  const entry = feed.findLast(
    (other) =>
      other.kind === 'game' &&
      (other.command_type === 'enter_dungeon' || other.command_type === 'travel_to_town'),
  );
  return entry?.kind === 'game' && entry.command_type === 'enter_dungeon' ? entry : null;
}

/**
 * Says who set out when the party leaves town while the reader has a place in town open, in a game with no referee. Mount
 * it where it stays for the whole game, because the town goes as the party leaves.
 */
export function SetOutCard({ className }: { className?: string }) {
  const store = useTableStoreApi();
  const [left, setLeft] = useState(false);
  const onMap = useTableStore((s) => s.game?.view.travel != null);
  const selfId = useTableUser()?.id ?? null;
  const departure = lastDeparture(useFeed(), onMap);
  const who = useMember(departure?.user_id);
  const location = usePartyLocation();
  const { dungeons } = useDungeons();
  const carts = useTownUi((s) => s.carts);
  const controllable = useControllableMembers();
  useEffect(
    () =>
      store.subscribe((state, previous) => {
        const mode = state.game?.mode ?? null;
        const before = previous.game?.mode ?? null;
        if (mode === before) return;
        const sameGame = state.game?.session_id === previous.game?.session_id;
        // On a map the party goes on from the hex to a dungeon, an encounter, or a fight, and the card goes with it.
        if (state.game?.view.travel != null && sameGame && before !== 'town' && mode !== 'town') return;
        setLeft(
          before === 'town' &&
            mode !== null &&
            sameGame &&
            state.table?.kind === 'no_referee' &&
            useTownUi.getState().section !== 'square',
        );
      }),
    [store],
  );
  if (!left || who === null || who.user_id === selfId || location == null) return null;
  if (onMap ? location.kind === 'town' : location.kind !== 'dungeon') return null;
  const name =
    location.kind !== 'dungeon'
      ? undefined
      : dungeons?.find((dungeon) => dungeon.id === location.dungeon_id)?.name;
  // The entry has the name of the town that the party left. The view has the last town's, which can be another.
  const [town] = Object.values(departure?.names?.towns ?? {});
  const unbought = controllable.some((id) => cartCount(carts[id] ?? {}) > 0);
  return (
    <div className={className}>
      <Banner tone="info" icon="footprints" onDismiss={() => setLeft(false)}>
        {onMap
          ? `${who.name} leads the party out of ${town === undefined ? 'town' : nameInSentence(town)}.`
          : `${who.name} set out for ${name ? nameInSentence(name) : 'the dungeon'}.`}
        {unbought && " You don't buy the items in your cart."}
      </Banner>
    </div>
  );
}

/**
 * Keeps keyboard focus on the page when the party enters or leaves town, or goes between a dungeon and the hex around it. The control that had it goes with its screen, such
 * as **Set out** in the town's bar, so focus moves to the stage. Mount it where it stays for the whole game.
 */
export function useFocusAcrossTown(): void {
  const mode = useGameMode();
  const kind = usePartyLocation()?.kind;
  const place = isEndedMode(mode) ? 'ended' : (kind ?? 'out');
  const last = useRef<Element | null>(null);
  const shown = useRef(place);
  useEffect(() => {
    const note = (event: FocusEvent) => {
      if (event.target instanceof Element) last.current = event.target;
    };
    document.addEventListener('focusin', note);
    return () => document.removeEventListener('focusin', note);
  }, []);
  useEffect(() => {
    if (shown.current === place) return;
    shown.current = place;
    // A closing dialog gives focus back once it has gone, so the check waits for that.
    const timer = setTimeout(() => {
      const active = document.activeElement;
      if (active !== null && active !== document.body) return;
      if (last.current === null || last.current.isConnected) return;
      document.querySelector<HTMLElement>('main')?.focus();
    }, FOCUS_WAIT_MS);
    return () => clearTimeout(timer);
  }, [place]);
}

/** Longer than a dialog's fade. */
const FOCUS_WAIT_MS = 300;
