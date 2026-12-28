import { useState } from 'react';
import { useFeed, useShownGame, useTableStore, useTextContext } from '@/app';
import { StageLiveRegion } from '@/ui';
import { arrivalText, correctionText, eventsAt } from './arrival';
import { useDirectionChoice } from './direction';

/** Added to a sentence said twice in a row, so that the live region's text changes and is read again. */
const NO_BREAK_SPACE = String.fromCharCode(0xa0);

/**
 * Reads out the party's way across the country: each hex it comes to, a correction of the map, and the direction someone
 * at this screen chooses. The stage mounts it once in every mode, so it knows an arrival from a page that opens. While a
 * round plays it waits for the screen to show what followed.
 */
export function WayAnnouncer() {
  const { view, behind } = useShownGame();
  const feed = useFeed();
  const ctx = useTextContext();
  const session = useTableStore((s) => s.game?.session_id ?? null);
  const revision = useTableStore((s) => s.game?.revision ?? null);
  const said = useDirectionChoice((s) => s.said);
  const outdoors = view?.location.kind === 'wilderness';
  const at = outdoors ? (view.travel?.at ?? null) : null;
  const correction = behind ? null : correctionText(eventsAt(feed, session, revision), ctx);
  const [last, setLast] = useState({ session, at, corrected: revision, n: said.n, text: '' });

  let text: string | null = null;
  const next = { ...last };
  if (!behind && last.session !== session) {
    // Another game, or a restored save, is where the party already was.
    Object.assign(next, { session, at, corrected: revision, text: '' });
  } else if (!behind) {
    const corrected = correction !== null && last.corrected !== revision;
    if (corrected) next.corrected = revision;
    if (last.at !== at) next.at = at;
    const arrives = at !== null && (corrected || last.at !== at);
    const parts = [corrected ? correction : null, arrives && view !== null ? arrivalText(view) : null];
    text = parts.filter((part) => part !== null).join(' ') || null;
  }
  if (said.n !== last.n) {
    next.n = said.n;
    text ??= said.text;
  }
  if (text !== null) next.text = text === last.text ? `${text}${NO_BREAK_SPACE}` : text;
  if (
    next.session !== last.session ||
    next.at !== last.at ||
    next.corrected !== last.corrected ||
    next.n !== last.n
  )
    setLast(next);
  return <StageLiveRegion className="visually-hidden">{last.text}</StageLiveRegion>;
}
