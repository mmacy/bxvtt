import { ContextMenu as ContextPrimitive, DropdownMenu as DropdownPrimitive } from 'radix-ui';
import {
  isValidElement,
  useId,
  useRef,
  type ComponentType,
  type ReactElement,
  type ReactNode,
  type Ref,
} from 'react';
import { Icon, type IconName } from '../icons/Icon';
import { cx } from '../lib/cx';
import { useControllableState } from '../lib/hooks';
import { useMenuPress, type PointerPress } from '../lib/menuPress';
import { useCloseWithScope } from './choiceScope';
import { Kbd, ariaKeyShortcuts } from './Kbd';
import { Tooltip } from './Popover';
import styles from './Menu.module.css';

export type MenuEntry =
  | {
      type?: 'item';
      label: string;
      icon?: IconName;
      shortcut?: string | string[];
      onSelect?: () => void;
      /** Marks a destructive item, such as "Remove from table". */
      danger?: boolean;
      /** The item's accessible name, when it says more than the label. It begins with the label. */
      ariaLabel?: string;
      disabled?: boolean;
      /**
       * Why the item is unavailable, shown under its label while `disabled` is true, such as "Make another member a
       * referee first." The item stays reachable with the arrow keys, announces itself as disabled, and does
       * nothing when chosen.
       */
      disabledReason?: string | null;
      /**
       * A sentence under the label that says more about the choice, such as "Puts away the shield." It is the
       * item's accessible description. On an unavailable item it follows the reason.
       */
      description?: string | null;
    }
  | {
      type: 'checkbox';
      label: string;
      checked: boolean;
      onCheckedChange: (checked: boolean) => void;
      /**
       * Muted text after the label, such as a level's number, "Level 2", beside its name. It is part of the item's
       * accessible name, after a comma: "The Pan Halls, Level 2". The label truncates first.
       */
      secondary?: string;
      /**
       * One icon or several after the label (and after `secondary`) that state something about the choice. Each
       * `label` is its icon's tooltip, and it joins the item's accessible name after a comma: "Catacombs, Level 2,
       * Unvisited".
       */
      after?: MenuMark | readonly MenuMark[];
      disabled?: boolean;
      /** Why the item can't be changed, shown under its label while `disabled` is true. Its check mark stays. */
      disabledReason?: string | null;
    }
  | {
      /**
       * One choice of a radio group, with the check mark a checkbox entry draws on the chosen one. Every radio entry
       * in a menu belongs to one group, so at most one is `checked`.
       */
      type: 'radio';
      /**
       * What the entry stands for, such as a member ID, unique in the menu. Pass it when entries can move, come, or go
       * while the menu is open, so the highlight stays on the same choice. Without it, an entry is its place in the
       * list.
       */
      id?: string;
      label: string;
      checked: boolean;
      onSelect: () => void;
      /**
       * A picture of the choice, up to 24 px high, between the check mark and the label, such as a character's token.
       * A screen reader skips it, so the label says what it shows.
       */
      leading?: ReactNode;
      /**
       * Muted text at the end of the entry, such as who plays a character. It is part of the entry's accessible name,
       * after a comma: "Wren, Sam". Text wider than a little under half of the menu truncates.
       */
      secondary?: string;
      /** The entry's accessible name, when it says more than the label and `secondary`. It begins with the label. */
      ariaLabel?: string;
    }
  | { type: 'separator' }
  | { type: 'label'; label: string }
  | {
      type: 'submenu';
      label: string;
      icon?: IconName;
      items: MenuEntry[];
      /** Text under the label, as on a plain item. */
      description?: string | null;
      disabled?: boolean;
      /** Why the submenu is unavailable, shown under its label while `disabled` is true. */
      disabledReason?: string | null;
    };

/** An icon after a menu item's label, with its accessible name, such as `{ icon: 'eye-off', label: 'Unvisited' }`. */
export interface MenuMark {
  icon: IconName;
  label: string;
}

/** The marks of an entry as a list. */
function marksOf(after: MenuMark | readonly MenuMark[] | undefined): readonly MenuMark[] {
  if (after === undefined) return [];
  return 'icon' in after ? [after] : after;
}

/**
 * The accessible name of an item with secondary text or marks: the label, the secondary text, and each mark's name,
 * joined by commas, such as "Catacombs, Level 2, Unvisited". `undefined` for an item with neither, whose content
 * names it. The name is set whole, because the browser's name from the content puts a space at each flex item's
 * edge, which a hidden comma can't place right ("Catacombs , Level 2").
 */
function itemName(
  label: string,
  secondary: string | undefined,
  marks: readonly MenuMark[],
): string | undefined {
  const parts = [secondary ?? '', ...marks.map((mark) => mark.label)].filter((part) => part !== '');
  return parts.length === 0 ? undefined : [label, ...parts].join(', ');
}

/** The secondary text and the marks after an item's label. */
function ItemExtras({ secondary, marks }: { secondary: string | undefined; marks: readonly MenuMark[] }) {
  return (
    <>
      {secondary !== undefined && secondary !== '' && <span className={styles.secondary}>{secondary}</span>}
      {marks.map((mark) => (
        <ItemMark key={`${mark.icon}-${mark.label}`} mark={mark} />
      ))}
    </>
  );
}

/** A mark after an item's label: its icon, named, with its name as its tooltip. */
function ItemMark({ mark }: { mark: MenuMark }) {
  return (
    <Tooltip content={mark.label} describe={false}>
      <span className={styles.mark}>
        <Icon name={mark.icon} size={14} label={mark.label} />
      </span>
    </Tooltip>
  );
}

interface ChildProps {
  className?: string;
  children?: ReactNode;
}

interface MenuParts {
  Item: ComponentType<
    ChildProps & {
      disabled?: boolean;
      onSelect?: (event: Event) => void;
      'aria-keyshortcuts'?: string;
      'aria-disabled'?: boolean;
      'aria-describedby'?: string;
      'aria-checked'?: boolean;
      'aria-label'?: string;
      role?: string;
      'data-disabled'?: string;
    }
  >;
  CheckboxItem: ComponentType<
    ChildProps & {
      checked?: boolean;
      onCheckedChange?: (checked: boolean) => void;
      disabled?: boolean;
      'aria-label'?: string;
    }
  >;
  RadioGroup: ComponentType<ChildProps & { value?: string; 'aria-label'?: string }>;
  RadioItem: ComponentType<
    ChildProps & {
      value: string;
      onSelect?: (event: Event) => void;
      textValue?: string;
      'aria-label'?: string;
    }
  >;
  ItemIndicator: ComponentType<ChildProps>;
  Separator: ComponentType<ChildProps>;
  Label: ComponentType<ChildProps & { id?: string }>;
  Sub: ComponentType<{ children?: ReactNode }>;
  SubTrigger: ComponentType<ChildProps & { disabled?: boolean; 'aria-describedby'?: string }>;
  SubContent: ComponentType<
    ChildProps & {
      sideOffset?: number;
      alignOffset?: number;
      collisionPadding?: number;
      onFocusOutside?: (event: Event) => void;
      ref?: Ref<HTMLDivElement>;
    }
  >;
  Portal: ComponentType<{ children?: ReactNode }>;
}

/** The reason at the menu's head that holds for every item, for one of them. */
interface SharedReason {
  /** The ID of the element with the reason. */
  id: string;
  /** Whether the item is the menu's first. */
  first: boolean;
}

/**
 * An item that can't be chosen, with the reason under its label, or at the menu's head when every item has the same. It
 * stays focusable, unlike a Radix disabled item, so a keyboard or screen reader user reaches the reason too.
 */
function UnavailableItem({
  parts,
  label,
  icon,
  reason,
  shared,
  danger,
  checked,
  secondary,
  marks = [],
  description,
}: {
  parts: MenuParts;
  label: string;
  icon?: IconName;
  reason: string;
  /** The reason at the menu's head that holds for every item, or `null` when the item says its own. */
  shared: SharedReason | null;
  /** For a plain item, the sentence after the reason. */
  description?: string | null;
  danger?: boolean;
  /** For a checkbox item, whether it is checked, so it keeps its role and state. */
  checked?: boolean;
  /** For a checkbox item, its muted text after the label. */
  secondary?: string;
  /** For a checkbox item, its marks after the label. */
  marks?: readonly MenuMark[];
}) {
  const ownId = useId();
  // The first item has the reason at the head as its description, so a screen reader reads it once.
  const reasonId = shared === null ? ownId : shared.first ? shared.id : null;
  const descriptionId = useId();
  const described = description !== undefined && description !== null && description !== '';
  return (
    <parts.Item
      className={cx(
        styles.item,
        styles.unavailable,
        checked === undefined && styles.wraps,
        danger && styles.danger,
      )}
      {...(checked === undefined ? {} : { role: 'menuitemcheckbox', 'aria-checked': checked })}
      aria-disabled={true}
      data-disabled=""
      aria-describedby={cx(reasonId, described && descriptionId) || undefined}
      aria-label={itemName(label, secondary, marks)}
      // Choosing it keeps the menu open, so the reason stays in view.
      onSelect={(event) => event.preventDefault()}
    >
      <span className={styles.iconSlot}>{icon && <Icon name={icon} size={16} />}</span>
      <span className={styles.itemText}>
        <span className={styles.itemLabel}>{label}</span>
        {shared === null && (
          <span id={ownId} className={styles.itemReason} aria-hidden="true">
            {reason}
          </span>
        )}
        {described && (
          <span id={descriptionId} className={styles.itemReason} aria-hidden="true">
            {description}
          </span>
        )}
      </span>
      <ItemExtras secondary={secondary} marks={marks} />
    </parts.Item>
  );
}

/** A plain item that can be chosen, with its description, when it has one, under its label. */
function PlainItem({
  parts,
  entry,
}: {
  parts: MenuParts;
  entry: Extract<MenuEntry, { label: string; type?: 'item' }>;
}) {
  const descriptionId = useId();
  const { description } = entry;
  const described = description !== undefined && description !== null && description !== '';
  return (
    <parts.Item
      className={cx(styles.item, styles.wraps, described && styles.described, entry.danger && styles.danger)}
      disabled={entry.disabled}
      onSelect={() => entry.onSelect?.()}
      aria-keyshortcuts={entry.shortcut ? ariaKeyShortcuts(entry.shortcut) : undefined}
      aria-label={entry.ariaLabel}
      aria-describedby={described ? descriptionId : undefined}
    >
      <span className={styles.iconSlot}>{entry.icon && <Icon name={entry.icon} size={16} />}</span>
      {described ? (
        <span className={styles.itemText}>
          <span className={styles.itemLabel}>{entry.label}</span>
          <span id={descriptionId} className={styles.itemReason} aria-hidden="true">
            {description}
          </span>
        </span>
      ) : (
        <span className={styles.itemLabel}>{entry.label}</span>
      )}
      {entry.shortcut && <Kbd keys={entry.shortcut} decorative className={styles.shortcut} />}
    </parts.Item>
  );
}

/** An item that opens a submenu, with its description, when it has one, under its label. */
function SubMenuTrigger({
  parts,
  entry,
}: {
  parts: MenuParts;
  entry: Extract<MenuEntry, { type: 'submenu' }>;
}) {
  const descriptionId = useId();
  const { description } = entry;
  const described = description !== undefined && description !== null && description !== '';
  return (
    <parts.SubTrigger
      className={cx(styles.item, styles.wraps, described && styles.described)}
      disabled={entry.disabled}
      aria-describedby={described ? descriptionId : undefined}
    >
      <span className={styles.iconSlot}>{entry.icon && <Icon name={entry.icon} size={16} />}</span>
      <span className={styles.itemText}>
        <span className={styles.itemLabel}>{entry.label}</span>
        {described && (
          <span id={descriptionId} className={styles.itemReason} aria-hidden="true">
            {description}
          </span>
        )}
      </span>
      <Icon name="chevron-right" size={14} className={styles.subChevron} />
    </parts.SubTrigger>
  );
}

/** The room, in pixels, that a menu keeps between itself and the edge of the screen. */
export const MENU_GUTTER = 16;

/**
 * How far to move a menu sideways so it keeps `gutter` pixels from the edges of the screen, and none when it
 * already does. A menu too wide for both gutters keeps the left one.
 *
 * @param left - The menu's left edge.
 * @param width - The menu's width.
 * @param viewport - The width of the screen.
 * @param gutter - The room to keep at each edge.
 * @returns The distance to move right, which is negative to move left.
 */
export function gutterShift(left: number, width: number, viewport: number, gutter: number): number {
  if (left < gutter) return gutter - left;
  const overflow = left + width - (viewport - gutter);
  return overflow > 0 ? -overflow : 0;
}

/**
 * Keeps a submenu clear of the screen's edges. Radix opens a submenu beside its parent, on the side with more room,
 * and lets it run off the screen when neither side has room for it, as at phone width. This moves the submenu over
 * its parent just far enough to keep the gutter. It reads the position of Radix's wrapper, which moves whenever
 * Radix places the menu again, and shifts the menu itself with the `translate` property, which the wrapper's
 * `transform` doesn't touch.
 *
 * @param content - The submenu's content element, as it mounts, or `null` as it unmounts.
 * @returns A function that stops watching the wrapper.
 */
function keepInGutter(content: HTMLDivElement | null): (() => void) | undefined {
  const wrapper = content?.parentElement;
  if (!content || !wrapper) return undefined;
  const place = () => {
    const width = content.offsetWidth;
    if (width === 0) return;
    const shift = gutterShift(wrapper.getBoundingClientRect().left, width, window.innerWidth, MENU_GUTTER);
    content.style.translate = shift === 0 ? '' : `${shift}px 0`;
  };
  const observer = new MutationObserver(place);
  observer.observe(wrapper, { attributes: true, attributeFilter: ['style'] });
  place();
  return () => observer.disconnect();
}

/** A submenu's content, kept clear of the screen's edges. */
function SubMenuContent({ parts, children }: { parts: MenuParts; children: ReactNode }) {
  const content = useRef<HTMLDivElement | null>(null);
  return (
    <parts.SubContent
      className={styles.content}
      sideOffset={4}
      alignOffset={-5}
      collisionPadding={MENU_GUTTER}
      ref={(element) => {
        content.current = element;
        return keepInGutter(element);
      }}
      // A submenu moved over its parent covers the pointer that opened it, so the pointer leaves the parent's item
      // and Radix focuses the parent menu, which would close the submenu the moment it opens.
      onFocusOutside={(event) => {
        const target = event.target;
        const shifted = content.current !== null && content.current.style.translate !== '';
        if (shifted && target instanceof HTMLElement && target.getAttribute('role') === 'menu') {
          event.preventDefault();
        }
      }}
    >
      {children}
    </parts.SubContent>
  );
}

/** The value of a radio entry, which the menu's one radio group reads: from its ID, or from its index in the menu. */
function radioValue(entry: Extract<MenuEntry, { type: 'radio' }>, index: number): string {
  return entry.id === undefined ? `radio-${index}` : `id-${entry.id}`;
}

/**
 * The reason that every item of a menu is unavailable, when there are several and all have the same one, or `null`.
 */
function sharedReason(entries: readonly MenuEntry[]): string | null {
  const reasons = entries.flatMap((entry) => {
    if (entry.type === 'separator' || entry.type === 'label') return [];
    return [entry.type !== 'radio' && entry.disabled === true ? (entry.disabledReason ?? '') : ''];
  });
  const [first] = reasons;
  return reasons.length > 1 && first && reasons.every((reason) => reason === first) ? first : null;
}

/**
 * A menu's entries. When one reason makes every item unavailable, the menu says it once, at its head. A menu with radio
 * entries is one radio group, with its labels and separators inside it, so its checked entry is the group's value. When a
 * label starts the menu and is its only one, it names the group.
 */
function Entries({ entries, parts }: { entries: MenuEntry[]; parts: MenuParts }) {
  const sharedId = useId();
  const reason = sharedReason(entries);
  if (reason !== null)
    return (
      <>
        <parts.Label id={sharedId} className={cx(styles.label, styles.sharedReason)}>
          {reason}
        </parts.Label>
        {renderEach(entries, parts, sharedId)}
      </>
    );
  const rendered = renderEach(entries, parts, null);
  if (!entries.some((entry) => entry.type === 'radio')) return rendered;
  const checked = entries.flatMap((entry, index) =>
    entry.type === 'radio' && entry.checked ? [radioValue(entry, index)] : [],
  );
  const [first, ...rest] = entries;
  const name =
    first?.type === 'label' && !rest.some((entry) => entry.type === 'label') ? first.label : undefined;
  return (
    <parts.RadioGroup value={checked[0] ?? ''} aria-label={name}>
      {rendered}
    </parts.RadioGroup>
  );
}

/** @param sharedId - The ID of the reason at the menu's head, which holds for every item, or `null`. */
function renderEach(entries: MenuEntry[], parts: MenuParts, sharedId: string | null): ReactNode {
  const first = entries.findIndex((entry) => entry.type !== 'separator' && entry.type !== 'label');
  return entries.map((entry, index) => {
    const shared = sharedId === null ? null : { id: sharedId, first: index === first };
    const key =
      entry.type === 'radio' && entry.id !== undefined
        ? radioValue(entry, index)
        : `${entry.type ?? 'item'}-${'label' in entry ? entry.label : index}-${index}`;
    if (
      (entry.type === undefined || entry.type === 'item' || entry.type === 'submenu') &&
      entry.disabled &&
      entry.disabledReason
    ) {
      return (
        <UnavailableItem
          key={key}
          parts={parts}
          label={entry.label}
          icon={entry.icon}
          reason={entry.disabledReason}
          shared={shared}
          danger={entry.type !== 'submenu' && entry.danger}
          description={entry.description}
        />
      );
    }
    if (entry.type === 'checkbox' && entry.disabled && entry.disabledReason) {
      return (
        <UnavailableItem
          key={key}
          parts={parts}
          label={entry.label}
          icon={entry.checked ? 'check' : undefined}
          checked={entry.checked}
          reason={entry.disabledReason}
          shared={shared}
          secondary={entry.secondary}
          marks={marksOf(entry.after)}
        />
      );
    }
    switch (entry.type) {
      case 'separator':
        return <parts.Separator key={key} className={styles.separator} />;
      case 'label':
        return (
          <parts.Label key={key} className={styles.label}>
            {entry.label}
          </parts.Label>
        );
      case 'radio':
        return (
          <parts.RadioItem
            key={key}
            className={styles.item}
            value={radioValue(entry, index)}
            onSelect={() => entry.onSelect()}
            // Typing jumps to an entry by its label, and not by the text in its picture.
            textValue={entry.label}
            aria-label={entry.ariaLabel ?? itemName(entry.label, entry.secondary, [])}
          >
            <span className={styles.iconSlot}>
              <parts.ItemIndicator>
                <Icon name="check" size={14} />
              </parts.ItemIndicator>
            </span>
            {entry.leading !== undefined && (
              <span className={styles.leading} aria-hidden="true">
                {entry.leading}
              </span>
            )}
            <span className={styles.itemLabel}>{entry.label}</span>
            {entry.secondary !== undefined && entry.secondary !== '' && (
              <span className={cx(styles.secondary, styles.secondaryShort)}>{entry.secondary}</span>
            )}
          </parts.RadioItem>
        );
      case 'checkbox': {
        const marks = marksOf(entry.after);
        return (
          <parts.CheckboxItem
            key={key}
            className={styles.item}
            checked={entry.checked}
            onCheckedChange={entry.onCheckedChange}
            disabled={entry.disabled}
            aria-label={itemName(entry.label, entry.secondary, marks)}
          >
            <span className={styles.iconSlot}>
              <parts.ItemIndicator>
                <Icon name="check" size={14} />
              </parts.ItemIndicator>
            </span>
            <span className={styles.itemLabel}>{entry.label}</span>
            <ItemExtras secondary={entry.secondary} marks={marks} />
          </parts.CheckboxItem>
        );
      }
      case 'submenu':
        return (
          <parts.Sub key={key}>
            <SubMenuTrigger parts={parts} entry={entry} />
            <parts.Portal>
              <SubMenuContent parts={parts}>
                <Entries entries={entry.items} parts={parts} />
              </SubMenuContent>
            </parts.Portal>
          </parts.Sub>
        );
      default:
        return <PlainItem key={key} parts={parts} entry={entry} />;
    }
  });
}

const dropdownParts: MenuParts = {
  Item: DropdownPrimitive.Item,
  CheckboxItem: DropdownPrimitive.CheckboxItem,
  RadioGroup: DropdownPrimitive.RadioGroup,
  RadioItem: DropdownPrimitive.RadioItem,
  ItemIndicator: DropdownPrimitive.ItemIndicator,
  Separator: DropdownPrimitive.Separator,
  Label: DropdownPrimitive.Label,
  Sub: DropdownPrimitive.Sub,
  SubTrigger: DropdownPrimitive.SubTrigger,
  SubContent: DropdownPrimitive.SubContent,
  Portal: DropdownPrimitive.Portal,
};

const contextParts: MenuParts = {
  Item: ContextPrimitive.Item,
  CheckboxItem: ContextPrimitive.CheckboxItem,
  RadioGroup: ContextPrimitive.RadioGroup,
  RadioItem: ContextPrimitive.RadioItem,
  ItemIndicator: ContextPrimitive.ItemIndicator,
  Separator: ContextPrimitive.Separator,
  Label: ContextPrimitive.Label,
  Sub: ContextPrimitive.Sub,
  SubTrigger: ContextPrimitive.SubTrigger,
  SubContent: ContextPrimitive.SubContent,
  Portal: ContextPrimitive.Portal,
};

/**
 * The items of a dropdown menu, for a kit component that builds its own menu from the Radix parts, such as
 * `ActionBarMenu`. Features use `DropdownMenu`.
 */
export function renderDropdownEntries(entries: MenuEntry[]): ReactNode {
  return <Entries entries={entries} parts={dropdownParts} />;
}

/** The class name of a menu's content, for a kit component that builds its own menu. */
export const menuContentClass = styles.content;

export interface DropdownMenuProps {
  /** The element that opens the menu, usually an IconButton or Button. */
  trigger: ReactElement;
  items: MenuEntry[];
  side?: 'top' | 'right' | 'bottom' | 'left';
  align?: 'start' | 'center' | 'end';
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Runs as the menu goes, just before its trigger takes focus back. */
  onClosed?: () => void;
  /**
   * The press outside the trigger that opened the menu, such as a right-click on a map, from `pressOn`. That press may
   * then end on an entry and choose it. A press that began on the trigger always may.
   */
  openedBy?: PointerPress | null;
}

/**
 * Whether a trigger element is disabled. The menu passes it on to Radix, which then ignores the arrow key and
 * pointer down that would open it, so an unavailable trigger that stays focusable keeps its menu shut.
 */
function triggerDisabled(trigger: ReactElement): boolean {
  if (!isValidElement<{ disabled?: unknown }>(trigger)) return false;
  return trigger.props.disabled === true;
}

/**
 * Moves focus to a menu's checked radio entry once the menu has opened, and scrolls it into view, in place of the
 * entry Radix focuses. A menu without one keeps Radix's focus. Radix focuses the content after its children mount,
 * so this waits a task.
 *
 * @param content - The menu's content element, as it mounts, or `null` as it unmounts.
 */
function focusChecked(content: HTMLDivElement | null): void {
  if (content === null) return;
  setTimeout(() => {
    const checked = content.querySelector<HTMLElement>('[role="menuitemradio"][aria-checked="true"]');
    if (checked === null || !content.isConnected) return;
    checked.focus({ preventScroll: true });
    checked.scrollIntoView?.({ block: 'nearest' });
  }, 0);
}

/**
 * A menu of actions that opens from a button. Arrow keys move, type-ahead jumps, Escape closes. A menu taller than the
 * room on screen scrolls inside itself, and a menu of radio entries opens on its checked entry. A press that began
 * outside the menu and its trigger chooses nothing when it ends on an entry.
 */
export function DropdownMenu({
  trigger,
  items,
  side = 'bottom',
  align = 'start',
  open,
  onOpenChange,
  onClosed,
  openedBy,
}: DropdownMenuProps) {
  const press = useMenuPress(openedBy);
  const [isOpen, setOpen] = useControllableState(open, false, onOpenChange);
  useCloseWithScope(isOpen, () => setOpen(false));
  return (
    <DropdownPrimitive.Root open={isOpen} onOpenChange={setOpen}>
      <DropdownPrimitive.Trigger asChild disabled={triggerDisabled(trigger)}>
        {trigger}
      </DropdownPrimitive.Trigger>
      <DropdownPrimitive.Portal>
        <DropdownPrimitive.Content
          className={styles.content}
          side={side}
          align={align}
          sideOffset={4}
          collisionPadding={MENU_GUTTER}
          ref={focusChecked}
          onCloseAutoFocus={onClosed}
          {...press}
        >
          <Entries entries={items} parts={dropdownParts} />
        </DropdownPrimitive.Content>
      </DropdownPrimitive.Portal>
    </DropdownPrimitive.Root>
  );
}

export interface ContextMenuProps {
  /** The area that opens the menu on right-click or the context-menu key. */
  children: ReactElement;
  items: MenuEntry[];
  onOpenChange?: (open: boolean) => void;
}

/**
 * A menu that opens on right-click, long press, or Shift+F10, such as actions on a token.
 * Offer the same actions somewhere visible as well; a context menu is a shortcut.
 */
export function ContextMenu({ children, items, onOpenChange }: ContextMenuProps) {
  const [isOpen, setOpen] = useControllableState(undefined, false, onOpenChange);
  useCloseWithScope(isOpen, () => setOpen(false));
  return (
    <ContextPrimitive.Root open={isOpen} onOpenChange={setOpen}>
      <ContextPrimitive.Trigger asChild>{children}</ContextPrimitive.Trigger>
      <ContextPrimitive.Portal>
        <ContextPrimitive.Content className={styles.content} collisionPadding={MENU_GUTTER}>
          <Entries entries={items} parts={contextParts} />
        </ContextPrimitive.Content>
      </ContextPrimitive.Portal>
    </ContextPrimitive.Root>
  );
}
