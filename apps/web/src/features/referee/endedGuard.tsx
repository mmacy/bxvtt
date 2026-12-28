/**
 * Once the game is over (the party has fallen, has won, or has left the adventure), bxapi still accepts most referee
 * commands, but a command that changes the story, such as completing the quest that ends the adventure, only
 * rewrites the record of a game that won't continue. The panel asks before it sends one, and points the
 * referee at restoring a save to play on. Placing a fallen party somewhere is how play goes on, so the panel doesn't ask.
 */
import { commandInfo } from '@bxvtt/shared/text';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useGame, useGameMode, useTableUi, type GameCommand } from '@/app';
import { ConfirmDialog, LinkButton } from '@/ui';
import styles from './referee.module.css';

/** Commands that still make sense after the game ends: the clock, dice, the log, and the journal. */
const AFTER_THE_END = new Set(['advance_time', 'roll_dice', 'record_note', 'add_journal_entry']);

/** How a game ended: the party fell, won, or left the adventure. */
export type GameEnd = 'fallen' | 'won' | 'left';

/** Whether a command only rewrites the record of a game that ended this way. It's `false` while the game goes on. */
export function changesEndedStory(commandType: string, ended: GameEnd | null): boolean {
  if (ended === null || (ended === 'fallen' && commandType === 'place_party')) return false;
  return !AFTER_THE_END.has(commandType);
}

/** Whether the game is over, and how it ended. */
export function useGameEnded(): GameEnd | null {
  const mode = useGameMode();
  if (mode === 'game_over') return 'fallen';
  if (mode === 'victory') return 'won';
  if (mode === 'left') return 'left';
  return null;
}

export function endedSentence(ended: GameEnd): string {
  if (ended === 'left') return 'The party has left the adventure.';
  return ended === 'fallen' ? 'The party has fallen.' : 'The party has won the adventure.';
}

type Confirm = (commands: readonly GameCommand[]) => Promise<boolean>;

const GuardContext = createContext<Confirm>(() => Promise.resolve(true));

/** Asks before a command changes the story of an ended game. Wrap the referee panel in it. */
export function EndedGuardProvider({ children }: { children: ReactNode }) {
  const ended = useGameEnded();
  const setSavesOpen = useTableUi((s) => s.setSavesOpen);
  const [asking, setAsking] = useState<string | null>(null);
  const resolver = useRef<((ok: boolean) => void) | null>(null);

  const confirm = useCallback<Confirm>(
    (commands) => {
      const story = commands.find((c) => changesEndedStory(c.command_type, ended));
      if (!story) return Promise.resolve(true);
      return new Promise<boolean>((resolve) => {
        resolver.current = resolve;
        setAsking(commandInfo(story.command_type).label);
      });
    },
    [ended],
  );

  const settle = useCallback((ok: boolean) => {
    resolver.current?.(ok);
    resolver.current = null;
    setAsking(null);
  }, []);

  // A question about one game isn't answered in another, such as after a restored save, so its command isn't sent.
  const session = useGame()?.session_id;
  useEffect(() => () => settle(false), [session, settle]);

  return (
    <GuardContext.Provider value={confirm}>
      {children}
      <ConfirmDialog
        open={asking !== null}
        onOpenChange={(open) => {
          if (!open && resolver.current) settle(false);
        }}
        title={`Run “${asking ?? ''}” in a finished game?`}
        description="It changes the game's record."
        confirmLabel="Run"
        onConfirm={() => settle(true)}
      >
        <p className={styles.guardNote}>
          Restore a save to play on.{' '}
          <LinkButton
            onClick={() => {
              settle(false);
              setSavesOpen(true);
            }}
          >
            View saves
          </LinkButton>
        </p>
      </ConfirmDialog>
    </GuardContext.Provider>
  );
}

/** Asks the referee before sending commands that change an ended game's story. Resolves to whether to send. */
export function useEndedGuard(): Confirm {
  return useContext(GuardContext);
}
