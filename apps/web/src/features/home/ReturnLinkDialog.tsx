import { returnLink } from '@bxvtt/shared/client';
import { useEffect, useRef, useState } from 'react';
import { getApi, reportError, useIdentity } from '@/app';
import { Button, ConfirmDialog, CopyField, Dialog, toast } from '@/ui';
import type { ProfileDialogProps } from './ProfileDialogs';
import { useReturnHint } from './returnHint';
import styles from './profile.module.css';

/** Makes a return link on this page's origin. The server shows its secret only in this answer. */
async function makeLink(): Promise<string> {
  const { secret } = await getApi().createReturnLink();
  return returnLink(window.location.origin, secret);
}

/**
 * Copies a return link and says so.
 *
 * @returns Whether the browser copied it. A page on plain HTTP can't copy, and the person copies from the field.
 */
async function copy(link: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(link);
  } catch {
    return false;
  }
  toast.success('Return link copied');
  const { user } = useIdentity.getState();
  if (user !== null) useReturnHint.getState().finish(user.id);
  return true;
}

/** Focuses the link's field, which selects the whole link, so the person can copy it with the keyboard. */
function selectField(within: HTMLElement | null): void {
  within?.querySelector('input')?.focus();
}

/**
 * Makes a person's return link when they first ask to copy it, and copies it. Another press copies the same link, so it
 * uses up none of the links that a person can have.
 */
function useCopiedLink() {
  const [link, setLink] = useState<string | null>(null);
  const [refused, setRefused] = useState(false);
  const [busy, setBusy] = useState(false);
  /** Around the link's field. */
  const field = useRef<HTMLDivElement>(null);
  const work = async (task: () => Promise<void>) => {
    setBusy(true);
    try {
      await task();
    } catch (error) {
      reportError(error);
    } finally {
      setBusy(false);
    }
  };
  const press = () =>
    work(async () => {
      const made = link ?? (await makeLink());
      setLink(made);
      if (await copy(made)) return;
      setRefused(true);
      selectField(field.current);
    });
  /** Shows a new link, once the ones from before have ended. */
  const renew = () => {
    setLink(null);
    return work(async () => setLink(await makeLink()));
  };
  const reset = () => {
    setLink(null);
    setRefused(false);
  };
  return { link, refused, busy, field, press, renew, reset };
}

/** A button that makes a return link and copies it. When the browser refuses to copy, the link shows in a field instead. */
export function CopyReturnLink() {
  const { link, refused, busy, field, press } = useCopiedLink();
  useEffect(() => {
    if (refused) selectField(field.current);
  }, [refused, field]);
  if (refused && link !== null)
    return (
      <div ref={field} className={styles.link}>
        <CopyField value={link} label="Return link" copyLabel="Copy link" onCopy={() => void press()} />
      </div>
    );
  return (
    <Button size="sm" icon="copy" loading={busy} onClick={() => void press()}>
      Copy link
    </Button>
  );
}

/**
 * The person's return link, which signs them in from another browser. The server keeps no link that it could show again, and
 * ends the oldest when a person has too many, so opening the dialog makes none: **Copy link** does. The footer ends the links
 * that the person copied before.
 */
export function ReturnLinkDialog({ open, onOpenChange }: ProfileDialogProps) {
  const name = useIdentity((s) => s.user?.name);
  const { link, busy, field, press, renew, reset } = useCopiedLink();
  const [confirming, setConfirming] = useState<'replace' | 'others' | null>(null);

  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    reset();
  }
  // The field takes the place of the button that the person pressed, and the focus with it.
  const pressed = useRef(false);
  useEffect(() => {
    if (!pressed.current || link === null) return;
    pressed.current = false;
    selectField(field.current);
  }, [link, field]);

  const replace = async () => {
    try {
      await getApi().turnOffReturnLinks();
    } catch (error) {
      reportError(error);
      return;
    }
    void renew();
  };
  const signOutOthers = async () => {
    let count: number;
    try {
      count = (await getApi().revokeReturnLinks()).signed_out;
    } catch (error) {
      reportError(error);
      return;
    }
    toast.success(
      count === 0
        ? 'No other browser was signed in'
        : count === 1
          ? '1 other browser signed out'
          : `${count} other browsers signed out`,
    );
    void renew();
  };

  return (
    <>
      <Dialog
        stays
        open={open}
        onOpenChange={onOpenChange}
        title="Return link"
        description={
          name
            ? `Open this link in another browser to play as ${name} there. Anyone who has it can play as you.`
            : 'Open this link in another browser to play your games there. Anyone who has it can play them.'
        }
        footer={
          <div className={styles.linkFooter}>
            <Button variant="ghost" icon="refresh" onClick={() => setConfirming('replace')}>
              Replace link
            </Button>
            <Button variant="ghost" icon="log-out" onClick={() => setConfirming('others')}>
              Sign out other browsers
            </Button>
          </div>
        }
      >
        <div ref={field} className={styles.group}>
          {link === null ? (
            <div>
              <Button
                variant="primary"
                icon="copy"
                loading={busy}
                onClick={() => {
                  pressed.current = true;
                  void press();
                }}
              >
                Copy link
              </Button>
            </div>
          ) : (
            <CopyField
              value={link}
              label="Return link"
              copyLabel="Copy link"
              variant="primary"
              onCopy={() => void press()}
            />
          )}
        </div>
      </Dialog>
      <ConfirmDialog
        open={confirming === 'replace'}
        onOpenChange={(next) => !next && setConfirming(null)}
        title="Replace your return link?"
        description="Every link you copied before stops working. Browsers that are signed in stay signed in."
        confirmLabel="Replace link"
        onConfirm={replace}
      />
      <ConfirmDialog
        open={confirming === 'others'}
        onOpenChange={(next) => !next && setConfirming(null)}
        title="Sign out other browsers?"
        description="Every return link you copied before stops working."
        confirmLabel="Sign out other browsers"
        onConfirm={signOutOthers}
      />
    </>
  );
}
