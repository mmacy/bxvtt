import type { Adventure } from '@bxvtt/shared/bxapi';
import { useEffect, useState } from 'react';
import { useMapBus, useShownMode } from '@/app';
import { ChartDialog } from '@/features/travel/ChartDialog';
import { breakpoints, Button, Field, Select, TextInput, useMediaQuery } from '@/ui';
import styles from '../sections/sections.module.css';

export function TownField({
  adventure,
  value,
  onChange,
}: {
  adventure: Adventure | null;
  value: string;
  onChange: (id: string) => void;
}) {
  const towns = adventure?.setting?.towns;
  if (!towns || towns.length < 2) return null;
  return (
    <Field label="Town">
      <Select
        value={value || adventure?.placement?.town}
        onValueChange={onChange}
        options={towns.map(({ id, town }) => ({ value: id, label: town.name }))}
      />
    </Field>
  );
}

export function hexError(value: unknown) {
  if (!value) return 'No hex chosen.';
  return typeof value === 'string' && /^(0[1-9]|[1-9][0-9]){2}$/.test(value)
    ? undefined
    : 'A hex number needs four digits.';
}

export function HexField({
  value,
  onChange,
  error,
}: {
  value: string;
  onChange: (at: string) => void;
  error?: string;
}) {
  const mode = useShownMode();
  const narrow = useMediaQuery(`(max-width: ${breakpoints.tablet - 1}px)`);
  const [picking, setPicking] = useState(false);
  const dialog = narrow || mode !== 'traveling';
  const cancel = useMapBus((s) => s.cancelPick);
  useEffect(() => {
    if (!picking) return;
    if (!dialog) document.querySelector<HTMLElement>('[data-hex-map]')?.focus();
    return cancel;
  }, [picking, dialog, cancel]);
  const pick = async () => {
    setPicking(true);
    const target = await useMapBus.getState().requestPick({ kind: 'hex', prompt: 'Choose a hex.' });
    setPicking(false);
    if (target?.kind === 'hex') onChange(target.at);
  };
  return (
    <>
      <Field label="Hex" hint="Choose a hex on dry land." error={error}>
        <TextInput inputMode="numeric" value={value} onChange={(e) => onChange(e.target.value)} />
      </Field>
      <div className={styles.rowActions}>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          icon="target"
          aria-pressed={picking}
          onClick={() => void pick()}
        >
          Pick on map
        </Button>
      </div>
      {dialog && (
        <ChartDialog
          open={picking}
          onOpenChange={(open) => {
            if (!open) cancel();
          }}
        />
      )}
    </>
  );
}
