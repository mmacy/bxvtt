import { Select as SelectPrimitive } from 'radix-ui';
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Icon, type IconName } from '../icons/Icon';
import { cx } from '../lib/cx';
import { setChoosing, useControllableState } from '../lib/hooks';
import { hasContent, joinIds, useControlHelp } from './ControlHelp';
import { useFieldContext } from './Field';
import { useCloseWithScope } from './choiceScope';
import type { InputSize } from './TextInput';
import styles from './Select.module.css';

export interface SelectOption {
  value: string;
  label: string;
  description?: string;
  icon?: IconName;
  disabled?: boolean;
}

export interface SelectGroup {
  label: string;
  options: SelectOption[];
}

export interface SelectProps {
  options: Array<SelectOption | SelectGroup>;
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  placeholder?: string;
  /**
   * How the placeholder reads. `hint` (the default) dims it, as an empty field. `value` sets it in the normal text
   * colour, for a placeholder that names a state rather than asking for a choice, such as "Custom".
   */
  placeholderTone?: 'hint' | 'value';
  size?: InputSize;
  disabled?: boolean;
  /**
   * Shows the value without letting anyone change it, such as a setting only a referee can change. The value stays
   * at the normal text colour and only the chevron is muted. The trigger stays in the tab order, reports
   * `aria-readonly`, and never opens its list.
   */
  readOnly?: boolean;
  /**
   * Why the select is unavailable and what would make it available, such as "You can't set the marching width
   * during an encounter." It applies only while `disabled` is true. The select then stays focusable, announces
   * itself with `aria-disabled`, never opens, shows the reason in a tooltip on hover and focus, and gives the
   * reason to screen readers as its description, as a `Button`'s `disabledReason` does.
   */
  disabledReason?: ReactNode;
  /**
   * Marks the select as waiting for a request it sent, such as a command. The select keeps focus, reports
   * `aria-busy` and `aria-disabled`, never opens, and ignores a change until the request settles. It is never
   * natively `disabled`, because the browser drops focus from a control that becomes disabled.
   */
  loading?: boolean;
  invalid?: boolean;
  id?: string;
  /** Accessible name when the select is not inside a Field. */
  'aria-label'?: string;
  /** The ID of visible text that describes the select, such as a hint under it, which a screen reader reads after its name. */
  'aria-describedby'?: string;
  className?: string;
}

function isGroup(item: SelectOption | SelectGroup): item is SelectGroup {
  return 'options' in item;
}

/** Picks one value from a short list. Use Combobox when the list is long enough to need search. */
export function Select({
  options,
  value,
  defaultValue,
  onValueChange,
  placeholder = 'Choose',
  placeholderTone = 'hint',
  size = 'md',
  disabled,
  disabledReason,
  loading = false,
  readOnly = false,
  invalid,
  id,
  'aria-label': ariaLabel,
  'aria-describedby': describedBy,
  className,
}: SelectProps) {
  const field = useFieldContext();
  const isInvalid = invalid ?? field?.invalid ?? false;
  // Radix always gets a controlled value, so a caller whose value starts undefined and later becomes a string
  // doesn't switch the select from uncontrolled to controlled. An empty string shows the placeholder.
  const [current, setCurrent] = useControllableState(value, defaultValue ?? '', onValueChange);
  const isDisabled = disabled ?? field?.disabled ?? false;
  const help = useControlHelp({
    tooltip: null,
    tooltipIsName: false,
    reason: isDisabled && hasContent(disabledReason) ? disabledReason : null,
  });
  // A select with a reason, or one that is waiting for a request, stays focusable and never opens, as a read-only
  // one does.
  const locked = readOnly || help.unavailable || loading;
  // The list is always controlled, so a select that becomes locked or unlocked doesn't change how it is driven.
  const [open, setOpen] = useState(false);
  useCloseWithScope(open, () => setOpen(false));
  const trigger = useRef<HTMLButtonElement>(null);
  const choose = (next: string) => {
    if (open) setChoosing(trigger.current);
    setCurrent(next);
  };
  // Enter chooses an option on the way down. When the choice opens a dialog, the rest of the key press would click the
  // button that the dialog focuses.
  const endKeyPress = (event: KeyboardEvent) => {
    if (event.key === 'Enter') event.preventDefault();
  };
  // Radix gives focus back to the select a moment after the list closes, which would take it from that dialog.
  const returnFocus = (event: Event) => {
    setChoosing(null);
    const dialog = document.activeElement?.closest('[role="dialog"], [role="alertdialog"]') ?? null;
    if (dialog !== null && !dialog.contains(trigger.current)) event.preventDefault();
  };
  const renderOption = (option: SelectOption) => (
    <SelectPrimitive.Item
      key={option.value}
      value={option.value}
      disabled={option.disabled}
      className={styles.item}
    >
      {option.icon && <Icon name={option.icon} size={16} className={styles.itemIcon} />}
      <span className={styles.itemText}>
        <SelectPrimitive.ItemText>{option.label}</SelectPrimitive.ItemText>
        {option.description && <span className={styles.itemDescription}>{option.description}</span>}
      </span>
      <SelectPrimitive.ItemIndicator className={styles.indicator}>
        <Icon name="check" size={14} />
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  );
  return (
    <SelectPrimitive.Root
      value={current}
      // A locked trigger ignores the typeahead that changes a closed select's value, and never opens.
      onValueChange={locked ? undefined : choose}
      open={locked ? false : open}
      onOpenChange={locked ? () => {} : setOpen}
      disabled={help.unavailable ? undefined : isDisabled}
      required={field?.required}
    >
      {help.render(
        <SelectPrimitive.Trigger
          ref={trigger}
          id={id ?? field?.id}
          aria-label={ariaLabel}
          aria-invalid={isInvalid || undefined}
          aria-readonly={readOnly || undefined}
          aria-busy={loading || undefined}
          aria-disabled={help.unavailable || loading || undefined}
          data-unavailable={help.unavailable || undefined}
          data-loading={loading || undefined}
          {...help.handlers<HTMLButtonElement>({})}
          aria-describedby={joinIds(field?.describedBy, describedBy, help.describedBy)}
          className={cx(
            styles.trigger,
            styles[size],
            isInvalid && styles.invalid,
            readOnly && styles.readOnly,
            className,
          )}
        >
          <SelectPrimitive.Value
            placeholder={
              <span className={placeholderTone === 'value' ? undefined : styles.placeholder}>
                {placeholder}
              </span>
            }
          />
          <SelectPrimitive.Icon className={styles.chevron}>
            <Icon name="chevrons-up-down" size={14} />
          </SelectPrimitive.Icon>
        </SelectPrimitive.Trigger>,
      )}
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          className={styles.content}
          position="popper"
          sideOffset={4}
          onKeyDown={endKeyPress}
          onCloseAutoFocus={returnFocus}
        >
          <SelectPrimitive.ScrollUpButton className={styles.scrollButton}>
            <Icon name="chevron-up" size={14} />
          </SelectPrimitive.ScrollUpButton>
          <SelectPrimitive.Viewport className={styles.viewport}>
            {options.map((item) =>
              isGroup(item) ? (
                <SelectPrimitive.Group key={item.label}>
                  <SelectPrimitive.Label className={styles.groupLabel}>{item.label}</SelectPrimitive.Label>
                  {item.options.map(renderOption)}
                </SelectPrimitive.Group>
              ) : (
                renderOption(item)
              ),
            )}
          </SelectPrimitive.Viewport>
          <SelectPrimitive.ScrollDownButton className={styles.scrollButton}>
            <Icon name="chevron-down" size={14} />
          </SelectPrimitive.ScrollDownButton>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}
