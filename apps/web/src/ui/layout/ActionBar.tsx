import { DropdownMenu as DropdownPrimitive, Toolbar } from 'radix-ui';
import {
  cloneElement,
  createContext,
  isValidElement,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Button, IconButton, type ButtonVariant } from '../components/Button';
import {
  DropdownMenu,
  MENU_GUTTER,
  menuContentClass,
  renderDropdownEntries,
  type MenuEntry,
} from '../components/Menu';
import { ariaKeyShortcuts } from '../components/Kbd';
import { Tooltip } from '../components/Popover';
import { useCloseWithScope } from '../components/choiceScope';
import type { IconName } from '../icons/Icon';
import { useControllableState } from '../lib/hooks';
import { useMenuPress } from '../lib/menuPress';
import styles from './TableLayout.module.css';

/** What the bar's overflow menu needs to list an `ActionBarMenu` as a submenu. */
interface MenuRecord {
  label: string;
  icon?: IconName;
  items: MenuEntry[];
  disabled: boolean;
  disabledReason?: string | null;
}

interface ActionBarContextValue {
  /** Records a menu item's entries under its button, and returns the function that removes them. */
  register: (element: HTMLElement, record: MenuRecord) => () => void;
  /** Moves focus on after an act, when the bar was given somewhere for it to go. */
  moveOn: () => void;
}

const ActionBarContext = createContext<ActionBarContextValue | null>(null);

const OVERFLOWED = 'data-overflowed';
const KEEP_LABEL = 'data-keep-label';
const BRIEF_LABEL = 'data-brief-label';
const NO_BRIEF = 'data-no-brief';
const SLACK = 0.5;

function isSeparator(element: Element): boolean {
  return element.getAttribute('role') === 'separator';
}

function widthOf(elements: readonly HTMLElement[], gap: number): number {
  let total = 0;
  for (const element of elements) {
    const { marginLeft, marginRight } = window.getComputedStyle(element);
    // A divider has margins of its own beside the gap.
    total += element.getBoundingClientRect().width;
    total += (Number.parseFloat(marginLeft) || 0) + (Number.parseFloat(marginRight) || 0);
  }
  return total + gap * Math.max(0, elements.length - 1);
}

/**
 * Fits the bar's items into its width. It first shows every item in full, then hides the shortcut keys, then the
 * labels of buttons that have an icon, then hides the brief labels (`BRIEF_LABEL`), and then moves items from the end
 * into the "More" menu. A button that keeps its label (`KEEP_LABEL`) goes last: only when it doesn't fit beside "More"
 * does the bar hide its label too and start again. It reads layout synchronously and writes only attributes the
 * components don't render, so nothing paints between the steps.
 *
 * @returns The items that moved into the overflow menu, in order.
 */
function fitItems(container: HTMLElement, more: HTMLElement | null): HTMLElement[] {
  const items = [...container.children].filter(
    (child): child is HTMLElement => child instanceof HTMLElement && child !== more,
  );
  container.removeAttribute('data-density');
  container.removeAttribute(NO_BRIEF);
  more?.removeAttribute('data-active');
  for (const item of items) {
    item.removeAttribute(OVERFLOWED);
    item.inert = false;
  }
  const shown = items.filter((item) => item.getClientRects().length > 0);
  const gap = Number.parseFloat(window.getComputedStyle(container).columnGap) || 0;
  const available = container.clientWidth;
  if (available <= 0 || widthOf(shown, gap) <= available + SLACK) return [];

  container.setAttribute('data-density', 'snug');
  if (widthOf(shown, gap) <= available + SLACK) return [];
  container.setAttribute('data-density', 'compact');
  if (widthOf(shown, gap) <= available + SLACK) return [];
  if (shown.some((item) => item.hasAttribute(BRIEF_LABEL))) {
    container.setAttribute(NO_BRIEF, '');
    if (widthOf(shown, gap) <= available + SLACK) return [];
  }

  if (!more) return [];
  more.setAttribute('data-active', '');
  const moreWidth = more.getBoundingClientRect().width;
  const fits = (kept: readonly HTMLElement[]) =>
    kept.length === 0 || widthOf(kept, gap) + gap + moreWidth <= available + SLACK;
  let kept = shown;
  if (shown.some((item) => item.hasAttribute(KEEP_LABEL))) {
    kept = dropLast(shown, fits, (item) => !item.hasAttribute(KEEP_LABEL));
    if (!fits(kept)) {
      container.setAttribute('data-density', 'icons');
      if (widthOf(shown, gap) <= available + SLACK) {
        more.removeAttribute('data-active');
        return [];
      }
      kept = shown;
    }
  }
  kept = dropLast(kept, fits, () => true);
  const hidden = shown.filter((item) => !kept.includes(item));
  for (const item of hidden) {
    item.setAttribute(OVERFLOWED, '');
    item.inert = true;
  }
  const moved = hidden.filter((item) => !isSeparator(item));
  if (moved.length === 0) more.removeAttribute('data-active');
  return moved;
}

/**
 * Leaves out items from the end, among those that may go, until the rest fit. A divider with nothing before it or
 * after it goes too.
 */
function dropLast(
  items: readonly HTMLElement[],
  fits: (kept: readonly HTMLElement[]) => boolean,
  mayGo: (item: HTMLElement) => boolean,
): HTMLElement[] {
  const kept = [...items];
  const trim = () => {
    for (let last = kept.at(-1); last && isSeparator(last); last = kept.at(-1)) kept.pop();
    for (let first = kept[0]; first && isSeparator(first); first = kept[0]) kept.shift();
  };
  while (!fits(kept)) {
    const index = kept.findLastIndex((item) => !isSeparator(item) && mayGo(item));
    if (index === -1) break;
    kept.splice(index, 1);
    trim();
  }
  return kept;
}

function sameElements(a: readonly HTMLElement[], b: readonly HTMLElement[]): boolean {
  return a.length === b.length && a.every((element, index) => element === b[index]);
}

/** The accessible name of a bar button, for its entry in the overflow menu. */
function nameOf(element: HTMLElement): string {
  const label = element.getAttribute('aria-label');
  if (label) return label;
  // A button with a short label holds both, and its long one is its name.
  const text =
    (element.querySelector('[data-long-label]') ?? element.querySelector('[data-button-label]') ?? element)
      .textContent ?? '';
  return text.replace(/\s+/g, ' ').trim();
}

/** Why a bar button is unavailable, from the description the kit gives an unavailable control. */
function reasonOf(element: HTMLElement): string | undefined {
  if (element.getAttribute('aria-disabled') !== 'true') return undefined;
  for (const id of (element.getAttribute('aria-describedby') ?? '').split(/\s+/)) {
    const description = id === '' ? null : document.getElementById(id);
    if (description?.hasAttribute('data-control-description')) {
      const text = description.textContent?.trim();
      if (text) return text;
    }
  }
  return undefined;
}

/** Presses a button that sits in the overflow, which is inert while it waits there. */
function press(element: HTMLElement): void {
  element.inert = false;
  if (element.getAttribute('aria-haspopup') === 'menu') {
    // A Radix menu trigger opens on pointer down, not on click. It opens at the end of the bar.
    element.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' }),
    );
  } else {
    element.click();
  }
  element.inert = true;
}

export interface ActionBarProps {
  /** Accessible name, such as "Party actions". */
  'aria-label': string;
  /**
   * Text or status on the leading edge, such as "Wren is the caller". Long text truncates. Below 760 px of bar
   * width the last `span` is hidden visually and stays for assistive technology. A `span` marked
   * `data-status-short` and `aria-hidden="true"` before it shows only then, as a short visible form such as
   * "No caller". A `StatusLine` keeps its text at every width instead: it wraps to two lines, and in a bar 480 px
   * wide or narrower it takes a row of its own above the actions.
   */
  status?: ReactNode;
  /** The accessible name of the overflow menu's button. Defaults to "More actions". */
  moreLabel?: string;
  /**
   * Finds what takes focus after an act from the bar: a press on a button, or a choice from a menu. Pass it where the
   * arrow keys do something else on the stage, such as move the party. An act that opens a dialog, a key or a click
   * elsewhere, and Escape in a menu leave focus alone, and Escape on a button takes focus there.
   */
  afterAct?: () => HTMLElement | null;
  children: ReactNode;
}

/** A menu's entries, with a step before each choice. */
function withStep(items: readonly MenuEntry[], step: () => void): MenuEntry[] {
  return items.map((entry): MenuEntry => {
    if (entry.type === 'submenu') return { ...entry, items: withStep(entry.items, step) };
    if (entry.type !== undefined && entry.type !== 'item') return entry;
    const { onSelect } = entry;
    return {
      ...entry,
      onSelect: () => {
        step();
        onSelect?.();
      },
    };
  });
}

/**
 * Contextual actions under the stage. Arrow keys move between actions. When the actions don't fit, the bar hides
 * their shortcut keys, then the labels of buttons that have an icon (each keeps its accessible name), and then moves
 * actions from the end into a "More actions" menu. An `ActionBarItem` with `keepLabel` keeps its label the longest, and
 * one with `shortLabel` shows the short label first. One with `briefLabel` shows that while every button still fits.
 */
export function ActionBar({
  status,
  moreLabel = 'More actions',
  afterAct,
  children,
  'aria-label': ariaLabel,
}: ActionBarProps) {
  const barRef = useRef<HTMLDivElement>(null);
  const itemsRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const menus = useRef(new Map<HTMLElement, MenuRecord>());
  const [overflowed, setOverflowed] = useState<HTMLElement[]>([]);
  const [moreItems, setMoreItems] = useState<MenuEntry[]>([]);

  const target = useRef(afterAct);
  useEffect(() => {
    target.current = afterAct;
  }, [afterAct]);
  const moveOn = useCallback(() => {
    // The menu gives focus back to its button first, and a dialog that the act opened takes it.
    setTimeout(() => {
      const active = document.activeElement;
      const left =
        active !== null && active !== document.body && !(itemsRef.current?.contains(active) ?? false);
      if (left || document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]') !== null)
        return;
      target.current?.()?.focus({ preventScroll: true });
    });
  }, []);
  const chose = useRef(false);

  const context = useMemo<ActionBarContextValue>(
    () => ({
      moveOn,
      register: (element, record) => {
        menus.current.set(element, record);
        return () => {
          if (menus.current.get(element) === record) menus.current.delete(element);
        };
      },
    }),
    [moveOn],
  );

  useLayoutEffect(() => {
    const bar = barRef.current;
    const items = itemsRef.current;
    if (!bar || !items) return;
    let frame = 0;
    const fit = () => {
      frame = 0;
      const moved = fitItems(items, moreRef.current);
      setOverflowed((previous) => (sameElements(previous, moved) ? previous : moved));
    };
    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(fit);
    };
    fit();
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
    resize?.observe(bar);
    // A longer or shorter status changes the actions' width while the bar's stays the same.
    resize?.observe(items);
    // Items come and go, and labels change, as the game moves on.
    const mutations = typeof MutationObserver === 'undefined' ? null : new MutationObserver(schedule);
    mutations?.observe(items, { childList: true, subtree: true, characterData: true });
    return () => {
      if (frame !== 0) cancelAnimationFrame(frame);
      resize?.disconnect();
      mutations?.disconnect();
    };
  }, []);

  const listOverflow = (): MenuEntry[] =>
    overflowed.map((element): MenuEntry => {
      const menu = menus.current.get(element);
      if (menu) {
        return {
          type: 'submenu',
          label: menu.label,
          icon: menu.icon,
          items: menu.items,
          disabled: menu.disabled,
          disabledReason: menu.disabledReason,
        };
      }
      return {
        label: nameOf(element),
        disabled: element.matches(':disabled, [aria-disabled="true"]'),
        disabledReason: reasonOf(element),
        // Let the overflow menu close first, so its focus return doesn't race what the action opens.
        onSelect: () => setTimeout(() => press(element), 0),
      };
    });

  return (
    <ActionBarContext.Provider value={context}>
      <div ref={barRef} className={styles.actionBar}>
        {status && <div className={styles.actionStatus}>{status}</div>}
        <Toolbar.Root
          ref={itemsRef}
          aria-label={ariaLabel}
          className={styles.actionItems}
          onKeyDown={(event) => {
            // An open menu's keys arrive here through React, from outside the bar.
            if (event.key !== 'Escape' || !(event.target instanceof Node)) return;
            if (event.currentTarget.contains(event.target))
              target.current?.()?.focus({ preventScroll: true });
          }}
        >
          {children}
          <DropdownMenu
            side="top"
            align="end"
            items={moreItems}
            onOpenChange={(open) => {
              if (open) setMoreItems(withStep(listOverflow(), () => (chose.current = true)));
            }}
            onClosed={() => {
              if (chose.current) moveOn();
              chose.current = false;
            }}
            trigger={
              <Toolbar.Button asChild>
                <IconButton
                  ref={moreRef}
                  icon="more"
                  label={moreLabel}
                  variant="secondary"
                  size="sm"
                  className={styles.actionMore}
                  data-action-bar-more=""
                />
              </Toolbar.Button>
            }
          />
        </Toolbar.Root>
      </div>
    </ActionBarContext.Provider>
  );
}

export interface ActionBarItemProps {
  /**
   * Whether the button keeps its label when the bar runs out of room, for an action whose icon alone doesn't say what
   * it does. The bar hides the other labels and moves the other actions into the overflow menu first.
   */
  keepLabel?: boolean;
  /**
   * What the button shows in place of its label when the bar runs out of room, such as "Actions" for "Actions for
   * Flarg". The label stays the button's accessible name, and its name in the overflow menu. The button then goes as
   * late as one with `keepLabel`.
   */
  shortLabel?: string;
  /**
   * What the button shows in place of its label when the bar runs out of room, for as long as that takes no room from
   * another button, such as "Hold" for "Declare for Wren: Hold". After that only the icon shows. The label stays the
   * button's accessible name.
   */
  briefLabel?: string;
  /** The Button. */
  children: ReactNode;
}

/** Wraps a Button so it joins the ActionBar's arrow-key navigation. */
export function ActionBarItem({ keepLabel = false, shortLabel, briefLabel, children }: ActionBarItemProps) {
  const bar = useContext(ActionBarContext);
  const less = shortLabel ?? briefLabel;
  const button =
    less !== undefined && isValidElement<{ children?: ReactNode }>(children)
      ? cloneElement(
          children,
          undefined,
          <>
            <span data-long-label="">{children.props.children}</span>
            <span data-short-label="" aria-hidden="true">
              {less}
            </span>
          </>,
        )
      : children;
  return (
    <Toolbar.Button
      asChild
      onClick={(event) => {
        if (event.currentTarget.getAttribute('aria-disabled') !== 'true') bar?.moveOn();
      }}
      {...((keepLabel || shortLabel !== undefined) && { [KEEP_LABEL]: '' })}
      {...(shortLabel === undefined && briefLabel !== undefined && { [BRIEF_LABEL]: '' })}
    >
      {button}
    </Toolbar.Button>
  );
}

export function ActionBarDivider() {
  return <Toolbar.Separator className={styles.actionDivider} />;
}

export interface ActionBarMenuProps {
  /** The button's text, and the menu's name in the overflow menu. */
  label: string;
  icon?: IconName;
  items: MenuEntry[];
  /** A tooltip for the button. Defaults to `label`, which carries the shortcut. Pass `null` for none. */
  tooltip?: ReactNode;
  /**
   * Keys shown in the tooltip, such as `['S']`, and named on the button with `aria-keyshortcuts`. Register the
   * shortcut itself with `useShortcut`.
   */
  shortcut?: string | string[];
  disabled?: boolean;
  /**
   * Why the menu is unavailable, while `disabled` is true, such as "Only the caller can rest the party." The
   * button stays focusable and shows the reason in its tooltip, and the overflow menu shows it under the label.
   */
  disabledReason?: string | null;
  loading?: boolean;
  variant?: ButtonVariant;
  /** Controls the menu, for a shortcut that opens it. Leave both out to let the menu manage itself. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  side?: 'top' | 'right' | 'bottom' | 'left';
  align?: 'start' | 'center' | 'end';
}

/**
 * An action bar button that opens a menu. It joins the bar's arrow-key navigation, and when the bar runs out of
 * room it appears in the "More actions" menu as a submenu.
 */
export function ActionBarMenu({
  label,
  icon,
  items,
  tooltip,
  shortcut,
  disabled = false,
  disabledReason,
  loading = false,
  variant = 'secondary',
  open,
  onOpenChange,
  side = 'top',
  align = 'start',
}: ActionBarMenuProps) {
  const bar = useContext(ActionBarContext);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    const element = buttonRef.current;
    if (!bar || !element) return;
    return bar.register(element, { label, icon, items, disabled, disabledReason });
  }, [bar, label, icon, items, disabled, disabledReason]);

  const dismissed = useRef(false);
  const [isOpen, setOpen] = useControllableState(open, false, onOpenChange);
  const shown = isOpen && !disabled;
  useCloseWithScope(shown, () => {
    dismissed.current = true;
    setOpen(false);
  });
  const press = useMenuPress();
  const unavailable = disabled && typeof disabledReason === 'string' && disabledReason !== '';

  const button = (
    <Toolbar.Button asChild>
      <DropdownPrimitive.Trigger asChild disabled={disabled}>
        <Button
          ref={buttonRef}
          size="sm"
          variant={variant}
          icon={icon}
          iconEnd={side === 'top' ? 'chevron-up' : 'chevron-down'}
          loading={loading}
          disabled={disabled}
          disabledReason={disabledReason}
          aria-keyshortcuts={shortcut ? ariaKeyShortcuts(shortcut) : undefined}
        >
          {label}
        </Button>
      </DropdownPrimitive.Trigger>
    </Toolbar.Button>
  );

  return (
    <DropdownPrimitive.Root open={shown} onOpenChange={setOpen}>
      {tooltip === null && !unavailable ? (
        button
      ) : (
        // The button describes its own reason to screen readers, and the default tooltip repeats its name.
        <Tooltip
          content={unavailable ? disabledReason : (tooltip ?? label)}
          shortcut={unavailable ? undefined : shortcut}
          describe={!unavailable && tooltip !== undefined && tooltip !== label}
        >
          {button}
        </Tooltip>
      )}
      <DropdownPrimitive.Portal>
        <DropdownPrimitive.Content
          className={menuContentClass}
          side={side}
          align={align}
          sideOffset={4}
          collisionPadding={MENU_GUTTER}
          {...press}
          // The menu's own Escape, a press outside it, and a change of the game aren't acts. Everything else that closes it is a choice.
          onKeyDownCapture={(event) => {
            dismissed.current = event.key === 'Escape';
          }}
          onInteractOutside={() => {
            dismissed.current = true;
          }}
          onCloseAutoFocus={() => {
            if (!dismissed.current) bar?.moveOn();
            dismissed.current = false;
          }}
        >
          {renderDropdownEntries(items)}
        </DropdownPrimitive.Content>
      </DropdownPrimitive.Portal>
    </DropdownPrimitive.Root>
  );
}
