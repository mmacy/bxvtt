import type { LegalCommand } from '@bxvtt/shared/protocol';
import { commandInfo, directionLabel } from '@bxvtt/shared/text';
import { useMemo, useState } from 'react';
import {
  canSendCommand,
  noCharacterReason,
  formatShortcut,
  useAction,
  useCanSend,
  useLegalCommands,
  usePermissionContext,
  useShortcut,
  useTableUi,
  setPageCollapsed,
  useAlone,
  useTableStoreApi,
} from '@/app';
import { ActionBarDivider, ActionBarItem, ActionBarMenu, Button, type IconName, type MenuEntry } from '@/ui';
import {
  doorEntries,
  entryLabel,
  doorsHere,
  lightEntries,
  lightUnavailableReason,
  searchEntries,
  stairsHere,
  transitionAction,
  treasureEntries,
  turnEntries,
  wayOutHere,
  type ActionContext,
} from './actions';
import { useRestUi } from '@/features/rest/restUi';
import { CommandFormDialog } from './CommandForm';
import { CUSTOM_COMMANDS, SHEET_COMMANDS } from './commandSets';
import { useSummaryPicksUp, useActionContext, useSessionDoors } from './hooks';
import { useMapFeedback } from './feedback';
import { doorLoreKey } from './levels';
import { livingMembers } from './party';
import { levelKey } from '@/map';
import { placesToGo } from './route';
import { useExploreSend } from './useExploreSend';
import { routeOptions, useWalk } from './useWalk';

/** The listen entries for the bar, and why the button is off when the menu's one entry is. */
interface ListenMenu {
  items: MenuEntry[];
  /** The reason the one entry is disabled, which the button then shows instead, or `null`. */
  reason: string | null;
}

/** The reason of the one entry in a list, when that entry is a disabled item or submenu. */
function onlyDisabledReason(entries: readonly MenuEntry[]): string | null {
  const [only] = entries;
  if (entries.length !== 1 || only === undefined) return null;
  if (only.type !== undefined && only.type !== 'item' && only.type !== 'submenu') return null;
  return only.disabled === true ? (only.disabledReason ?? null) : null;
}

/** The reason that every entry is disabled for, when they all share one, so the button says it once. */
function sharedReason(entries: readonly MenuEntry[]): string | null {
  const reasons = new Set(entries.map((entry) => onlyDisabledReason([entry])));
  const [reason] = reasons;
  return reasons.size === 1 ? (reason ?? null) : null;
}

/**
 * The listen actions for every closed door beside the party. A door that nobody can listen at now stays, disabled,
 * with the reason. With one such door the bar's button takes that reason, so the menu isn't one disabled line.
 */
function listenEntries(
  ctx: ActionContext,
  doorLore: (direction: string) => ReturnType<typeof useSessionDoors>[string] | undefined,
): ListenMenu {
  const closed = doorsHere(ctx.view).filter((door) => !door.open);
  const groups = closed.map((door) => {
    const entries = doorEntries(ctx, door.direction, door, doorLore(door.direction));
    const listen = entries.filter((entry) => entryLabel(entry).startsWith('Listen'));
    return { door, listen };
  });
  const usable = groups.filter((group) => group.listen.length > 0);
  if (usable.length === 1) {
    const [only] = usable;
    if (!only) return { items: [], reason: null };
    return {
      items: [
        { type: 'label', label: `Door to the ${directionLabel(only.door.direction).toLowerCase()}` },
        ...unwrap(only.listen),
      ],
      reason: onlyDisabledReason(only.listen),
    };
  }
  return {
    items: usable.map((group): MenuEntry => {
      const label = `Door to the ${directionLabel(group.door.direction).toLowerCase()}`;
      const reason = onlyDisabledReason(group.listen);
      if (reason !== null)
        return { type: 'submenu', label, icon: 'door', items: [], disabled: true, disabledReason: reason };
      return { type: 'submenu', label, icon: 'door', items: unwrap(group.listen) };
    }),
    reason: null,
  };
}

/** Opens a single submenu into its items, so a short menu doesn't nest. */
function unwrap(entries: MenuEntry[]): MenuEntry[] {
  const [only] = entries;
  if (entries.length === 1 && only?.type === 'submenu') return only.items;
  return entries;
}

export interface MenuActionProps {
  id: string;
  label: string;
  icon: IconName;
  keys: string;
  items: MenuEntry[];
  /** Why the action is off, such as a permission's reason. `null` while nothing blocks it. */
  reason: string | null;
  /** Why the menu is empty when nothing else blocks the action. */
  emptyReason?: string;
  loading?: boolean;
}

/** An action bar button that opens a menu, with a shortcut that opens it too. */
export function MenuAction({ id, label, icon, keys, items, reason, emptyReason, loading }: MenuActionProps) {
  const [open, setOpen] = useState(false);
  const disabled = reason !== null || items.length === 0;
  const disabledReason = reason ?? (items.length === 0 ? (emptyReason ?? null) : null);
  useShortcut({
    id,
    keys,
    label,
    group: 'Party',
    enabled: !disabled,
    disabledReason,
    run: () => setOpen(true),
  });
  useAction({
    id,
    label,
    group: 'Party',
    icon,
    shortcut: keys,
    disabled,
    disabledReason,
    run: () => setOpen(true),
  });
  return (
    <ActionBarMenu
      label={label}
      icon={icon}
      items={items}
      disabledReason={disabledReason}
      shortcut={formatShortcut(keys)}
      disabled={disabled}
      loading={loading}
      open={open && !disabled}
      onOpenChange={setOpen}
    />
  );
}

/**
 * **Rest**, which opens the card that says what each rest will do.
 *
 * @param refusal - Why the party can't rest here, from the player view, ahead of whether the viewer may order it.
 */
export function RestAction({ loading, refusal = null }: { loading: boolean; refusal?: string | null }) {
  const permission = useCanSend('rest');
  const allowed = permission.allowed && refusal === null;
  const reason = refusal ?? permission.reason;
  const show = useRestUi((s) => s.show);
  const run = () => show('rest');
  const definition = { id: 'explore.rest', label: 'Rest', group: 'Party', run };
  useShortcut({ ...definition, keys: 'z', enabled: allowed, disabledReason: reason, onPage: true });
  useAction({ ...definition, icon: 'rest', shortcut: 'z', disabled: !allowed, disabledReason: reason });
  return (
    <ActionBarItem>
      <Button
        size="sm"
        variant="secondary"
        icon="rest"
        shortcut={formatShortcut('z')}
        data-rest-open=""
        loading={loading}
        disabled={!allowed}
        disabledReason={reason}
        onClick={run}
      >
        Rest
      </Button>
    </ActionBarItem>
  );
}

/** A key, and the palette's entry, for an act whose one button is in the room: `U` for the stairs the party stands on. */
function RoomKey({
  id,
  label,
  icon,
  keys,
  run,
}: {
  id: string;
  label: string;
  icon: IconName;
  keys: string;
  run: () => void;
}) {
  const definition = { id, label, group: 'Party' };
  useShortcut({ ...definition, keys, onPage: true, run });
  useAction({ ...definition, icon, shortcut: keys, run });
  return null;
}

/** The first button of a treasure or of dropped goods in a row that shows. */
function treasureButton(): HTMLElement | null {
  const buttons = document.querySelectorAll<HTMLElement>('[data-treasure-act]');
  return Array.from(buttons).find((button) => button.closest('[data-past]') === null) ?? null;
}

/** Shows the room and puts focus on the first button of the treasure or the goods in it, once no dialog is open. */
function focusTreasure(tries = 0): void {
  if (tries === 0) setPageCollapsed(false);
  // The panel opens first, and then the list in it.
  if (treasureButton() === null) useMapFeedback.getState().askForScene();
  requestAnimationFrame(() => {
    const button = treasureButton();
    if (tries < 60 && (button === null || document.querySelector('[role="dialog"]') !== null))
      focusTreasure(tries + 1);
    else button?.focus();
  });
}

/**
 * `Shift` `R`: on the way out the party leaves the dungeon, and elsewhere it walks to the way out and stops there. The
 * room's row has the button.
 */
function WayOutKey({
  label,
  icon,
  enabled,
  reason = null,
  run,
}: {
  label: string;
  icon: IconName;
  enabled: boolean;
  reason?: string | null;
  run: () => void;
}) {
  const disabledReason = enabled ? null : reason;
  const definition = { id: 'explore.town', label, group: 'Party', disabledReason };
  useShortcut({
    ...definition,
    keys: 'shift+r',
    enabled: enabled || disabledReason !== null,
    onPage: true,
    run: () => {
      if (disabledReason !== null) useMapFeedback.getState().say(disabledReason);
      else run();
    },
  });
  useAction({ ...definition, icon, shortcut: 'shift+r', disabled: !enabled, run });
  return null;
}

/** The acts whose menu holds the member, so the act's name is enough. */
const SHEET_LABELS: Readonly<Record<string, string>> = { equip_item: 'Equip', unequip_item: 'Unequip' };

/**
 * The entries of **More** that every mode with the menu has: the character sheet of each member who can act on their
 * items, and then a form for each other command that no control on the screen sends.
 */
export function otherEntries(
  ctx: ActionContext,
  legal: readonly LegalCommand[],
  openSheet: (memberId: string) => void,
  openForm: (commandType: string) => void,
): MenuEntry[] {
  const entries: MenuEntry[] = [];
  const living = livingMembers(ctx.view.party);
  const sheet: MenuEntry[] = [];
  for (const command of legal) {
    if (!SHEET_COMMANDS.has(command.command_type)) continue;
    const members = living.filter((member) => ctx.can(command.command_type, member.id));
    if (members.length === 0) continue;
    sheet.push({
      type: 'submenu',
      label: SHEET_LABELS[command.command_type] ?? commandInfo(command.command_type).label,
      items: members.map((member) => ({
        label: `Open ${member.name}'s sheet`,
        onSelect: () => openSheet(member.id),
      })),
    });
  }
  if (sheet.length > 0)
    entries.push({ type: 'separator' }, { type: 'label', label: 'Character sheet' }, ...sheet);
  const others = legal.filter(
    (command) =>
      command.kind === 'play' &&
      !CUSTOM_COMMANDS.has(command.command_type) &&
      !SHEET_COMMANDS.has(command.command_type) &&
      ctx.can(command.command_type),
  );
  if (others.length > 0) {
    entries.push({ type: 'separator' });
    for (const command of others)
      entries.push({
        label: commandInfo(command.command_type).label,
        onSelect: () => openForm(command.command_type),
      });
  }
  return entries;
}

/**
 * The action bar in `exploring` mode: search, listen, light, rest, and **Go to**. The buttons never come or go, so
 * they keep their places and their labels. What lies on the party's square has its buttons in the room. "Other" lists every other legal command, each with a form built from its schema.
 */
export function ExploreActions() {
  const ctx = useActionContext();
  const inSummary = useSummaryPicksUp();
  const doors = useSessionDoors();
  const legal = useLegalCommands();
  const openSheet = useTableUi((s) => s.openCharacterSheet);
  const setDiceOpen = useTableUi((s) => s.setDiceOpen);
  const alone = useAlone();
  const store = useTableStoreApi();
  const { walkTo } = useWalk();
  const { pendingType, send } = useExploreSend();
  const [form, setForm] = useState<string | null>(null);
  const searchPermission = useCanSend('search');
  const permissions = usePermissionContext();

  const noCharacter = noCharacterReason(permissions);

  const here = ctx?.here ?? null;
  const location = ctx?.view.location;
  const doorLore = (direction: string) => {
    if (
      !here ||
      (direction !== 'north' && direction !== 'east' && direction !== 'south' && direction !== 'west')
    )
      return undefined;
    return doors[
      doorLoreKey(levelKey(here.dungeonId, here.levelNumber), here.position[0], here.position[1], direction)
    ];
  };

  const more = useMemo<MenuEntry[]>(() => {
    if (ctx === null) return [];
    const entries: MenuEntry[] = [...turnEntries(ctx)];
    entries.push(...otherEntries(ctx, legal, openSheet, setForm));
    // Alone, the story has no message box, so the dice are here.
    if (alone) {
      entries.push(
        { type: 'separator' },
        { label: 'Roll dice', icon: 'dice', onSelect: () => setDiceOpen(true) },
      );
    }
    return entries;
  }, [ctx, legal, openSheet, alone, setDiceOpen]);

  if (ctx === null || location?.kind !== 'dungeon') return null;
  const exit = wayOutHere(ctx);
  const canLeave = exit !== null && exit.reason === null && ctx.can(exit.command);
  const canWalk = ctx.here?.exploring === true && ctx.can('move_party');
  const destinations = canWalk ? placesToGo(ctx.view, routeOptions(store)) : [];
  const places: MenuEntry[] = destinations.map((place) => ({
    label: place.label,
    description: place.room,
    onSelect: () => walkTo(place),
  }));
  const out = destinations.find((place) => place.to.kind === 'way_out');

  const search = searchEntries(ctx);
  const { items: listen, reason: listenReason } = listenEntries(ctx, doorLore);
  const light = lightEntries(ctx);
  // While the summary of a fight is open, picking up is there and nowhere else.
  const treasure = !inSummary && treasureEntries(ctx).length > 0;
  const [transition] = stairsHere(ctx.here);
  const hasDoor = doorsHere(ctx.view).some((door) => !door.open);

  return (
    <>
      <MenuAction
        id="explore.search"
        label="Search"
        icon="search"
        keys="s"
        items={search}
        reason={noCharacter ?? (searchPermission.allowed ? sharedReason(search) : searchPermission.reason)}
        emptyReason="No one in the party can search."
        loading={pendingType === 'search'}
      />
      <MenuAction
        id="explore.listen"
        label="Listen"
        icon="ear"
        keys="l"
        items={listen}
        reason={
          noCharacter ??
          (hasDoor
            ? listen.length === 0
              ? 'None of your characters can listen at this door.'
              : listenReason
            : 'No closed door is beside the party.')
        }
        loading={pendingType === 'listen_at_door'}
      />
      <MenuAction
        id="explore.light"
        label="Light"
        icon="torch"
        keys="t"
        items={light}
        reason={
          light.length === 0 && noCharacter !== null
            ? noCharacter
            : light.length === 0
              ? lightUnavailableReason(ctx, (memberId) =>
                  canSendCommand(permissions, 'light_source', memberId),
                )
              : null
        }
        loading={pendingType === 'light_source' || pendingType === 'extinguish_source'}
      />
      <RestAction loading={pendingType === 'rest'} />
      <ActionBarDivider />
      <MenuAction
        id="explore.goto"
        label="Go to"
        icon="route"
        keys="g"
        items={places}
        reason={canWalk ? null : (noCharacter ?? ctx.permission('move_party').reason)}
        emptyReason="The party knows no way to another place."
      />
      {treasure && (
        <RoomKey id="explore.treasure" label="Take" icon="chest" keys="shift+g" run={() => focusTreasure()} />
      )}
      {transition && ctx.can('use_stairs') && (
        <RoomKey
          id="explore.stairs"
          label={transitionAction(transition)}
          icon={transition.kind === 'stairs_up' ? 'arrow-up' : 'stairs'}
          keys="u"
          run={() => ctx.run({ command_type: 'use_stairs' })}
        />
      )}
      <WayOutKey
        label={exit?.label ?? (ctx.view.travel == null ? 'Return to town' : 'Walk to exit')}
        icon={exit?.icon ?? (ctx.view.travel == null ? 'town' : 'door')}
        enabled={canLeave || (exit === null && out !== undefined)}
        reason={
          exit === null
            ? canWalk
              ? "The party doesn't know the way out of this level."
              : (noCharacter ?? ctx.permission('move_party').reason)
            : (exit.reason ?? ctx.permission(exit.command).reason)
        }
        run={() => {
          if (exit !== null) void send({ command_type: exit.command });
          else if (out !== undefined && store.getState().walk?.to.kind !== 'way_out') walkTo(out);
        }}
      />
      <ActionBarDivider />
      <MenuAction
        id="explore.other"
        label="More"
        icon="more"
        keys="m"
        items={more}
        reason={null}
        emptyReason={noCharacter ?? 'The party has no other actions here.'}
      />
      <CommandFormDialog commandType={form} onClose={() => setForm(null)} />
    </>
  );
}
