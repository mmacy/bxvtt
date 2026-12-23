import type { PlayableAdventure } from '@bxvtt/shared/protocol';
import { useRef, useState, type KeyboardEvent } from 'react';
import { getApi, useIdentity } from '@/app';
import { RollFields } from '@/features/lobby/RollFields';
import { rollBody, START, type RollValues } from '@/features/lobby/rollValues';
import { Button, Dialog } from '@/ui';
import { rollProblem, type AdventureProblem } from './addProblems';
import { ProblemBanner } from './ProblemBanner';
import { useHostKey } from './useHostKey';
import styles from './adventures.module.css';

export interface RollDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRolled: (adventure: PlayableAdventure) => void;
}

/** Rolls a dungeon for the person to play. It says nothing about what the dice put in it. */
export function RollDialog({ open, onOpenChange, onRolled }: RollDialogProps) {
  const ensure = useIdentity((s) => s.ensure);
  const { withHostKey, hostKeyDialog } = useHostKey();
  const [values, setValues] = useState<RollValues>(START);
  // The values as the last change left them, before React renders it. Enter in the level's field commits the typed level
  // and rolls in one keystroke.
  const latest = useRef<RollValues>(START);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<AdventureProblem | null>(null);
  const town = useRef<HTMLInputElement>(null);
  const attempt = useRef(0);

  const set = <K extends keyof RollValues>(key: K, value: RollValues[K]) => {
    latest.current = { ...latest.current, [key]: value };
    setValues(latest.current);
  };
  const change = (next: boolean) => {
    if (!next) {
      attempt.current += 1;
      latest.current = START;
      setValues(START);
      setBusy(false);
      setProblem(null);
    }
    onOpenChange(next);
  };

  const roll = async () => {
    if (busy || latest.current.town.trim() === '') return;
    attempt.current += 1;
    const mine = attempt.current;
    setBusy(true);
    setProblem(null);
    try {
      const adventure = await withHostKey('roll_dungeon', async (key) => {
        await ensure();
        return getApi().rollPlayableAdventure(rollBody(latest.current), key);
      });
      if (attempt.current !== mine || adventure === null) return;
      change(false);
      onRolled(adventure);
    } catch (error) {
      if (attempt.current === mine) setProblem(rollProblem(error));
    } finally {
      if (attempt.current === mine) setBusy(false);
    }
  };
  const onEnter = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    void roll();
  };

  const townMissing = values.town.trim() === '';
  return (
    <>
      <Dialog
        open={open}
        onOpenChange={change}
        dismissOnOutsideClick={false}
        title="Roll a dungeon"
        initialFocus={town}
        footer={
          <>
            <Button variant="ghost" onClick={() => change(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={busy}
              disabled={townMissing || busy}
              disabledReason={townMissing ? 'The town needs a name.' : undefined}
              onClick={() => void roll()}
            >
              Roll
            </Button>
          </>
        }
      >
        <div className={styles.form}>
          {problem !== null && <ProblemBanner problem={problem} />}
          <RollFields values={values} onChange={set} onEnter={onEnter} townRef={town} />
        </div>
      </Dialog>
      {hostKeyDialog}
    </>
  );
}
