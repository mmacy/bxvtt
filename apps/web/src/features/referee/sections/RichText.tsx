/** A referee sentence built in parts, with each flag key and value in a `Literal`. */
import { Fragment } from 'react';
import { Literal } from '@/ui';
import type { Rich } from '../model/describe';
import styles from './sections.module.css';

/**
 * A referee sentence with each flag key and value in a `Literal`. With `onFlag`, each key is a link that opens the
 * flag's row in the Quests tab.
 */
export function RichText({ parts, onFlag }: { parts: Rich; onFlag?: (key: string) => void }) {
  return (
    <>
      {parts.map((part, index) => {
        if (typeof part === 'string') return <Fragment key={index}>{part}</Fragment>;
        if ('flag' in part) {
          const key = part.flag;
          return (
            <Literal key={index} onClick={onFlag ? () => onFlag(key) : undefined}>
              {key}
            </Literal>
          );
        }
        return (
          <Fragment key={index}>
            {String(part.value) !== '' && <Literal>{String(part.value)}</Literal>}
            {part.note && <span className={styles.valueNote}> {part.note}</span>}
          </Fragment>
        );
      })}
    </>
  );
}
