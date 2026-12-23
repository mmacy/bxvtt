/**
 * Hooks that only the town needs: the dungeons the party can travel to, who may lead the party out, and the
 * members the viewer can shop for.
 */
import type { MemberView, Rejection } from '@bxvtt/shared/bxapi';
import type { TownPlaceActivity } from '@bxvtt/shared/protocol';
import { describeRejectionsText } from '@bxvtt/shared/text';
import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import {
  getApi,
  useCanSend,
  useControllableMembers,
  useGame,
  useLegalCommands,
  useNoReferee,
  useParty,
  usePlayerView,
  useTableId,
  useTableStoreApi,
  useTableStore,
  useTextContext,
} from '@/app';
import { toast } from '@/ui';
import { useMapFeedback } from '@/features/explore';
import { useStoryShown } from '@/features/feed';
import { townPlaceText } from '@/features/friends/words';
import { eventsOf, waitingToSettle } from './hiring';
import { memberStatus } from './members';
import { GENERIC_PLACE, parseService, sectionsOf, serviceIndex, type ServiceSection } from './services';
import { useTownUi, type TownSection } from './townUi';

/** A dungeon the party can set out for. */
export interface Dungeon {
  id: string;
  name: string;
}

const dungeonCache = new Map<string, Promise<Dungeon[]>>();

/** Forgets the dungeon lists that were read, so a test starts clean. */
export function resetDungeonCache(): void {
  dungeonCache.clear();
}

function loadDungeons(tableId: string, adventureId: string | null): Promise<Dungeon[]> {
  const key = `${tableId}:${adventureId ?? ''}`;
  const known = dungeonCache.get(key);
  if (known !== undefined) return known;
  const request = getApi()
    .listAdventures(tableId)
    .then((list) => {
      const listing = list.items.find((item) => item.id === adventureId);
      return (listing?.info.dungeons ?? []).map((dungeon) => ({ id: dungeon.id, name: dungeon.name }));
    });
  dungeonCache.set(key, request);
  request.catch(() => dungeonCache.delete(key));
  return request;
}

/**
 * The dungeons of the adventure being played. During a game, the server lists a player only that adventure, with
 * its name and its dungeons' IDs and names, so every member can read the dungeons. Before a game, a player's list
 * is empty.
 *
 * @returns The dungeons, or `null` while they load or when the list is unavailable.
 */
export function useDungeons(): { dungeons: Dungeon[] | null; failed: boolean; retry: () => void } {
  const tableId = useTableId();
  const adventureId = useGame()?.adventure_id ?? null;
  const [state, setState] = useState<{ key: string; dungeons: Dungeon[] | null; failed: boolean }>({
    key: '',
    dungeons: null,
    failed: false,
  });
  const [attempt, setAttempt] = useState(0);
  const key = `${tableId}:${adventureId ?? ''}`;

  useEffect(() => {
    let cancelled = false;
    loadDungeons(tableId, adventureId).then(
      (dungeons) => {
        if (!cancelled) setState({ key, dungeons, failed: false });
      },
      () => {
        if (!cancelled) setState({ key, dungeons: null, failed: true });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [tableId, adventureId, key, attempt]);

  const retry = () => setAttempt((n) => n + 1);
  return state.key === key
    ? { dungeons: state.dungeons, failed: state.failed, retry }
    : { dungeons: null, failed: false, retry };
}

/**
 * Whether the viewer may send a party command, and the reason to show when they may not. The reason comes from
 * `useCanSend`, so it names the action and the caller, or says when the command works.
 *
 * @param commandType - A party command such as `enter_dungeon` or `sell_treasure`.
 * @returns `allowed`, and `explanation` (empty when allowed).
 */
export function usePartyAccess(commandType: string): { allowed: boolean; explanation: string } {
  const permission = useCanSend(commandType);
  return { allowed: permission.allowed, explanation: permission.reason ?? '' };
}

/** Whether the viewer may lead the party out of town. See {@link usePartyAccess}. */
export function useLeaveAccess(): { allowed: boolean; explanation: string } {
  return usePartyAccess('enter_dungeon');
}

/**
 * Describes the first reason in a list of rejections from the player view, for a disabled control.
 *
 * @returns A function of the list and the command it's about. It returns `null` for an empty or a missing list.
 */
export function useFirstReason(): (
  rejections: readonly Rejection[] | undefined,
  command: string,
) => string | null {
  const ctx = useTextContext();
  return useCallback(
    (rejections, command) =>
      rejections === undefined || rejections.length === 0
        ? null
        : describeRejectionsText(rejections.slice(0, 1), ctx, { command }),
    [ctx],
  );
}

/**
 * Why a character can't make an offer, or `null` when bxapi would accept one. bxapi says of the dead and those turned
 * to stone only that they can't act, so the character's own condition gives the cause.
 */
export function useOfferRefusal(): (
  member: MemberView,
  rejections: readonly Rejection[] | undefined,
) => string | null {
  const firstReason = useFirstReason();
  return useCallback(
    (member, rejections) => {
      const reason = firstReason(rejections, 'offer_retainer');
      if (reason === null) return null;
      if (member.conditions.includes('dead')) return `${member.name} is dead.`;
      return member.conditions.includes('petrified') ? `${member.name} is turned to stone.` : reason;
    },
    [firstReason],
  );
}

/** Why a member can't buy anything, or `null` when they can. No bxapi field says who can buy, so it's the member's state. */
export function shopRefusal(member: MemberView): string | null {
  return memberStatus(member).dead ? `${member.name} is dead.` : null;
}

/**
 * Whether the party can set out now, and why it can't: the viewer may not send the command, or bxapi would refuse it,
 * such as while the party hasn't settled up with its retainers.
 */
export function useSetOut(): { allowed: boolean; reason: string | null } {
  const access = useLeaveAccess();
  const services = useTownServices();
  const rejections = usePlayerView()?.town_enter_dungeon_rejections;
  const firstReason = useFirstReason();
  if (!access.allowed) return { allowed: false, reason: access.explanation };
  if (!services.leave) return { allowed: false, reason: services.reasons.leave };
  const reason = firstReason(rejections, 'enter_dungeon');
  return { allowed: reason === null, reason };
}

/**
 * The party members the viewer can shop for: those whose orders they give, or everyone for a referee. The player
 * characters come first and then the others, each in marching order.
 */
export function useShoppers(): MemberView[] {
  const party = useParty();
  const controllable = useControllableMembers();
  return useMemo(() => {
    const mine = party.filter((member) => controllable.includes(member.id));
    const follows = (member: MemberView) => (member.kind ?? 'player_character') !== 'player_character';
    return [...mine.filter((member) => !follows(member)), ...mine.filter(follows)];
  }, [party, controllable]);
}

/** Which parts of the town the viewer can use now: a command that is legal and permitted for them. */
export interface TownServices {
  outfitter: boolean;
  temple: boolean;
  treasure: boolean;
  rest: boolean;
  /** Whether the party can look for, hire, pay, or dismiss retainers. bxapi allows it in every town. */
  retainers: boolean;
  leave: boolean;
  /** Why each service is unavailable, or `null` while it is available. */
  reasons: Record<ServiceSection | 'leave', string | null>;
}

/**
 * Picks the reason a service is unavailable. A command that isn't legal gets the permission reason, which says
 * when the command works. A legal command that has nothing to offer here, such as healing in a town with no prices
 * for it, gets the sentence about the town.
 *
 * @param legal - Whether the command is in the viewer's legal commands.
 * @param offered - Whether the town offers the service.
 * @param permissionReason - The reason from `useCanSend` for the command.
 * @param townSentence - What to say when the town doesn't offer the service.
 * @returns The reason, or `null` when the service is available.
 */
export function serviceReason(
  legal: boolean,
  offered: boolean,
  permissionReason: string | null,
  townSentence: string,
): string | null {
  if (!legal) return permissionReason ?? townSentence;
  return offered ? null : townSentence;
}

const RETAINER_COMMANDS = ['seek_retainers', 'offer_retainer', 'settle_retainers', 'dismiss_retainer'];

/**
 * Reads which services the town offers the viewer. A service shows whenever its command is legal now and the
 * viewer's role may send it, whatever the town's text names, and the temple also needs prices from the town.
 */
export function useTownServices(): TownServices {
  const commands = useLegalCommands();
  const view = usePlayerView();
  const equipment = useCanSend('purchase_equipment');
  const healing = useCanSend('purchase_healing');
  const treasure = useCanSend('sell_treasure');
  const rest = useCanSend('rest');
  const leave = useCanSend('enter_dungeon');
  const seek = useCanSend('seek_retainers');
  const prices = view?.town_healing_prices ?? {};
  const town = view?.town_name || 'town';
  const has = (type: string) => commands.some((command) => command.command_type === type);
  const offersTemple = Object.keys(prices).length > 0;
  const retainers = RETAINER_COMMANDS.some(has);
  return {
    outfitter: has('purchase_equipment'),
    temple: has('purchase_healing') && offersTemple,
    treasure: has('sell_treasure'),
    rest: has('rest'),
    retainers,
    leave: has('enter_dungeon'),
    reasons: {
      outfitter: has('purchase_equipment') ? null : equipment.reason,
      temple: serviceReason(
        has('purchase_healing'),
        offersTemple,
        healing.reason,
        `${town} has no temple that offers healing.`,
      ),
      treasure: has('sell_treasure') ? null : treasure.reason,
      rest: has('rest') ? null : rest.reason,
      retainers: retainers ? null : seek.reason,
      leave: has('enter_dungeon') ? null : leave.reason,
    },
  };
}

/**
 * The heading of a service page: the name of the card that opened it, else the name the town's text gives the
 * place, else the place's plain name, such as "Inn". The stored card name counts only while the town's text still
 * names that place for this page, because the store outlives a table and a town. A place that the text describes in
 * sentences with no name has the plain name, and the sentences go under it.
 *
 * @param section - The page's section.
 * @returns The heading, and the author's sentences, or `null` for a place with a name or with no text.
 */
export function usePlace(section: ServiceSection): { title: string; text: string | null } {
  const view = usePlayerView();
  const opened = useTownUi((s) => (s.section === section ? s.placeName : null));
  const card = useTownUi((s) => (s.section === section ? s.originCard : null));
  const lines = view?.town_services ?? [];
  const describes = lines.filter((line) => sectionsOf(line).includes(section));
  if (opened !== null && describes.some((line) => parseService(line).name === opened))
    return { title: opened, text: null };
  const from = card === null ? undefined : lines[card];
  const line = from !== undefined && describes.includes(from) ? from : describes[0];
  if (line === undefined) return { title: GENERIC_PLACE[section].name, text: null };
  const { name, offer } = parseService(line);
  return name === '' ? { title: GENERIC_PLACE[section].name, text: offer } : { title: name, text: null };
}

/**
 * Drops what the viewer filled in once it no longer applies: everything when the game changes, and the bonuses after
 * any settlement, whoever paid it, and when the party leaves town. Mount it with the town.
 */
export function useDraftUpkeep(): void {
  const store = useTableStoreApi();
  const sessionId = useGame()?.session_id ?? null;
  const settled = waitingToSettle(useParty()).length === 0;
  // Before the browser paints, so another game's carts never show.
  useLayoutEffect(() => {
    if (sessionId !== null) useTownUi.getState().enterGame(sessionId);
  }, [sessionId]);
  useEffect(() => {
    if (settled) useTownUi.getState().clearBonuses();
  }, [settled]);
  useEffect(() => {
    // The party can settle up and come back from another adventure while this browser is offline. The feed then has
    // the settlement, though people are waiting both before and after.
    const unsubscribe = store.subscribe((state, previous) => {
      if (state.feed === previous.feed) return;
      const seen = previous.feed.at(-1)?.seq ?? 0;
      const paid = state.feed.some(
        (entry) =>
          entry.seq > seen && entry.kind === 'game' && eventsOf(entry.events, 'retainers_settled').length > 0,
      );
      if (paid) useTownUi.getState().clearBonuses();
    });
    return () => {
      unsubscribe();
      useTownUi.getState().clearBonuses();
    };
  }, [store]);
}

/**
 * Shows the town square when the game's mode changes to `town` from another mode, as when the party returns from the
 * dungeon, so everyone at the table arrives on the square with its news, whatever page they left from. It also closes a
 * **Set out** dialog that was open when someone else set out. It changes the page as the game state arrives, before the
 * town renders, so focus stays where it is: the arrival isn't the viewer's own navigation. Mount it where it stays mounted
 * for the whole game.
 */
export function useSquareOnArrival(): void {
  const store = useTableStoreApi();
  useEffect(
    () =>
      store.subscribe((state, previous) => {
        const mode = state.game?.mode ?? null;
        const before = previous.game?.mode ?? null;
        if (mode !== 'town' || before === null || before === 'town') return;
        useTownUi.getState().setSection('square', null, null);
        useTownUi.getState().setLeaveOpen(false);
      }),
    [store],
  );
}

/**
 * Tells the viewer why something failed: in the line beside the actions in a game with no referee, and in a toast at a
 * table with one, which has no such line. A `null` reason says nothing, because a notice already did.
 */
export function useTellReason(): (reason: string | null) => void {
  const noReferee = useNoReferee();
  const say = useMapFeedback((s) => s.say);
  return useCallback(
    (reason) => {
      if (reason === null) return;
      if (noReferee) say(reason);
      else toast.warning(reason, { id: 'town-refused' });
    },
    [noReferee, say],
  );
}

/**
 * Tells the viewer what a rest did while the story, which says it too, is out of sight, as it is on a phone: in the line
 * beside the actions in a game with no referee, and in a toast at a table with one.
 */
export function useTellOutcome(): (outcome: string | null) => void {
  const noReferee = useNoReferee();
  const storyShown = useStoryShown();
  const say = useMapFeedback((s) => s.say);
  return useCallback(
    (outcome) => {
      if (outcome === null || storyShown) return;
      if (noReferee) say(outcome, 'info');
      else toast.info(outcome, { id: 'town-outcome' });
    },
    [noReferee, storyShown, say],
  );
}

/** How often the browser says again which place is open. The server drops a notice that nobody renews in 10 seconds. */
const RENEW_MS = 5000;

/**
 * Tells the others in a game with no referee which place in town the viewer has open, for as long as it's open.
 *
 * @param section - The page on screen.
 */
export function useShareOpenPlace(section: TownSection): void {
  const store = useTableStoreApi();
  // The server ignores a place at a table with a referee, and a person alone has nobody to tell.
  const shares = useTableStore((s) => s.table?.kind === 'no_referee' && s.table.members.length > 1);
  const opened = useTownUi((s) => s.originCard);
  const lines = usePlayerView()?.town_services;
  const card = opened === null ? undefined : lines?.[opened];
  const service =
    section === 'square'
      ? null
      : card !== undefined && sectionsOf(card).includes(section)
        ? opened
        : serviceIndex(section, lines ?? []);
  useEffect(() => {
    if (!shares || section === 'square') return;
    const activity: TownPlaceActivity = { kind: 'town_place', place: section, service };
    const { sendActivity } = store.getState();
    sendActivity(activity);
    const timer = setInterval(() => sendActivity(activity), RENEW_MS);
    return () => {
      clearInterval(timer);
      sendActivity(null);
    };
  }, [store, shares, section, service]);
}

/** A line for each friend who has a place in town open, such as "Ben is in Ostler's store." */
export function useFriendsInPlaces(): string[] {
  const activities = useTableStore((s) => s.activities);
  const members = useTableStore((s) => s.table?.members);
  const view = usePlayerView();
  return useMemo(
    () =>
      activities.flatMap(({ user_id, activity }) => {
        const friend = members?.find((member) => member.user_id === user_id);
        if (friend === undefined || activity.kind !== 'town_place') return [];
        const line = view === null ? null : townPlaceText(friend.name, activity, view);
        return line === null ? [] : [line];
      }),
    [activities, members, view],
  );
}
