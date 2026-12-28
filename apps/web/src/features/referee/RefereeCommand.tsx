/**
 * Sends referee commands and shows what each one did, in place: a confirmation built from the events bxapi
 * reported, or bxapi's refusal next to the form that sent it.
 */
import type { GameEvent } from '@bxvtt/shared/protocol';
import { commandInfo, describeEvents, type EventLine } from '@bxvtt/shared/text';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSendRefereeCommand, useTableStoreApi, useTextContext, type GameCommand } from '@/app';
import { Banner, Icon, IconButton } from '@/ui';
import { useEndedGuard } from './endedGuard';
import { useRevealGuard } from './revealGuard';
import styles from './referee.module.css';

/** What the last command of one form did. */
export type CommandOutcomeState =
  | {
      status: 'accepted';
      commandType: string;
      lines: EventLine[];
      events: GameEvent[];
      id: number;
      /** Why bxapi refused some of the commands, when the others went on. */
      refusals: readonly string[];
    }
  | {
      status: 'refused' | 'error' | 'conflict' | 'skipped';
      commandType: string;
      message: string;
      id: number;
      /** What's wrong with the command's dice: a sentence for each field at fault, by the field's name. */
      diceErrors?: Readonly<Record<string, string>>;
    };

export interface RunOptions {
  /** The referee has agreed to show the players a companion's true class, so the command doesn't ask again. */
  revealed?: boolean;
  /**
   * Goes on after a command that bxapi refuses, as the game does with what a trigger does, and reports each refusal
   * beside the result. By default the first refusal ends the run.
   */
  pastRefusals?: boolean;
}

/**
 * What's wrong with the dice that a form's last command sent as `field`, such as `amount_dice`, or `null`. The form shows
 * the sentence on that field, in place of the outcome.
 */
export function diceErrorOf(outcome: CommandOutcomeState | null, field: string): string | null {
  return outcome?.status === 'error' ? (outcome.diceErrors?.[field] ?? null) : null;
}

let nextOutcomeId = 1;

/**
 * Sends referee commands for one form and remembers the outcome of the last one.
 *
 * @returns `run`, which resolves to whether bxapi accepted the command; `busy` while this form's command is on
 *   its way; the last `outcome`; and `clear`.
 */
export function useRefereeCommand(): {
  run: (command: GameCommand, options?: RunOptions) => Promise<boolean>;
  runAll: (commands: readonly GameCommand[], options?: RunOptions) => Promise<boolean>;
  busy: boolean;
  outcome: CommandOutcomeState | null;
  clear: () => void;
} {
  const { send } = useSendRefereeCommand();
  const store = useTableStoreApi();
  const guard = useEndedGuard();
  const guardClass = useRevealGuard();
  const ctx = useTextContext();
  const ctxRef = useRef(ctx);
  useEffect(() => {
    ctxRef.current = ctx;
  }, [ctx]);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<CommandOutcomeState | null>(null);

  const sendOne = useCallback(
    async (
      command: GameCommand,
    ): Promise<{ ok: boolean; lines: EventLine[]; events: GameEvent[]; failure?: CommandOutcomeState }> => {
      // Describe the outcome with the names known before the command, so a removed item or a slain monster
      // still reads by name.
      const before = ctxRef.current;
      const result = await send(command, { display: 'inline' });
      const id = nextOutcomeId++;
      const commandType = command.command_type;
      switch (result.status) {
        case 'accepted':
          return {
            ok: true,
            events: result.result.events,
            lines: describeEvents(result.result.events, before, { messages: result.result.messages }),
          };
        case 'refused':
          return {
            ok: false,
            lines: [],
            events: [],
            failure: { status: 'refused', commandType, message: result.message, id },
          };
        case 'conflict':
          return {
            ok: false,
            lines: [],
            events: [],
            failure: {
              status: 'conflict',
              commandType,
              message: "The command didn't run.",
              id,
            },
          };
        case 'skipped':
          // The client holds back a command that bxapi would refuse now, such as a spawn in town.
          return {
            ok: false,
            lines: [],
            events: [],
            failure: {
              status: result.reason === 'not_allowed' ? 'refused' : 'skipped',
              commandType,
              message: result.message,
              id,
            },
          };
        case 'error':
          return {
            ok: false,
            lines: [],
            events: [],
            failure: {
              status: 'error',
              commandType,
              message: result.message,
              id,
              diceErrors: result.problem.diceErrors,
            },
          };
      }
    },
    [send],
  );

  const runAll = useCallback(
    async (
      commands: readonly GameCommand[],
      { revealed = false, pastRefusals = false }: RunOptions = {},
    ): Promise<boolean> => {
      if (commands.length === 0) return false;
      const playing = () => store.getState().game?.session_id;
      const session = playing();
      if (!(await guard(commands))) return false;
      if (!revealed && !(await guardClass(commands))) return false;
      setBusy(true);
      try {
        const lines: EventLine[] = [];
        const events: GameEvent[] = [];
        const refused: CommandOutcomeState[] = [];
        const refusals = new Set<string>();
        for (const command of commands) {
          // The rest of a batch isn't for the game that a restored save puts in this one's place.
          if (playing() !== session) return false;
          let attempt = await sendOne(command);
          // Commands in a batch can arrive faster than the table's pacing allows. Wait a moment and retry once.
          if (attempt.failure?.status === 'skipped') {
            await new Promise((resolve) => setTimeout(resolve, 300));
            attempt = await sendOne(command);
          }
          if (pastRefusals && attempt.failure?.status === 'refused') {
            refused.push(attempt.failure);
            refusals.add(attempt.failure.message);
            continue;
          }
          if (attempt.failure) {
            setOutcome(attempt.failure);
            return false;
          }
          lines.push(...attempt.lines);
          events.push(...attempt.events);
        }
        if (refused.length === commands.length) {
          setOutcome(refused.at(-1) ?? null);
          return false;
        }
        const last = commands[commands.length - 1];
        setOutcome({
          status: 'accepted',
          commandType: last?.command_type ?? '',
          lines,
          events,
          refusals: [...refusals],
          id: nextOutcomeId++,
        });
        return true;
      } finally {
        setBusy(false);
      }
    },
    [sendOne, guard, guardClass, store],
  );

  const run = useCallback(
    (command: GameCommand, options?: RunOptions) => runAll([command], options),
    [runAll],
  );
  const clear = useCallback(() => setOutcome(null), []);
  return { run, runAll, busy, outcome, clear };
}

/** The most event lines a confirmation shows before it summarizes the rest. */
const MAX_LINES = 4;

/**
 * Shows the outcome of a form's last command: a confirmation, or the reason bxapi refused it. A run that went on past
 * refusals shows both.
 */
export function CommandOutcome({
  outcome,
  onDismiss,
}: {
  outcome: CommandOutcomeState | null;
  onDismiss?: () => void;
}) {
  if (outcome === null) return null;
  if (outcome.status === 'accepted') {
    // Nothing brings a failed quest back, so its line always shows.
    const shown = outcome.lines.filter(
      (line, index) => index < MAX_LINES || line.eventType === 'quest_failed',
    );
    const more = outcome.lines.length - shown.length;
    const confirmation = (
      <div className={styles.confirm} role="status" key={outcome.id}>
        <Icon name="success" size={16} className={styles.confirmIcon} />
        <div className={styles.confirmBody}>
          {shown.length === 0 ? (
            <p>{commandInfo(outcome.commandType).label}: done.</p>
          ) : (
            shown.map((line, index) => (
              <p key={index}>
                {line.text}
                {line.visibility === 'referee' && <span className={styles.secretMark}> Referee only.</span>}
              </p>
            ))
          )}
          {more > 0 && (
            <p className={styles.muted}>{more === 1 ? '1 more event.' : `${more} more events.`}</p>
          )}
        </div>
        {onDismiss && <IconButton icon="close" label="Close" size="sm" variant="ghost" onClick={onDismiss} />}
      </div>
    );
    if (outcome.refusals.length === 0) return confirmation;
    return (
      <>
        {confirmation}
        <Banner tone="warning" title="Action not allowed" key={`refused-${outcome.id}`}>
          {outcome.refusals.map((refusal) => (
            <p key={refusal}>{refusal}</p>
          ))}
        </Banner>
      </>
    );
  }
  const title =
    outcome.status === 'refused'
      ? 'Action not allowed'
      : outcome.status === 'conflict'
        ? 'The game changed'
        : outcome.status === 'skipped'
          ? 'Command skipped'
          : "Couldn't send command";
  return (
    <Banner
      tone={outcome.status === 'refused' ? 'warning' : 'danger'}
      title={title}
      onDismiss={onDismiss}
      key={outcome.id}
    >
      {outcome.message}
    </Banner>
  );
}
