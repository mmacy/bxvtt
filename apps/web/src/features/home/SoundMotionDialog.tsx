import { useId } from 'react';
import { usePreferences, type MotionPreference } from '@/app';
import { Dialog, SegmentedControl, Switch } from '@/ui';
import styles from './soundMotion.module.css';

const MOTION_OPTIONS: { value: MotionPreference; label: string }[] = [
  { value: 'system', label: 'Match system' },
  { value: 'reduce', label: 'Reduce' },
  { value: 'full', label: 'Full' },
];

function isMotion(value: string): value is MotionPreference {
  return MOTION_OPTIONS.some((option) => option.value === value);
}

export interface SoundMotionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * The "Sound and motion" dialog: this browser's sound and motion preferences. Each change saves at once, so the
 * dialog has no footer. The table menu and the profile popover open it.
 */
export function SoundMotionDialog({ open, onOpenChange }: SoundMotionDialogProps) {
  const sound = usePreferences((s) => s.sound);
  const motion = usePreferences((s) => s.motion);
  const setPreference = usePreferences((s) => s.set);
  const hintId = useId();
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Sound and motion"
      description="These settings apply in this browser."
      size="sm"
    >
      <div className={styles.body}>
        <Switch
          label="Play sounds"
          description="Dice rolls, whispers to you, and level gains play a short sound."
          checked={sound}
          labelPosition="start"
          onCheckedChange={(checked) => setPreference('sound', checked)}
        />
        <div className={styles.motion}>
          {/* The control's accessible name is the same word, so screen readers skip this visible label. */}
          <span aria-hidden="true" className={styles.label}>
            Motion
          </span>
          <SegmentedControl
            aria-label="Motion"
            aria-describedby={hintId}
            size="sm"
            options={MOTION_OPTIONS}
            value={motion}
            onValueChange={(value) => {
              if (isMotion(value)) setPreference('motion', value);
            }}
          />
          <p id={hintId} className={styles.hint}>
            Reduce shows changes on the map and the battle board without animation.
          </p>
        </div>
      </div>
    </Dialog>
  );
}
