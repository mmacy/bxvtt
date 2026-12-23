import { returnLink } from '@bxvtt/shared/client';
import { useEffect, useRef, useState } from 'react';
import { describeProblem, getApi, reportError, useIdentity, type ProblemMessage } from '@/app';
import { Banner, Button, ConfirmDialog, CopyField, Dialog, toast } from '@/ui';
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
 * A button that makes a return link and copies it. When the browser refuses to copy, the link shows in a field instead. A
 * second press copies the same link, so it uses up none of the links that a person can have.
 */
export function CopyReturnLink() {
  const [link, setLink] = useState<string | null>(null);
  const [refused, setRefused] = useState(false);
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (refused) selectField(field.current);
  }, [refused]);
  const press = async () => {
    setBusy(true);
    try {
      const made = link ?? (await makeLink());
      setLink(made);
      if (await copy(made)) return;
      setRefused(true);
      selectField(field.current);
    } catch (error) {
      reportError(error);
    } finally {
      setBusy(false);
    }
  };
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

/** What the dialog has to show: a link on its way, a link, or why there is none. */
type Made = { link: string } | { problem: ProblemMessage } | null;

/**
 * The person's return link, which signs them in from another browser. The server keeps no link that it could show again, so
 * each opening makes a new one. The footer ends the links that the person copied before.
 */
export function ReturnLinkDialog({ open, onOpenChange }: ProfileDialogProps) {
  const name = useIdentity((s) => s.user?.name);
  const [made, setMade] = useState<Made>(null);
  /** Whether the links from before this opening still work. */
  const [earlier, setEarlier] = useState(true);
  const [confirming, setConfirming] = useState<'replace' | 'others' | null>(null);
  const body = useRef<HTMLDivElement>(null);
  /** Counts the links that the dialog asked for, so that asking again runs the request again. */
  const [attempt, setAttempt] = useState(0);

  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    setMade(null);
    setEarlier(true);
  }
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    makeLink().then(
      (link) => !cancelled && setMade({ link }),
      (error: unknown) => !cancelled && setMade({ problem: describeProblem(error, { retryControl: true }) }),
    );
    return () => {
      cancelled = true;
    };
  }, [open, attempt]);
  const makeAnother = () => {
    setMade(null);
    setAttempt((n) => n + 1);
  };

  const replace = async () => {
    try {
      await getApi().turnOffReturnLinks();
    } catch (error) {
      reportError(error);
      return;
    }
    setEarlier(false);
    makeAnother();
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
    setEarlier(false);
    makeAnother();
  };

  const link = made !== null && 'link' in made ? made.link : null;
  return (
    <>
      <Dialog
        open={open}
        onOpenChange={onOpenChange}
        title="Your return link"
        description={
          name
            ? `Open this link in another browser to play as ${name} there. Anyone who has it can play as you, so keep it to yourself.`
            : 'Open this link in another browser to play your games there. Anyone who has it can play them, so keep it to yourself.'
        }
        footer={
          <div className={styles.linkFooter}>
            <p className={styles.muted}>
              If someone else might have your link, sign out other browsers, because replacing the link signs
              nobody out.
            </p>
            <Button variant="ghost" icon="refresh" onClick={() => setConfirming('replace')}>
              Replace link
            </Button>
            <Button variant="ghost" icon="log-out" onClick={() => setConfirming('others')}>
              Sign out other browsers
            </Button>
          </div>
        }
      >
        <div ref={body} className={styles.group}>
          {made !== null && 'problem' in made ? (
            <Banner
              tone="warning"
              title={made.problem.title}
              actions={
                <Button size="sm" variant="secondary" onClick={makeAnother}>
                  Try again
                </Button>
              }
            >
              {made.problem.detail}
            </Banner>
          ) : (
            <CopyField
              value={link ?? ''}
              label="Return link"
              copyLabel="Copy link"
              variant="primary"
              loading={link === null}
              onCopy={() => {
                if (link !== null)
                  void copy(link).then((copied) => {
                    if (!copied) selectField(body.current);
                  });
              }}
            />
          )}
          {earlier && <p className={styles.muted}>Links you copied before still work.</p>}
        </div>
      </Dialog>
      <ConfirmDialog
        open={confirming === 'replace'}
        onOpenChange={(next) => !next && setConfirming(null)}
        title="Replace your return link?"
        description="Every return link you copied before stops working. Every browser that is already signed in stays signed in."
        confirmLabel="Replace link"
        onConfirm={replace}
      />
      <ConfirmDialog
        open={confirming === 'others'}
        onOpenChange={(next) => !next && setConfirming(null)}
        title="Sign out other browsers?"
        description="This signs out every browser but this one. Every return link you copied before stops working."
        confirmLabel="Sign out other browsers"
        onConfirm={signOutOthers}
      />
    </>
  );
}
