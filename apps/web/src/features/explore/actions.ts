/**
 * The exploration actions, as menu entries. The context menu on the map, the scene panel, and the action bar
 * build their menus here, so a door or a cache offers the same choices wherever the player meets it.
 *
 * An action appears only when bxapi lists its command as legal now and the viewer may send it: a party command
 * needs the caller or a referee, and a member command lists only the members the viewer controls. Where bxapi
 * states who it would refuse (`refusals.ts`), a member it would refuse stays in the list, off, with the reason. Whether the
 * action works is bxapi's decision, and its refusal explains why.
 */
import type { EdgeView, MapFeatureView, MemberView, Rejection, TransitionView } from '@bxvtt/shared/bxapi';
import type { AskedOrder, Member, PlayerView } from '@bxvtt/shared/protocol';
import {
  describeRejection,
  describeRejectionsText,
  directionLabel,
  itemPhrase,
  joinList,
  resolveItemNoun,
  searchKindLabel,
  type TextContext,
} from '@bxvtt/shared/text';
import {
  cachesToTake,
  rolledTreasureNumbers,
  type GameCommand,
  type Here,
  type HereFeature,
  type Permission,
} from '@/app';
import { doorTrapState, type Direction } from '@/map';
import type { IconName, MenuEntry } from '@/ui';
import { useRestUi } from '@/features/rest/restUi';
import type { ExploreSendOptions } from './useExploreSend';
import type { DoorLore } from './lore';
import { carriedLights, hasThiefSkill, livingMembers, oilOnCell, partyLight } from './party';
import { offerFor, type MemberAction, type Offer, type RejectionMap } from './refusals';

export const DIRECTIONS: readonly Direction[] = ['north', 'east', 'south', 'west'];

const SEARCH_KINDS = ['secret_doors', 'room_traps', 'construction'] as const;
type SearchKind = (typeof SEARCH_KINDS)[number];

/** What the builders read. */
export interface ActionContext {
  view: PlayerView;
  /** What the party perceives where it stands, from `useHere`. */
  here: Here | null;
  /** Whether the viewer may send the command now, for the member when it names one. */
  can: (commandType: string, memberId?: string) => boolean;
  /**
   * Whether the viewer may send a party command now, and why not, with the act named as `act`, such as `pull the
   * lever`, in place of the command's phrase.
   */
  permission: (commandType: string, act?: string) => Permission;
  /** The members the viewer plays, whom the menus list before a friend's. */
  own?: readonly string[];
  /** The friend whom the viewer can ask for an order to a member, or `null`. Only a game with no referee has one. */
  friendOf?: (commandType: AskedOrder['command_type'], memberId: string) => Member | null;
  /** Asks the friend. */
  ask?: (order: AskedOrder) => void;
  /** Sends a command. */
  run: (command: GameCommand, options?: ExploreSendOptions) => void;
  /** Names for items and members, from `useTextContext`. */
  text: TextContext;
}

/** A party member's name for a menu. */
function memberLabel(member: MemberView): string {
  return member.name;
}

/** The living members the viewer may name in a member command, in party order. */
function actors(ctx: ActionContext, commandType: string): MemberView[] {
  return livingMembers(ctx.view.party).filter((member) => ctx.can(commandType, member.id));
}

/** The members with the best chance to force a door first, and members with one chance in marching order. */
function bestOddsFirst(members: readonly MemberView[]): MemberView[] {
  return [...members].sort((a, b) => (b.open_doors_chance ?? 0) - (a.open_doors_chance ?? 0));
}

/** Offers every member in the list, or hides the action when the list is empty. */
function everyone(members: MemberView[]): Offer {
  return members.length > 0 ? { kind: 'offered', members } : { kind: 'hidden' };
}

/**
 * Who the menu offers for a member action that a rejection map answers.
 *
 * @param map - The action's rejection map, which a view from a stored game lacks.
 * @param storedFilter - Who a view without the map offers, as before bxapi stated the map.
 */
function offer(
  ctx: ActionContext,
  action: MemberAction,
  commandType: string,
  map: RejectionMap | undefined,
  storedFilter?: (member: MemberView) => boolean,
): Offer {
  const living = livingMembers(ctx.view.party);
  return offerFor(action, actors(ctx, commandType), living, map, ctx.text, storedFilter);
}

/** The members whom bxapi would refuse, off, with the reason, after the ones who can act. */
function refusedItems(who: Extract<Offer, { kind: 'offered' }>): MenuEntry[] {
  return (who.refused ?? []).map(({ member, reason }) => ({
    label: memberLabel(member),
    disabled: true,
    disabledReason: reason,
  }));
}

/**
 * One entry for each member, as a submenu, or a single item that names the member when the list has only one. When
 * bxapi would refuse everyone, the action alone, disabled, with the reason.
 *
 * @param label - The action, such as "Force it open".
 * @param who - Who can do it, from `offer`, or `everyone` for an action no rejection map answers.
 * @param command - The command for one member.
 * @param detail - Extra text after a member's name, such as their chance.
 */
function perMember(
  ctx: ActionContext,
  label: string,
  icon: IconName,
  who: Offer,
  command: (member: MemberView) => GameCommand,
  options?: (member: MemberView) => ExploreSendOptions,
  detail?: (member: MemberView) => string | null,
): MenuEntry[] {
  if (who.kind === 'hidden') return [];
  if (who.kind === 'refused') return [{ label, icon, disabled: true, disabledReason: who.reason }];
  const members = who.members;
  const name = (member: MemberView) => {
    const extra = detail?.(member);
    return extra ? `${memberLabel(member)} (${extra})` : memberLabel(member);
  };
  const refused = refusedItems(who);
  const only = members.length === 1 && refused.length === 0 ? members[0] : undefined;
  if (only !== undefined) {
    return [
      { label: `${label}: ${name(only)}`, icon, onSelect: () => ctx.run(command(only), options?.(only)) },
    ];
  }
  return [
    {
      type: 'submenu',
      label,
      icon,
      items: [
        ...members.map((member) => ({
          label: name(member),
          onSelect: () => ctx.run(command(member), options?.(member)),
        })),
        ...refused,
      ],
    },
  ];
}

/** The player view's edge on one side of the party's cell, or `null`. */
export function partyEdge(view: PlayerView, direction: Direction): EdgeView | null {
  const location = view.location;
  if (location.kind !== 'dungeon' || !location.position) return null;
  const [x, y] = location.position;
  const level = view.explored.find(
    (entry) => entry.dungeon_id === location.dungeon_id && entry.level_number === location.level_number,
  );
  if (!level) return null;
  const key =
    direction === 'south'
      ? `${x},${y + 1}:north`
      : direction === 'east'
        ? `${x + 1},${y}:west`
        : `${x},${y}:${direction}`;
  return level.edges[key] ?? null;
}

/** The sides of the party's cell that have a door the party knows. */
export function doorsHere(view: PlayerView): Array<{
  direction: Direction;
  open: boolean;
  wedged: boolean;
  /** The trap the party knows the door belongs to, from `EdgeView.trap_state`. */
  trap: 'found' | 'sprung' | 'removed' | null;
  /** Whether a hold the party knows of holds the door shut (`EdgeView.door_held`). */
  held: boolean;
  /** Whether a wizard lock the party knows of seals the door (`EdgeView.door_wizard_locked`). */
  wizardLocked: boolean;
}> {
  return DIRECTIONS.flatMap((direction) => {
    const edge = partyEdge(view, direction);
    if (edge?.kind !== 'door') return [];
    return [
      {
        direction,
        open: edge.door_open === true,
        wedged: edge.door_wedged === true,
        trap: doorTrap(edge),
        // A view from an older engine has `null` for both.
        held: edge.door_held === true,
        wizardLocked: edge.door_wizard_locked === true,
      },
    ];
  });
}

/**
 * The open sides of the party's cell with a known trap beyond them (`EdgeView.trap_state` on an edge whose kind is
 * `open`), in the order north, east, south, west.
 */
export function openTrapsHere(
  view: PlayerView,
): Array<{ direction: Direction; trap: 'found' | 'sprung' | 'removed' }> {
  return DIRECTIONS.flatMap((direction) => {
    const edge = partyEdge(view, direction);
    if (edge?.kind !== 'open') return [];
    const trap = doorTrap(edge);
    return trap === null ? [] : [{ direction, trap }];
  });
}

/**
 * The trap the party knows is on a door (`EdgeView.trap_state`), or `null`. A view from a stored game has no field.
 */
export function doorTrap(
  edge: Pick<EdgeView, 'trap_state'> | null | undefined,
): 'found' | 'sprung' | 'removed' | null {
  return doorTrapState(edge?.trap_state);
}

/** The player view's feature with this ID on the party's level, for its rejection maps. */
function featureView(view: PlayerView, id: string): MapFeatureView | undefined {
  const location = view.location;
  if (location.kind !== 'dungeon') return undefined;
  const level = view.explored.find(
    (entry) => entry.dungeon_id === location.dungeon_id && entry.level_number === location.level_number,
  );
  return level?.features.find((feature) => feature.id === id);
}

/** One short sentence of what the table learned about a door, or `null`. */
export function doorLoreText(lore: DoorLore | undefined, party: readonly MemberView[]): string | null {
  if (!lore) return null;
  // A member who has left the party has no name here. "Someone" stands for them all when nobody else is left to name.
  const names = (ids: readonly string[]) => {
    const known = ids.flatMap((id) => party.find((member) => member.id === id)?.name ?? []);
    return known.length > 0 ? joinList(known) : 'Someone';
  };
  const parts: string[] = [];
  if (lore.locked === true) parts.push('The door is locked.');
  else if (lore.unlocked === true) parts.push('The door is unlocked.');
  if (lore.stuck === true) parts.push('The door is stuck.');
  if (lore.heard === 'noise') parts.push('Someone heard noise beyond the door.');
  else if (lore.heardNothing && lore.heardNothing.length > 0)
    parts.push(`${names(lore.heardNothing)} heard nothing at the door.`);
  if (lore.pickFailed && lore.pickFailed.length > 0)
    parts.push(`${names(lore.pickFailed)} couldn't pick the lock.`);
  return parts.length > 0 ? parts.join(' ') : null;
}

/** The actions for the door on one side of the party's cell. */
export function doorEntries(
  ctx: ActionContext,
  direction: Direction,
  door: { open: boolean; wedged: boolean },
  lore?: DoorLore,
): MenuEntry[] {
  const entries: MenuEntry[] = [];
  const living = livingMembers(ctx.view.party);
  const edge = partyEdge(ctx.view, direction);
  const base = { direction };
  entries.push({ type: 'label', label: `Door to the ${directionLabel(direction).toLowerCase()}` });
  const known = doorLoreText(lore, ctx.view.party);
  if (known) entries.push({ type: 'label', label: known });
  if (!door.open && ctx.can('open_door')) {
    entries.push({
      label: 'Open door',
      icon: 'door-open',
      onSelect: () => ctx.run({ command_type: 'open_door', ...base }),
    });
  }
  if (door.open && !door.wedged && ctx.can('close_door')) {
    entries.push({
      label: 'Close door',
      icon: 'door',
      onSelect: () => ctx.run({ command_type: 'close_door', ...base }),
    });
  }
  if (!door.open) {
    entries.push(
      ...perMember(
        ctx,
        'Force door',
        'hand',
        everyone(bestOddsFirst(actors(ctx, 'force_door'))),
        (member) => ({ command_type: 'force_door', ...base, character_id: member.id }),
        undefined,
        (member) =>
          typeof member.open_doors_chance === 'number' ? `${member.open_doors_chance} in 6` : null,
      ),
    );
    entries.push(
      ...perMember(
        ctx,
        'Pick lock',
        'key',
        offer(ctx, { kind: 'pick_lock' }, 'pick_lock', edge?.pick_lock_rejections, (member) =>
          hasThiefSkill(member, 'open_locks'),
        ),
        (member) => ({ command_type: 'pick_lock', ...base, character_id: member.id }),
        (member) => ({ nothingText: `${member.name} fails to pick the lock.` }),
      ),
    );
    entries.push(
      ...perMember(
        ctx,
        'Listen at door',
        'ear',
        offer(ctx, { kind: 'listen' }, 'listen_at_door', edge?.listen_rejections),
        (member) => ({ command_type: 'listen_at_door', ...base, character_id: member.id }),
        (member) => ({ nothingText: `${member.name} hears nothing at the door.` }),
      ),
    );
  }
  if (!door.wedged && ctx.can('wedge_door') && living.length > 0) {
    entries.push({
      label: door.open ? 'Wedge open with a spike' : 'Wedge shut with a spike',
      icon: 'lock',
      onSelect: () => ctx.run({ command_type: 'wedge_door', ...base }),
    });
  }
  return entries;
}

/**
 * The search rejections for one kind, by member, from the view's `search_rejections`, or `undefined` for a view
 * from a stored game, which lacks the map.
 */
function searchRejections(view: PlayerView, kind: string): RejectionMap | undefined {
  // A view from a stored game can lack the map at run time, whatever the generated type says.
  const byMember: PlayerView['search_rejections'] | undefined = view.search_rejections;
  if (byMember === undefined) return undefined;
  const map: Record<string, Rejection[]> = {};
  for (const [memberId, kinds] of Object.entries(byMember)) {
    const rejections = kinds[kind];
    if (rejections !== undefined) map[memberId] = rejections;
  }
  return map;
}

/** How a search tells its result when nothing else does. */
export function searchOptions(name: string): ExploreSendOptions {
  return { nothingText: `${name} finds nothing.` };
}

/**
 * Who searches for one kind. In a game with no referee the viewer's own members and those they stand in for come first,
 * and then each friend's, whom the viewer asks for the search. With no friend to ask, the list has no headings.
 */
function searcherItems(
  ctx: ActionContext,
  kind: SearchKind,
  who: Extract<Offer, { kind: 'offered' }>,
): MenuEntry[] {
  const friendOf = (member: MemberView) => ctx.friendOf?.('search', member.id) ?? null;
  const itemsFor = (friend: Member | null): MenuEntry[] => {
    const theirs = (member: MemberView) => friendOf(member)?.user_id === friend?.user_id;
    return [
      ...who.members.filter(theirs).map((member): MenuEntry => {
        const order = { command_type: 'search', kind, character_id: member.id } as const;
        return friend === null
          ? { label: member.name, onSelect: () => ctx.run(order, searchOptions(member.name)) }
          : {
              label: member.name,
              description: `Ask ${friend.name}`,
              onSelect: () => ctx.ask?.(order),
            };
      }),
      ...refusedItems({ ...who, refused: who.refused?.filter(({ member }) => theirs(member)) }),
    ];
  };
  const own = itemsFor(null);
  const friends = new Map<string, Member>();
  for (const member of livingMembers(ctx.view.party)) {
    const friend = friendOf(member);
    if (friend !== null) friends.set(friend.user_id, friend);
  }
  if (friends.size === 0) return own;
  return [
    ...(own.length === 0 ? [] : [{ type: 'label' as const, label: 'Your characters' }, ...own]),
    ...[...friends.values()].flatMap((friend): MenuEntry[] => {
      const items = itemsFor(friend);
      return items.length === 0 ? [] : [{ type: 'label', label: friend.name }, ...items];
    }),
  ];
}

/**
 * The search actions: one submenu for each kind, listing who searches. A kind that nobody can search now stays,
 * disabled, with the reason.
 */
export function searchEntries(ctx: ActionContext): MenuEntry[] {
  if (!ctx.can('search')) return [];
  const living = livingMembers(ctx.view.party);
  const searchers = living.filter(
    (member) => ctx.can('search', member.id) || (ctx.friendOf?.('search', member.id) ?? null) !== null,
  );
  if (searchers.length === 0) return [];
  return SEARCH_KINDS.flatMap((kind): MenuEntry[] => {
    const label = `Search for ${searchKindLabel(kind).toLowerCase()}`;
    const action: MemberAction = { kind: 'search', searchKind: kind };
    const who = offerFor(action, searchers, living, searchRejections(ctx.view, kind), ctx.text);
    if (who.kind === 'hidden') return [];
    if (who.kind === 'refused')
      return [
        { type: 'submenu', label, icon: 'search', items: [], disabled: true, disabledReason: who.reason },
      ];
    return [
      {
        type: 'submenu',
        label,
        icon: 'search',
        items: searcherItems(ctx, kind, who),
      },
    ];
  });
}

/** Resting, which opens the card that says what each rest will do. */
export function restEntries(ctx: ActionContext): MenuEntry[] {
  if (!ctx.can('rest')) return [];
  return [{ label: 'Rest', icon: 'rest', onSelect: () => useRestUi.getState().show('rest') }];
}

/** Light and put out torches and lanterns. */
export function lightEntries(ctx: ActionContext): MenuEntry[] {
  const entries: MenuEntry[] = [];
  const living = new Set(livingMembers(ctx.view.party).map((member) => member.id));
  const name = (id: string) => ctx.view.party.find((member) => member.id === id)?.name ?? 'Someone';
  const own = (id: string) => (ctx.own?.includes(id) === false ? 1 : 0);
  const byOwn = <T extends { memberId: string }>(lights: readonly T[]) =>
    [...lights].sort((a, b) => own(a.memberId) - own(b.memberId));
  for (const light of byOwn(carriedLights(ctx.view.party))) {
    if (!living.has(light.memberId) || !ctx.can('light_source', light.memberId)) continue;
    entries.push({
      label: `${name(light.memberId)} lights ${itemPhrase(resolveItemNoun(light.itemId, ctx.text, { name: light.name }))}`,
      icon: light.itemId === 'lantern' ? 'lantern' : 'torch',
      onSelect: () =>
        ctx.run(
          {
            command_type: 'light_source',
            character_id: light.memberId,
            item_id: light.itemId,
            until_lit: true,
          },
          { nothingText: `${name(light.memberId)} strikes a light, but it doesn't catch.` },
        ),
    });
  }
  if (oilOnCell(ctx.view)) {
    for (const memberId of living) {
      if (!ctx.can('light_source', memberId)) continue;
      entries.push({
        label: `${name(memberId)} sets fire to the oil`,
        icon: 'potion',
        onSelect: () =>
          ctx.run({
            command_type: 'light_source',
            character_id: memberId,
            item_id: 'oil_flask',
            until_lit: true,
          }),
      });
      break;
    }
  }
  const burning = byOwn(partyLight(ctx.view).lights);
  for (const light of burning) {
    if (!ctx.can('extinguish_source', light.memberId)) continue;
    entries.push({
      label: `${name(light.memberId)} puts out their light`,
      icon: 'moon',
      onSelect: () => ctx.run({ command_type: 'extinguish_source', character_id: light.memberId }),
    });
  }
  return entries;
}

/**
 * Why the Light menu is empty. When no living member carries or burns a light, no one has one to use. When someone
 * does, the viewer lacks the right to act for them, and the reason is the permission's own. Nobody sees the pack of a
 * companion whom the referee controls, so with one alive the reason speaks of the viewer alone.
 *
 * @param ctx - The action context.
 * @param permissionFor - The permission to send `light_source` for a member, such as `canSendCommand`.
 */
export function lightUnavailableReason(
  ctx: ActionContext,
  permissionFor: (memberId: string) => { allowed: boolean; reason: string | null },
): string {
  const none = ctx.view.companions?.some((companion) => !companion.dead)
    ? 'No torch or lantern available to you.'
    : 'No living member carries a torch or lantern.';
  const living = new Set(livingMembers(ctx.view.party).map((member) => member.id));
  const holders = new Set([
    ...carriedLights(ctx.view.party).map((light) => light.memberId),
    ...partyLight(ctx.view).lights.map((light) => light.memberId),
  ]);
  for (const memberId of holders) {
    if (!living.has(memberId)) continue;
    const permission = permissionFor(memberId);
    if (!permission.allowed && permission.reason !== null) return permission.reason;
  }
  return none;
}

/** How many characters of a treasure's description name it in a menu. */
const SNIPPET_LENGTH = 40;

/**
 * A short name for a treasure in a menu: the first 40 characters of its description, with an ellipsis when the
 * description is longer, or `null` for a rolled treasure, which has no description.
 */
export function cacheSnippet(cache: Pick<HereFeature, 'description'>): string | null {
  const text = cache.description.trim();
  if (text === '') return null;
  if (text.length <= SNIPPET_LENGTH) return text;
  return `${text.slice(0, SNIPPET_LENGTH).trimEnd()}…`;
}

/**
 * A treasure's name in a menu that lists several: the start of its description, or "Treasure 2" for a rolled
 * treasure, numbered among the rolled treasures where the party stands.
 *
 * @param cache - The treasure.
 * @param numbers - The rolled treasures' numbers, from `rolledTreasureNumbers`.
 */
export function cacheMenuName(
  cache: Pick<HereFeature, 'id' | 'description'>,
  numbers: ReadonlyMap<string, number>,
): string {
  return cacheSnippet(cache) ?? `Treasure ${numbers.get(cache.id) ?? 1}`;
}

/** The label of a treasure's take action: "Take anyway" when the party has found a trap on it. */
export function takeLabel(cache: Pick<HereFeature, 'trapState'>): string {
  return cache.trapState === 'found' ? 'Take anyway' : 'Take';
}

/** Whether the treasure commands work on a cache where the party stands: it is in reach and not emptied. */
function actionable(cache: HereFeature): boolean {
  return cache.inReach && !cache.emptied;
}

/**
 * Why the treasure commands refuse a cache the monsters guard, in bxapi's words for the refusal they would get
 * (`exploration.feature.guarded`), or `null` when `MapFeatureView.guarded` says nothing guards it.
 */
export function guardedReason(ctx: Pick<ActionContext, 'text'>, cache: HereFeature): string | null {
  if (!cache.guarded) return null;
  return describeRejection({ code: 'exploration.feature.guarded', params: { feature: cache.id } }, ctx.text);
}

/**
 * The take action for one treasure, or `null` when the party can't reach it or the viewer can't send it. A cache
 * the monsters guard keeps the action, disabled, with the reason.
 */
export function cacheTakeEntry(
  ctx: ActionContext,
  cache: HereFeature,
): Extract<MenuEntry, { type?: 'item' }> | null {
  if (!actionable(cache) || !ctx.can('take_treasure')) return null;
  const guarded = guardedReason(ctx, cache);
  if (guarded !== null)
    return { label: takeLabel(cache), icon: 'coins', disabled: true, disabledReason: guarded };
  return {
    label: takeLabel(cache),
    icon: 'coins',
    onSelect: () => ctx.run({ command_type: 'take_treasure', feature_id: cache.id }),
  };
}

/**
 * The actions for one treasure other than taking it: giving it all to one member, and checking or disarming. A
 * cache the monsters guard has none, because bxapi refuses each one with the reason the take action gives.
 */
export function cacheMoreEntries(ctx: ActionContext, cache: HereFeature): MenuEntry[] {
  const entries: MenuEntry[] = [];
  // bxapi accepts every treasure command only for a cache in reach, so nothing is offered for any other.
  if (!actionable(cache) || cache.guarded) return entries;
  const living = livingMembers(ctx.view.party);
  const takers = living.filter((member) => ctx.can('take_treasure', member.id));
  if (living.length > 1 && takers.length > 0) {
    entries.push({
      type: 'submenu',
      label: 'Give all to one member',
      icon: 'user',
      items: takers.map((member) => ({
        label: member.name,
        onSelect: () =>
          ctx.run({ command_type: 'take_treasure', feature_id: cache.id, recipient_id: member.id }),
      })),
    });
  }
  const feature = featureView(ctx.view, cache.id);
  const thief = (member: MemberView) => hasThiefSkill(member, 'find_remove_treasure_traps');
  if (cache.trapState === null) {
    entries.push(
      ...perMember(
        ctx,
        'Check for traps',
        'trap',
        offer(ctx, { kind: 'inspect' }, 'inspect_treasure', feature?.inspect_rejections, thief),
        (member) => ({ command_type: 'inspect_treasure', feature_id: cache.id, character_id: member.id }),
        (member) => ({ nothingText: `${member.name} finds no trap.` }),
      ),
    );
  } else if (cache.trapState === 'found') {
    entries.push(
      ...perMember(
        ctx,
        'Disarm trap',
        'trap',
        offer(ctx, { kind: 'remove_trap' }, 'remove_treasure_trap', feature?.remove_trap_rejections, thief),
        (member) => ({
          command_type: 'remove_treasure_trap',
          feature_id: cache.id,
          character_id: member.id,
        }),
      ),
    );
  }
  return entries;
}

/** Every action for one treasure the party can see, with taking it first. */
export function cacheEntries(ctx: ActionContext, cache: HereFeature): MenuEntry[] {
  const take = cacheTakeEntry(ctx, cache);
  return [...(take ? [take] : []), ...cacheMoreEntries(ctx, cache)];
}

/**
 * The pick-up action for goods dropped on the party's cell, or `null` when the viewer can't send it. The action
 * bar's Treasure menu shows its label. The scene panel's row already names the goods, so its button reads "Pick up"
 * and keeps the label as its accessible name.
 */
export function pileTakeEntry(ctx: ActionContext): Extract<MenuEntry, { type?: 'item' }> | null {
  if (!ctx.can('take_treasure')) return null;
  return {
    label: 'Pick up dropped goods',
    icon: 'coins',
    onSelect: () => ctx.run({ command_type: 'take_treasure', feature_id: 'pile' }),
  };
}

/** The actions for goods dropped on the party's cell. */
export function pileEntries(ctx: ActionContext): MenuEntry[] {
  const take = pileTakeEntry(ctx);
  return take ? [take] : [];
}

/** The button text for taking a transition. */
export function transitionAction(transition: Pick<TransitionView, 'kind'>): string {
  switch (transition.kind) {
    case 'stairs_down':
      return 'Go down the stairs';
    case 'stairs_up':
      return 'Climb the stairs';
    case 'trapdoor':
      return 'Climb through the trapdoor';
    case 'chute':
      return 'Slide down the chute';
    case 'passage':
      return 'Go through the passage';
  }
}

/** A short description of a transition, from its kind alone. The party doesn't know where it leads. */
export function transitionDescription(transition: Pick<TransitionView, 'kind'>): string {
  switch (transition.kind) {
    case 'stairs_down':
      return 'Stairs down';
    case 'stairs_up':
      return 'Stairs up';
    case 'trapdoor':
      return "There's a trapdoor here.";
    case 'chute':
      return "There's a chute here.";
    case 'passage':
      return "There's a passage here.";
  }
}

/** The transitions on the party's cell that `use_stairs` takes. */
export function stairsHere(here: Here | null): TransitionView[] {
  return (here?.transitions ?? []).filter((transition) => transition.kind !== 'passage');
}

/** The action for taking the transition on the party's cell. */
export function stairsEntries(ctx: ActionContext): MenuEntry[] {
  const [transition] = stairsHere(ctx.here);
  if (!transition || !ctx.can('use_stairs')) return [];
  return [
    {
      label: transitionAction(transition),
      icon: transition.kind === 'stairs_up' ? 'arrow-up' : 'stairs',
      onSelect: () => ctx.run({ command_type: 'use_stairs' }),
    },
  ];
}

/** How the party leaves the dungeon from where it stands. */
export interface WayOutAct {
  command: 'travel_to_town' | 'leave_dungeon';
  label: string;
  icon: IconName;
  /** Why the party can't leave, or `null`. */
  reason: string | null;
}

/**
 * How the party leaves the dungeon from its square, or `null` where it can't. In a game with a map the entrance leads to
 * the hex around it, and in any other the party goes back to town while the player view's `can_travel_to_town` says so.
 */
export function wayOutHere(ctx: Pick<ActionContext, 'view' | 'here' | 'text'>): WayOutAct | null {
  const { travel } = ctx.view;
  if (travel == null)
    return ctx.view.can_travel_to_town
      ? { command: 'travel_to_town', label: 'Return to town', icon: 'town', reason: null }
      : null;
  if (ctx.here?.exploring !== true || !ctx.here.atEntrance) return null;
  const rejections = travel.leave_dungeon_rejections.slice(0, 1);
  return {
    command: 'leave_dungeon',
    label: 'Leave dungeon',
    icon: 'door',
    reason:
      rejections.length === 0
        ? null
        : describeRejectionsText(rejections, ctx.text, { command: 'leave_dungeon' }),
  };
}

/** The way out of the dungeon, while the viewer may take it. The stairs' entry comes first wherever both show. */
export function townEntries(ctx: ActionContext): MenuEntry[] {
  const out = wayOutHere(ctx);
  if (out === null || !ctx.can(out.command)) return [];
  return [
    {
      label: out.label,
      icon: out.icon,
      disabled: out.reason !== null,
      disabledReason: out.reason,
      onSelect: () => ctx.run({ command_type: out.command }),
    },
  ];
}

/** Turn the party to face another way. */
export function turnEntries(ctx: ActionContext): MenuEntry[] {
  if (!ctx.can('turn_party')) return [];
  const facing = ctx.view.location.kind === 'dungeon' ? ctx.view.location.facing : null;
  return [
    {
      type: 'submenu',
      label: 'Change facing',
      icon: 'compass',
      items: DIRECTIONS.filter((direction) => direction !== facing).map((direction) => ({
        label: `Face ${directionLabel(direction).toLowerCase()}`,
        onSelect: () => ctx.run({ command_type: 'turn_party', facing: direction }, { feedback: 'map' }),
      })),
    },
  ];
}

/** Every treasure action for what lies on or around the party's cell. */
export function treasureEntries(ctx: ActionContext): MenuEntry[] {
  const here = ctx.here;
  if (!here) return [];
  const shown = cachesToTake(here);
  const numbers = rolledTreasureNumbers(here.caches);
  const caches: MenuEntry[] = [];
  for (const cache of shown) {
    const items = cacheEntries(ctx, cache);
    if (items.length === 0) continue;
    if (shown.length > 1) caches.push({ type: 'label', label: cacheMenuName(cache, numbers) });
    caches.push(...items);
  }
  const goods = here.pile !== null ? pileEntries(ctx) : [];
  // With both here, each group carries its name: "Treasure" for a cache, "Dropped goods" for a pile.
  if (caches.length > 0 && goods.length > 0) {
    const named = shown.length > 1 ? caches : [{ type: 'label' as const, label: 'Treasure' }, ...caches];
    return [...named, { type: 'separator' }, { type: 'label', label: 'Dropped goods' }, ...goods];
  }
  return [...caches, ...goods];
}

/** Joins groups of entries with separators, dropping empty groups. */
export function joinGroups(...groups: MenuEntry[][]): MenuEntry[] {
  const out: MenuEntry[] = [];
  for (const group of groups) {
    if (group.length === 0) continue;
    if (out.length > 0) out.push({ type: 'separator' });
    out.push(...group);
  }
  return out;
}

/** The text of a menu entry, or an empty string for a separator. */
export function entryLabel(entry: MenuEntry): string {
  return 'label' in entry ? entry.label : '';
}
