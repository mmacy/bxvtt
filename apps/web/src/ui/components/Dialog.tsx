import { AlertDialog, Dialog as DialogPrimitive } from 'radix-ui';
import { useState, type ReactElement, type ReactNode, type RefObject } from 'react';
import { Icon } from '../icons/Icon';
import { cx } from '../lib/cx';
import { useControllableState, useReturnFocus } from '../lib/hooks';
import { Button } from './Button';
import { useCloseWithScope } from './choiceScope';
import { useCountAsOpenDialog, useCountAsOpenDrawer } from './dialogPresence';
import { Tooltip } from './Popover';
import styles from './Dialog.module.css';

/**
 * Which element takes focus when a dialog or drawer opens: a ref to an element inside it, `'content'` for the
 * window itself, so a screen reader starts at the title and no control looks selected, or `{ selector }` for the
 * first element inside the window that matches a CSS selector, for a kit control that takes no ref. When the
 * selector matches nothing, Radix focuses the first focusable element, as it does by default. When the element can't take
 * focus, such as a disabled button, the window itself takes it, so focus never stays behind the dialog.
 */
export type InitialFocus = RefObject<HTMLElement | null> | 'content' | { selector: string };

/** Tells the toast stack that a dialog is open, for as long as the dialog's content is mounted. */
function OpenMark() {
  useCountAsOpenDialog();
  return null;
}

/** Says that a drawer is over the page, for as long as the drawer's content is mounted. */
function DrawerMark() {
  useCountAsOpenDrawer();
  return null;
}

/** Focus handlers that record the opener and then move focus as `initialFocus` asks. */
function useOpenFocus(
  enabled: boolean,
  initialFocus: InitialFocus | undefined,
  returnFocus?: RefObject<HTMLElement | null>,
) {
  const focus = useReturnFocus(enabled, returnFocus);
  return {
    onOpenAutoFocus: (event: Event) => {
      focus.onOpenAutoFocus();
      if (initialFocus === undefined) return;
      const content = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
      const target =
        initialFocus === 'content'
          ? content
          : 'selector' in initialFocus
            ? (content?.querySelector<HTMLElement>(initialFocus.selector) ?? null)
            : initialFocus.current;
      if (target === null) return;
      event.preventDefault();
      target.focus({ preventScroll: true });
      if (document.activeElement !== target) content?.focus({ preventScroll: true });
    },
    onCloseAutoFocus: focus.onCloseAutoFocus,
  };
}

export interface DialogProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** An element that opens the dialog, usually a Button. */
  trigger?: ReactElement;
  title: ReactNode;
  /** One sentence under the title. Also the dialog's accessible description. */
  description?: ReactNode;
  children?: ReactNode;
  /** Buttons at the bottom, primary action last. */
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  /** Hides the close button. Escape still closes the dialog. */
  hideClose?: boolean;
  /** Puts the body on paper, for handouts and sheets. */
  paper?: boolean;
  /** Which element takes focus on open. Defaults to the first focusable element. */
  initialFocus?: InitialFocus;
  /**
   * Which element takes focus on close when the element that opened the dialog has left the page, such as a
   * button that the dialog's own action removed. Give a heading `tabIndex={-1}` to make it focusable.
   */
  returnFocus?: RefObject<HTMLElement | null>;
  /**
   * Whether a click or focus outside the window closes it. Defaults to true. Pass false for a long form, such as
   * the character wizard, so a stray click doesn't end it. Escape and the close button still close the dialog.
   */
  dismissOnOutsideClick?: boolean;
  /**
   * Whether the dialog stays open when the table's game changes, such as after a restored save. By default it closes, so a
   * choice about one game never acts on another. Pass true for one that holds no such choice, such as a reference or a
   * message.
   */
  stays?: boolean;
  className?: string;
}

/**
 * A modal window. Focus moves into it, Tab stays inside, and Escape or the close button closes it.
 */
export function Dialog({
  open,
  defaultOpen,
  onOpenChange,
  trigger,
  title,
  description,
  children,
  footer,
  size = 'md',
  hideClose = false,
  paper = false,
  initialFocus,
  returnFocus,
  dismissOnOutsideClick = true,
  stays = false,
  className,
}: DialogProps) {
  const [isOpen, setOpen] = useControllableState(open, defaultOpen ?? false, onOpenChange);
  useCloseWithScope(isOpen, () => setOpen(false), stays);
  const focus = useOpenFocus(!trigger, initialFocus, returnFocus);
  const keepOpen = dismissOnOutsideClick ? undefined : (event: Event) => event.preventDefault();
  return (
    <DialogPrimitive.Root open={isOpen} onOpenChange={setOpen}>
      {trigger && <DialogPrimitive.Trigger asChild>{trigger}</DialogPrimitive.Trigger>}
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className={styles.overlay} />
        <DialogPrimitive.Content
          className={cx(styles.dialog, styles[size], className)}
          data-surface={paper ? 'paper' : undefined}
          data-centred-dialog=""
          onOpenAutoFocus={focus.onOpenAutoFocus}
          onCloseAutoFocus={focus.onCloseAutoFocus}
          onPointerDownOutside={keepOpen}
          onInteractOutside={keepOpen}
          {...(description ? {} : { 'aria-describedby': undefined })}
        >
          <OpenMark />
          <header className={styles.header}>
            <div className={styles.headings}>
              <DialogPrimitive.Title className={styles.title}>{title}</DialogPrimitive.Title>
              {description && (
                <DialogPrimitive.Description className={styles.description}>
                  {description}
                </DialogPrimitive.Description>
              )}
            </div>
            {!hideClose && (
              <Tooltip content="Close" describe={false}>
                <DialogPrimitive.Close className={styles.close} aria-label="Close">
                  <Icon name="close" size={18} />
                </DialogPrimitive.Close>
              </Tooltip>
            )}
          </header>
          {children !== undefined && <div className={styles.body}>{children}</div>}
          {footer && <footer className={styles.footer}>{footer}</footer>}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** Wraps an element so that activating it closes the surrounding Dialog or Drawer. */
export function DialogClose({ children }: { children: ReactElement }) {
  return <DialogPrimitive.Close asChild>{children}</DialogPrimitive.Close>;
}

export interface ConfirmDialogProps {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  trigger?: ReactElement;
  title: ReactNode;
  /**
   * What happens if the user confirms, in one or two sentences. It renders inside a paragraph. Leave it out when the title
   * says everything.
   */
  description?: ReactNode;
  /**
   * Content below the description, such as a checkbox that changes what the action does. It can hold block
   * elements, unlike `description`.
   */
  children?: ReactNode;
  /** Names the action, such as "Restore save". Never "OK" or "Yes". */
  confirmLabel: string;
  cancelLabel?: string;
  /** "danger" for actions that destroy or cannot be undone. */
  tone?: 'primary' | 'danger';
  /** Runs on confirm. If it returns a promise, the button shows a spinner until it settles. */
  onConfirm: () => void | Promise<void | boolean>;
  /** A refusal below the buttons. Return false from the promise to leave the choice open. */
  refusal?: string;
  /**
   * Which element takes focus on close when the element that opened the dialog has left the page, such as a
   * button that the confirmed action removed.
   */
  returnFocus?: RefObject<HTMLElement | null>;
}

/**
 * Asks the user to confirm an action before it happens. Focus starts on the cancel button. The question closes when the
 * table's game changes.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  trigger,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Cancel',
  tone = 'primary',
  onConfirm,
  refusal,
  children,
  returnFocus,
}: ConfirmDialogProps) {
  const [isOpen, setOpen] = useControllableState(open, false, onOpenChange);
  const [busy, setBusy] = useState(false);
  const focus = useReturnFocus(!trigger, returnFocus);
  useCloseWithScope(isOpen, () => setOpen(false));
  const confirm = async () => {
    const result = onConfirm();
    if (result instanceof Promise) {
      setBusy(true);
      try {
        if ((await result) !== false) setOpen(false);
      } finally {
        setBusy(false);
      }
    } else {
      setOpen(false);
    }
  };
  return (
    <AlertDialog.Root open={isOpen} onOpenChange={setOpen}>
      {trigger && <AlertDialog.Trigger asChild>{trigger}</AlertDialog.Trigger>}
      <AlertDialog.Portal>
        <AlertDialog.Overlay className={styles.overlay} />
        <AlertDialog.Content
          className={cx(styles.dialog, styles.sm)}
          data-centred-dialog=""
          onOpenAutoFocus={focus.onOpenAutoFocus}
          onCloseAutoFocus={focus.onCloseAutoFocus}
          {...(description ? {} : { 'aria-describedby': undefined })}
        >
          <OpenMark />
          <header className={styles.header}>
            <div className={styles.headings}>
              <AlertDialog.Title className={styles.title}>{title}</AlertDialog.Title>
              {description && (
                <AlertDialog.Description className={styles.description}>
                  {description}
                </AlertDialog.Description>
              )}
            </div>
          </header>
          {children !== undefined && <div className={cx(styles.body, styles.confirmBody)}>{children}</div>}
          <footer className={styles.footer}>
            <AlertDialog.Cancel asChild>
              <Button variant="ghost">{cancelLabel}</Button>
            </AlertDialog.Cancel>
            <Button
              variant={tone === 'danger' ? 'danger' : 'primary'}
              loading={busy}
              onClick={() => {
                void confirm();
              }}
            >
              {confirmLabel}
            </Button>
          </footer>
          {refusal && (
            <div className={styles.body} role="alert">
              {refusal}
            </div>
          )}
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

export interface DrawerProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  trigger?: ReactElement;
  title: ReactNode;
  description?: ReactNode;
  /** Hides the title visually, for drawers whose content has its own heading. */
  hideTitle?: boolean;
  side?: 'right' | 'left' | 'bottom';
  /** Width for side drawers, as a CSS length. Defaults to min(420px, 92vw). */
  width?: string;
  children?: ReactNode;
  footer?: ReactNode;
  /** Removes padding from the body, for content that manages its own layout. */
  flush?: boolean;
  /**
   * Dims the page behind the drawer. Defaults to true. Pass false for a drawer that keeps the table in view, such
   * as the rules reference. The overlay still catches clicks, so a click outside closes the drawer.
   */
  dimmed?: boolean;
  /** Which element takes focus on open. Defaults to the first focusable element. */
  initialFocus?: InitialFocus;
  /**
   * Where focus goes when the drawer closes and the element that had focus as it opened has left the page, such as
   * a button that stopped showing because the drawer's own work made it unnecessary. Read when the drawer closes.
   */
  returnFocus?: RefObject<HTMLElement | null>;
  /**
   * The close button's accessible name and tooltip, such as "Close the adventure module" when "Close" alone would
   * be unclear beside other controls. Defaults to "Close".
   */
  closeLabel?: string;
  /**
   * Runs as the drawer closes, before focus returns to the element that opened it. Call `event.preventDefault()`
   * when the action that closed the drawer moves focus somewhere else itself.
   */
  onCloseAutoFocus?: (event: Event) => void;
  /**
   * Whether the drawer stays open when the table's game changes, such as after a restored save. By default it closes, so a
   * choice about one game never acts on another. Pass true for one that holds no such choice, such as a reference or a
   * message.
   */
  stays?: boolean;
  className?: string;
}

/** A side sheet over the page, such as the dock on a tablet or a monster's stat block. */
export function Drawer({
  open,
  defaultOpen,
  onOpenChange,
  trigger,
  title,
  description,
  hideTitle = false,
  side = 'right',
  width,
  children,
  footer,
  flush = false,
  dimmed = true,
  initialFocus,
  returnFocus,
  closeLabel = 'Close',
  onCloseAutoFocus,
  stays = false,
  className,
}: DrawerProps) {
  const [isOpen, setOpen] = useControllableState(open, defaultOpen ?? false, onOpenChange);
  useCloseWithScope(isOpen, () => setOpen(false), stays);
  const focus = useOpenFocus(!trigger, initialFocus, returnFocus);
  return (
    <DialogPrimitive.Root open={isOpen} onOpenChange={setOpen}>
      {trigger && <DialogPrimitive.Trigger asChild>{trigger}</DialogPrimitive.Trigger>}
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className={cx(styles.overlay, !dimmed && styles.overlayClear)} />
        <DialogPrimitive.Content
          className={cx(styles.drawer, styles[`drawer-${side}`], className)}
          style={width ? { width } : undefined}
          onOpenAutoFocus={focus.onOpenAutoFocus}
          onCloseAutoFocus={(event) => {
            onCloseAutoFocus?.(event);
            if (!event.defaultPrevented) focus.onCloseAutoFocus(event);
          }}
          {...(description ? {} : { 'aria-describedby': undefined })}
        >
          <DrawerMark />
          <header className={cx(styles.header, styles.drawerHeader, hideTitle && styles.headerHidden)}>
            <div className={cx(styles.headings, hideTitle && 'visually-hidden')}>
              <DialogPrimitive.Title className={styles.title}>{title}</DialogPrimitive.Title>
              {description && (
                <DialogPrimitive.Description className={styles.description}>
                  {description}
                </DialogPrimitive.Description>
              )}
            </div>
            <Tooltip content={closeLabel} describe={false}>
              <DialogPrimitive.Close className={styles.close} aria-label={closeLabel}>
                <Icon name="close" size={18} />
              </DialogPrimitive.Close>
            </Tooltip>
          </header>
          <div className={cx(styles.drawerBody, flush && styles.flush)}>{children}</div>
          {footer && <footer className={styles.footer}>{footer}</footer>}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
