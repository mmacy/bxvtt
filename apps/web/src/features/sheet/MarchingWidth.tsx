import type { Rejection } from '@bxvtt/shared/bxapi';
import { describeRejectionsText } from '@bxvtt/shared/text';
import { useState } from 'react';
import { useCanSend, useSendCommand, useShownGame, useTextContext } from '@/app';
import { Banner, Field, Select, breakpoints, useMediaQuery, type SelectOption } from '@/ui';
import styles from './party.module.css';

/** The select's value for "As the space allows", which sends `columns: null`. */
const SPACE = 'none';

/**
 * The options for the widths bxapi's map lists, "As the space allows" first, then each number in order. A width
 * whose list isn't empty is disabled, and a width the map lacks has no option.
 *
 * @param map - `PlayerView.party_columns_rejections`, keyed `none`, `1`, `2`, and so on.
 */
export function widthOptions(map: Readonly<Record<string, readonly Rejection[]>>): SelectOption[] {
  const options: SelectOption[] = [];
  const none = map[SPACE];
  if (none !== undefined)
    options.push({ value: SPACE, label: 'As the space allows', disabled: none.length > 0 });
  const numbers = Object.keys(map)
    .filter((key) => key !== SPACE && Number.isInteger(Number(key)))
    .sort((a, b) => Number(a) - Number(b));
  for (const key of numbers) {
    options.push({ value: key, label: `${key} abreast`, disabled: (map[key] ?? []).length > 0 });
  }
  return options;
}

/**
 * The party's marching width, as a select under the "Marching order" heading. Every value in the list is one that
 * bxapi's `party_columns_rejections` accepts now, so the panel never offers a width the engine refuses. Choosing
 * one sends `set_party_columns` at once.
 */
export function MarchingWidth() {
  // While a round plays, the choices are the ones from before it, so they don't tell that the fight or the chase is over.
  const { view } = useShownGame();
  const permission = useCanSend('set_party_columns');
  const { send, pendingTypes } = useSendCommand();
  const ctx = useTextContext();
  const [error, setError] = useState<string | null>(null);
  // A thumb needs the 32 px select on a phone.
  const phone = useMediaQuery(`(max-width: ${breakpoints.phone - 1}px)`);
  const map = view?.party_columns_rejections ?? {};
  const keys = Object.keys(map);
  if (view === null || keys.length === 0) return null;

  const options = widthOptions(map);
  const columns = view.party_columns ?? null;
  const value = columns === null ? SPACE : String(columns);
  const listed = options.some((option) => option.value === value);
  // Every width is refused: bxapi's own sentence says why, such as the wrong mode.
  const first = keys.map((key) => map[key]?.[0]).find((rejection) => rejection !== undefined);
  const allRefused = keys.every((key) => (map[key] ?? []).length > 0);
  const reason = allRefused && first !== undefined ? describeRejectionsText([first], ctx) : permission.reason;
  const blocked = allRefused || !permission.allowed;
  const running = pendingTypes.includes('set_party_columns');

  const choose = async (next: string) => {
    if (next === value) return;
    setError(null);
    const result = await send(
      { command_type: 'set_party_columns', columns: next === SPACE ? null : Number(next) },
      { display: 'inline' },
    );
    if (result.status === 'refused' || result.status === 'error' || result.status === 'skipped')
      setError(result.message);
  };

  return (
    <div className={styles.width}>
      <Field label="Width" className={styles.widthField}>
        <Select
          size={phone ? 'md' : 'sm'}
          value={listed ? value : ''}
          placeholder={columns === null ? 'As the space allows' : `${columns} abreast`}
          placeholderTone="value"
          options={options}
          disabled={blocked}
          loading={running}
          disabledReason={blocked ? reason : undefined}
          onValueChange={(next) => void choose(next)}
        />
      </Field>
      {error && <Banner tone="warning">{error}</Banner>}
    </div>
  );
}
