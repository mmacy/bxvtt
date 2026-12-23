import { useEffect, useRef } from 'react';
import {
  readStored,
  useAwayPeople,
  useFeed,
  useMembers,
  useNoReferee,
  useTableId,
  useTableStore,
  useTableUser,
  useTextContext,
  writeStored,
} from '@/app';
import { joinList } from '@bxvtt/shared/text';
import { toast } from '@/ui';
import { standingFor, whileAwayText } from './words';

function toldKey(tableId: string, userId: string): string {
  return `bxvtt.away.${userId}.${tableId}`;
}

/** Where the browser keeps the friends' declarations that a person has seen or heard of, so that a reload says none again. */
function declaredKey(tableId: string, userId: string): string {
  return `bxvtt.away.declared.${userId}.${tableId}`;
}

/**
 * The two notices about people who are away. A friend who becomes away is named with the characters that anyone can now
 * order. A person who comes back, from a pause or from a closed browser, hears who gave their characters' orders. It
 * draws nothing.
 */
export function AwayNews() {
  const noReferee = useNoReferee();
  const tableId = useTableId();
  const me = useTableUser()?.id ?? null;
  const feed = useFeed();
  const members = useMembers();
  const ctx = useTextContext();
  const connected = useTableStore((s) => s.status === 'open');
  const away = useAwayPeople();
  const declarations = useTableStore((s) => s.declarations);
  const tactical = useTableStore((s) => s.tactical);
  const revision = useTableStore((s) => s.game?.revision ?? 0);
  const meAway = away.some((person) => person.user_id === me);

  // Friends who become away while this page is open.
  const heard = useRef<number | null>(null);
  useEffect(() => {
    if (!noReferee || !connected) return;
    const upTo = heard.current;
    heard.current = feed.at(-1)?.seq ?? 0;
    if (upTo === null) return;
    for (const entry of feed) {
      if (entry.seq <= upTo || entry.kind !== 'system' || entry.code !== 'member_away') continue;
      const { user_id: id, characters } = entry.params;
      const name = members.find((member) => member.user_id === id)?.name;
      // After a lost connection the entries come together, and the friend may be back.
      if (id === me || name === undefined || !away.some((person) => person.user_id === id)) continue;
      const names = Array.isArray(characters) ? joinList(characters.map(String)) : characters;
      toast.info(
        names === undefined || names === null || names === ''
          ? `${name} is away.`
          : `${name} is away. Anyone can give orders for ${String(names)}.`,
        { id: `away-${String(id)}` },
      );
    }
  }, [noReferee, connected, feed, members, me, away]);

  // The notice goes when the friend is back, because their characters follow their own orders again.
  const wereAway = useRef<readonly string[]>([]);
  useEffect(() => {
    const now = away.map((person) => person.user_id);
    for (const id of wereAway.current) if (!now.includes(id)) toast.dismiss(`away-${id}`);
    wereAway.current = now;
  }, [away]);

  // What friends did for this person. A round that waited long for a person who is here is no news of an absence, so only
  // the entries from an absence count: the page was closed, the connection was lost, or the server marked them away.
  const absent = useRef(true);
  useEffect(() => {
    if (!noReferee || me === null) return;
    if (!connected || meAway) {
      absent.current = true;
      return;
    }
    const last = feed.at(-1)?.seq ?? 0;
    const key = toldKey(tableId, me);
    const told = readStored(key);
    const standing = standingFor([declarations, tactical], me).map((order) => ({
      ...order,
      id: `${revision} ${order.memberId} ${order.by}`,
    }));
    const heardOf = readStored(declaredKey(tableId, me));
    const known: readonly unknown[] = Array.isArray(heardOf) ? heardOf : [];
    if (absent.current && typeof told === 'number') {
      const text = whileAwayText(
        feed.filter((entry) => entry.seq > told),
        standing.filter((order) => !known.includes(order.id)),
        me,
        (id) => members.find((member) => member.user_id === id)?.name ?? 'someone',
        ctx,
      );
      if (text !== null) toast.info(text, { id: 'while-away' });
    }
    absent.current = false;
    if (told !== last) writeStored(key, last);
    const ids = standing.map((order) => order.id);
    if (ids.join() !== known.join()) writeStored(declaredKey(tableId, me), ids);
  }, [noReferee, me, connected, meAway, feed, members, ctx, tableId, declarations, tactical, revision]);
  return null;
}
