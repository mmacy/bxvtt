import type { GazeGuard } from '@bxvtt/shared/protocol';
import { Select, type SelectOption } from '@/ui';

const NONE = 'none';

export interface GuardSelectProps {
  /** The member's name, for the control's accessible name. */
  name: string;
  /** The guards the member can use. */
  guards: readonly GazeGuard[];
  value: GazeGuard | null;
  onChange: (guard: GazeGuard | null) => void;
  disabled?: boolean;
}

/** The choice of a guard against a gaze: none, a mirror, or averted eyes. */
export function GuardSelect({ name, guards, value, onChange, disabled }: GuardSelectProps) {
  const options: SelectOption[] = [
    { value: NONE, label: 'No guard' },
    ...guards.map((guard) => ({
      value: guard,
      label: guard === 'mirror' ? 'Use a mirror' : 'Avert eyes',
    })),
  ];
  return (
    <Select
      size="sm"
      options={options}
      value={value ?? NONE}
      onValueChange={(next) => onChange(guards.find((guard) => guard === next) ?? null)}
      disabled={disabled}
      aria-label={`Guard against a gaze, ${name}`}
    />
  );
}
