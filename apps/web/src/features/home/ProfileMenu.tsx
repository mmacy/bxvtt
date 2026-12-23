import { LIMITS, USER_COLORS, type UserColor } from '@bxvtt/shared/protocol';
import { useState, type FormEvent } from 'react';
import { describeProblem, displayStringProblem, useIdentity } from '@/app';
import { Avatar, Button, Field, Popover, TextInput, Tooltip, useMediaQuery } from '@/ui';
import { DeleteProfileDialog, SignOutDialog } from './ProfileDialogs';
import { ReturnLinkDialog } from './ReturnLinkDialog';
import { SoundMotionDialog } from './SoundMotionDialog';
import styles from './home.module.css';
import profileStyles from './profile.module.css';

/**
 * Plain names for the user colors, for the color picker's accessible labels, in the palette's order. Keyed by
 * `USER_COLORS`, so a palette change that leaves a color unnamed fails the typecheck.
 */
const COLOR_NAMES: Record<(typeof USER_COLORS)[number], string> = {
  '#e76742': 'Vermilion',
  '#f29e2e': 'Saffron',
  '#e3c444': 'Gold',
  '#a4c639': 'Lime',
  '#3fae6a': 'Green',
  '#2bb3a3': 'Teal',
  '#3fa7d6': 'Sky blue',
  '#5c8de5': 'Blue',
  '#8e7ff3': 'Violet',
  '#bc70dd': 'Purple',
  '#e261a0': 'Pink',
  '#8d9cab': 'Slate',
};

/** The profile form: display name and color. */
export function ProfileForm({ onDone }: { onDone?: () => void }) {
  const user = useIdentity((s) => s.user);
  const update = useIdentity((s) => s.update);
  const [name, setName] = useState(user?.name ?? '');
  const [color, setColor] = useState<UserColor | null>(user?.color ?? null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (user === null) return null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    // A person who has no name yet can still change their color.
    const invalid =
      trimmed === '' && user.name === '' ? null : displayStringProblem(trimmed, LIMITS.userName);
    if (invalid !== null) {
      setError(invalid);
      return;
    }
    const body = {
      ...(trimmed !== user.name ? { name: trimmed } : {}),
      ...(color !== null && color !== user.color ? { color } : {}),
    };
    if (Object.keys(body).length === 0) {
      onDone?.();
      return;
    }
    setBusy(true);
    try {
      await update(body);
      setError(null);
      onDone?.();
    } catch (problem) {
      const message = describeProblem(problem);
      setError(`${message.title}. ${message.detail}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className={styles.profileForm} onSubmit={(event) => void submit(event)}>
      <Field label="Name" error={error ?? undefined}>
        <TextInput
          value={name}
          maxLength={LIMITS.userName}
          onChange={(event) => setName(event.target.value)}
        />
      </Field>
      <fieldset className={styles.colors}>
        <legend className={styles.colorsLegend}>Color</legend>
        <div className={styles.swatches} role="radiogroup" aria-label="Color">
          {USER_COLORS.map((value) => (
            // The swatch shows only its color, so the tooltip shows its name, which is also its accessible name.
            <Tooltip key={value} content={COLOR_NAMES[value]} describe={false}>
              <button
                type="button"
                role="radio"
                aria-checked={color === value}
                aria-label={COLOR_NAMES[value]}
                className={styles.swatch}
                style={{ background: value }}
                onClick={() => setColor(value)}
              />
            </Tooltip>
          ))}
        </div>
      </fieldset>
      <div className={styles.formActions}>
        <Button type="submit" variant="primary" loading={busy}>
          Save
        </Button>
      </div>
    </form>
  );
}

/** A dialog that a button in the profile popover opens. */
type ProfileDialog = 'return' | 'sound' | 'sign-out' | 'delete';

/**
 * The user's avatar in the page header, which opens the profile form and the buttons that open the return link and
 * the sound and motion settings, sign out, and delete the profile. Each button closes the menu and opens its dialog.
 */
export function ProfileMenu() {
  const user = useIdentity((s) => s.user);
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState<ProfileDialog | null>(null);
  if (user === null) return null;
  const show = (next: ProfileDialog) => {
    setOpen(false);
    setDialog(next);
  };
  const dialogProps = (kind: ProfileDialog) => ({
    open: dialog === kind,
    onOpenChange: (next: boolean) => !next && setDialog(null),
  });
  return (
    <>
      <ProfilePopover open={open} onOpenChange={setOpen} onShow={show} />
      <ReturnLinkDialog {...dialogProps('return')} />
      <SoundMotionDialog {...dialogProps('sound')} />
      <SignOutDialog {...dialogProps('sign-out')} />
      <DeleteProfileDialog {...dialogProps('delete')} />
    </>
  );
}

function ProfilePopover({
  open,
  onOpenChange,
  onShow,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onShow: (dialog: ProfileDialog) => void;
}) {
  const user = useIdentity((s) => s.user);
  const narrow = useMediaQuery('(max-width: 480px)');
  const [tip, setTip] = useState(false);
  if (user === null) return null;
  // The button shows its name beside the avatar, except on a narrow screen and for a person with no name.
  const avatarOnly = narrow || user.name === '';
  return (
    <Popover
      open={open}
      onOpenChange={onOpenChange}
      align="end"
      width="300px"
      title="Profile"
      trigger={
        // The button takes its name from its text, "Ruth, your profile", which starts with the name a speech-input
        // user sees. The avatar's initial is hidden from assistive technology.
        <Tooltip content="Profile" describe={false} open={avatarOnly && tip} onOpenChange={setTip}>
          <button type="button" className={styles.profileTrigger}>
            <Avatar name={user.name} color={user.color} size="sm" decorative />
            {/* The comma shares the name's element, so the name reads "Ruth, your profile" with no space before it. */}
            {user.name === '' ? (
              <span className="visually-hidden-inline">Your profile</span>
            ) : (
              <span className={`${styles.profileName} ${styles.narrowHidden}`}>
                {user.name}
                <span className="visually-hidden-inline">, your profile</span>
              </span>
            )}
          </button>
        </Tooltip>
      }
    >
      <ProfileForm onDone={() => onOpenChange(false)} />
      <div className={profileStyles.actions}>
        <Button size="sm" variant="ghost" icon="link" onClick={() => onShow('return')}>
          Return link
        </Button>
        <Button size="sm" variant="ghost" icon="sound" onClick={() => onShow('sound')}>
          Sound and motion
        </Button>
        <Button size="sm" variant="ghost" icon="log-out" onClick={() => onShow('sign-out')}>
          Sign out
        </Button>
        <Button size="sm" variant="danger" icon="trash" onClick={() => onShow('delete')}>
          Delete profile
        </Button>
      </div>
    </Popover>
  );
}
