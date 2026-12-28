import { forwardRef, useMemo, useState, type ComponentPropsWithoutRef } from 'react';
import {
  canSendCommand,
  formatShortcut,
  noCharacterReason,
  useAction,
  useAlone,
  useFeed,
  useLegalCommands,
  usePermissionContext,
  useShortcut,
  useShownGame,
  useTableStore,
  useTableUi,
  useTextContext,
} from '@/app';
import { lightEntries, lightUnavailableReason } from '@/features/explore/actions';
import { CommandFormDialog } from '@/features/explore/CommandForm';
import { otherEntries, RestAction } from '@/features/explore/ExploreActions';
import { useActionContext } from '@/features/explore/hooks';
import { useExploreSend } from '@/features/explore/useExploreSend';
import { DIRECTION_KEYS, estimateText, hexDirectionLabel, type HexDirection } from '@/hexmap';
import {
  ActionBarDivider,
  ActionBarItem,
  ActionBarMenu,
  Button,
  DropdownMenu,
  useDialogOpen,
  type IconName,
  type MenuEntry,
} from '@/ui';
import { useDirection } from './direction';
import { FORCED_REASON, MARCH_REASON } from './MarchLine';
import { lastHeading, orderText } from './march';
import { aimText, closedText } from './moves';
import { useOrderRefusal } from './orders';
import { useMarch } from './useMarch';

const ARROWS: Record<HexDirection, IconName> = {
  north: 'arrow-up',
  northeast: 'arrow-up-right',
  southeast: 'arrow-down-right',
  south: 'arrow-down',
  southwest: 'arrow-down-left',
  northwest: 'arrow-up-left',
};

/** The items of the open menu. A menu that has just closed can still be on screen for a moment. */
const OPEN_ITEMS = '[role="menu"][data-state="open"] [role="menuitem"]';

/**
 * Moves focus to an entry of the menu that just opened, by its place, and with `inside`, on into its submenu. The menu
 * mounts a moment after it is asked to open.
 */
function focusEntry(index: number, inside = false, tries = 0): void {
  requestAnimationFrame(() => {
    const entry = document.querySelectorAll<HTMLElement>(OPEN_ITEMS)[index];
    if (entry === undefined) {
      if (tries < 30) focusEntry(index, inside, tries + 1);
      return;
    }
    entry.focus();
    if (inside && entry.getAttribute('aria-disabled') !== 'true')
      entry.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  });
}

interface DirectionMenuProps extends ComponentPropsWithoutRef<'button'> {
  items: MenuEntry[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  chosen: HexDirection | null;
}

/** The bar's **Direction** button with its menu. The bar gives it the props of a button, for its arrow keys. */
const DirectionMenu = forwardRef<HTMLButtonElement, DirectionMenuProps>(function DirectionMenu(
  { items, open, onOpenChange, chosen, ...props },
  ref,
) {
  const label = chosen === null ? 'Direction' : hexDirectionLabel(chosen);
  return (
    <DropdownMenu
      open={open}
      onOpenChange={onOpenChange}
      side="top"
      items={items}
      trigger={
        <Button
          {...props}
          ref={ref}
          size="sm"
          variant="secondary"
          icon={chosen === null ? 'compass' : ARROWS[chosen]}
          iconEnd="chevron-up"
          aria-label={chosen === null ? undefined : `Direction, ${label}`}
        >
          {label}
        </Button>
      }
    />
  );
});

/**
 * The action bar while the party travels: the direction, the two orders to march in it, the camp, and **More**. A
 * direction stays free to choose for a person who may not march, for its time and its aim.
 */
export function TravelActions() {
  const { view } = useShownGame();
  const text = useTextContext();
  const ctx = useActionContext();
  const feed = useFeed();
  const session = useTableStore((s) => s.game?.session_id ?? null);
  const permissions = usePermissionContext();
  const refusal = useOrderRefusal();
  const legal = useLegalCommands();
  const openSheet = useTableUi((s) => s.openCharacterSheet);
  const setDiceOpen = useTableUi((s) => s.setDiceOpen);
  const alone = useAlone();
  const dialogOpen = useDialogOpen();
  const { moves, choose } = useDirection();
  const { chosen, march, forced, shared } = useMarch();
  const { send, pendingType } = useExploreSend();
  // The menu is about the party's place as it was when it opened, so it closes when the game moves on.
  const revision = useTableStore((s) => s.game?.revision ?? null);
  const [openedAt, setOpenedAt] = useState<number | null>(null);
  const directionOpen = openedAt !== null && openedAt === revision;
  const [moreOpen, setMoreOpen] = useState(false);
  const [form, setForm] = useState<string | null>(null);
  const travel = view?.travel ?? null;
  const noCharacter = noCharacterReason(permissions);

  const directions = useMemo<MenuEntry[]>(
    () =>
      travel === null
        ? []
        : moves.map((move) => ({
            label: hexDirectionLabel(move.direction),
            icon: ARROWS[move.direction],
            shortcut: DIRECTION_KEYS[move.direction],
            disabled: !move.open,
            disabledReason: closedText(move, text),
            description:
              [estimateText(move), aimText(travel, move)].filter((part) => part !== null).join(' · ') || null,
            onSelect: () => choose(move.direction),
          })),
    [travel, moves, text, choose],
  );
  const more = useMemo<MenuEntry[]>(() => {
    if (ctx === null) return [];
    const light = lightEntries(ctx);
    const unavailable =
      light.length > 0
        ? null
        : (noCharacter ??
          lightUnavailableReason(ctx, (memberId) => canSendCommand(permissions, 'light_source', memberId)));
    const entries: MenuEntry[] = [
      {
        type: 'submenu',
        label: 'Light',
        icon: 'torch',
        items: light,
        disabled: unavailable !== null,
        disabledReason: unavailable,
      },
      ...otherEntries(ctx, legal, openSheet, setForm),
    ];
    // Alone, the story has no message box, so the dice are here.
    if (alone)
      entries.push(
        { type: 'separator' },
        { label: 'Roll dice', icon: 'dice', onSelect: () => setDiceOpen(true) },
      );
    return entries;
  }, [ctx, noCharacter, permissions, legal, openSheet, alone, setDiceOpen]);

  const openDirections = () => {
    setOpenedAt(revision);
    const last = chosen?.direction ?? lastHeading(feed, session);
    const index = moves.findIndex((move) => move.direction === last && move.open);
    if (index !== -1) focusEntry(index);
  };
  const openMore = (light: boolean) => {
    setMoreOpen(true);
    if (light) focusEntry(0, true);
  };
  const go = (force: boolean) => {
    if (chosen === null || pendingType !== null || (force ? forced : march) !== null) return;
    void send({ command_type: 'travel', direction: chosen.direction, forced: force });
  };
  // A key of the page does nothing under a dialog, whose list of keys still shows it.
  const key = (run: () => void) => () => {
    if (!dialogOpen) run();
  };
  const runMarch = () => (chosen === null ? openDirections() : go(false));
  useShortcut({ id: 'travel.march', keys: 'g', label: 'March', group: 'Travel', run: key(runMarch) });
  useShortcut({
    id: 'travel.light',
    keys: 't',
    label: 'Light',
    group: 'Travel',
    run: key(() => openMore(true)),
  });
  useShortcut({
    id: 'travel.more',
    keys: 'm',
    label: 'More',
    group: 'Travel',
    run: key(() => openMore(false)),
  });
  useAction({
    id: 'travel.march',
    label: chosen === null ? 'Direction' : 'March',
    group: 'Travel',
    icon: 'footprints',
    shortcut: 'g',
    disabled: chosen !== null && march !== null,
    disabledReason: march,
    run: runMarch,
  });
  useAction({
    id: 'travel.forced',
    label: 'Force march',
    group: 'Travel',
    icon: 'footprints',
    disabled: forced !== null,
    disabledReason: forced,
    run: () => go(true),
  });
  if (travel === null) return null;
  return (
    <>
      <ActionBarItem keepLabel>
        <DirectionMenu
          items={directions}
          open={directionOpen}
          onOpenChange={(open) => (open ? openDirections() : setOpenedAt(null))}
          chosen={chosen?.direction ?? null}
        />
      </ActionBarItem>
      <ActionBarItem keepLabel>
        <Button
          size="sm"
          variant="primary"
          shortcut="G"
          loading={pendingType === 'travel'}
          tooltip={chosen === null ? undefined : orderText(chosen, false)}
          disabled={march !== null}
          disabledBy={MARCH_REASON}
          onClick={() => go(false)}
        >
          March
        </Button>
      </ActionBarItem>
      <ActionBarItem keepLabel>
        <Button
          size="sm"
          variant="secondary"
          tooltip={chosen === null ? undefined : orderText(chosen, true)}
          disabled={forced !== null}
          disabledBy={shared ? MARCH_REASON : FORCED_REASON}
          onClick={() => go(true)}
        >
          Force march
        </Button>
      </ActionBarItem>
      <ActionBarDivider />
      <RestAction
        loading={pendingType === 'rest'}
        refusal={travel.rest_rejections.length === 0 ? null : refusal('rest', travel.rest_rejections)}
      />
      <ActionBarMenu
        label="More"
        icon="more"
        items={more}
        shortcut={formatShortcut('m')}
        open={moreOpen}
        onOpenChange={setMoreOpen}
      />
      <CommandFormDialog commandType={form} onClose={() => setForm(null)} />
    </>
  );
}
