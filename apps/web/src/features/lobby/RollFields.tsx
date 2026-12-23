import type { DungeonDesignTables } from '@bxvtt/shared/bxapi';
import { ROLLED_NAME_MAX, type DungeonSize } from '@bxvtt/shared/protocol';
import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { useRulesEntry } from '@/app';
import { Field, LinkButton, NumberInput, SegmentedControl, Select, TextInput } from '@/ui';
import { ROLL_SETTING, settingLabel, type RollValues } from './rollValues';
import styles from './RollFields.module.css';

const SIZES: Array<{ value: DungeonSize; label: string }> = [
  { value: 'small', label: 'Small' },
  { value: 'medium', label: 'Medium' },
  { value: 'large', label: 'Large' },
];

export interface RollFieldsProps {
  values: RollValues;
  onChange: <K extends keyof RollValues>(key: K, value: RollValues[K]) => void;
  /** Called when the person presses Enter in a text field or in the level's field. */
  onEnter: (event: KeyboardEvent<HTMLElement>) => void;
  townRef: RefObject<HTMLInputElement | null>;
  /** What the chosen size holds, in a line under the size. Leave it out for a person who shouldn't know. */
  sizeLine?: ReactNode;
}

/** The fields that roll a dungeon: the town and the name, and under **Show more** the size, the level, and the setting. */
export function RollFields({ values, onChange, onEnter, townRef, sizeLine }: RollFieldsProps) {
  const design = useRulesEntry<DungeonDesignTables>('tables/dungeon-design');
  const settings = design.data?.settings ?? [];
  const sizeRef = useRef<HTMLFieldSetElement>(null);
  const sizeLineId = useId();
  const sized = sizeLine !== undefined && sizeLine !== null;

  // Show more unmounts its own link, so focus moves to the first field it shows.
  const { more } = values;
  useEffect(() => {
    if (more) sizeRef.current?.querySelector<HTMLElement>('[data-state="on"]')?.focus();
  }, [more]);

  return (
    <>
      <Field label="Town" required>
        <TextInput
          ref={townRef}
          value={values.town}
          maxLength={ROLLED_NAME_MAX}
          autoComplete="off"
          onChange={(event) => onChange('town', event.target.value)}
          onKeyDown={onEnter}
        />
      </Field>
      <Field label="Name" hint="Leave it empty to name the dungeon after its setting.">
        <TextInput
          value={values.name}
          maxLength={ROLLED_NAME_MAX}
          autoComplete="off"
          onChange={(event) => onChange('name', event.target.value)}
          onKeyDown={onEnter}
        />
      </Field>
      {more ? (
        <>
          <fieldset ref={sizeRef} className={styles.fieldset}>
            <legend className={styles.legend}>Size</legend>
            <SegmentedControl
              aria-label="Size"
              value={values.size}
              aria-describedby={sized ? sizeLineId : undefined}
              onValueChange={(value) => {
                const chosen = SIZES.find((candidate) => candidate.value === value);
                if (chosen) onChange('size', chosen.value);
              }}
              options={SIZES.map(({ value, label }) => ({ value, label }))}
            />
            {/* The region is there before its text, so a screen reader reads the line after each choice. */}
            <p id={sizeLineId} className={styles.sizeLine} aria-live="polite">
              {sizeLine}
            </p>
          </fieldset>
          <Field label="Dungeon level" hint="The level the party enters first.">
            {/* Enter in the field rolls, as Enter in Town does. The field commits the typed level first. */}
            <div
              onKeyDown={(event) => {
                // Only Enter in the field itself, not on its step buttons.
                if (event.target instanceof HTMLInputElement) onEnter(event);
              }}
            >
              <NumberInput
                value={values.level}
                min={1}
                max={100}
                onChange={(value) =>
                  onChange('level', value === null ? 1 : Math.min(100, Math.max(1, value)))
                }
              />
            </div>
          </Field>
          <Field label="Setting">
            <Select
              value={values.setting}
              onValueChange={(value) => onChange('setting', value)}
              options={[
                { value: ROLL_SETTING, label: 'Random' },
                ...settings.map((setting) => ({ value: setting.id, label: settingLabel(setting.name) })),
              ]}
            />
          </Field>
        </>
      ) : (
        <LinkButton tone="quiet" className={styles.moreLink} onClick={() => onChange('more', true)}>
          Show more
        </LinkButton>
      )}
    </>
  );
}
