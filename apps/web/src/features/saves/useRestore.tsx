import type { SaveEntry } from '@bxvtt/shared/protocol';
import { useState, type ReactNode } from 'react';
import {
  gameCantLoad,
  getApi,
  hasOwnScreen,
  personAt,
  useApiAction,
  useAway,
  useForgetWithGame,
  useGame,
  useGiveOrder,
  useMembers,
  useNoReferee,
  useRestoreQuestion,
  useTableDetail,
  useTableId,
  useTableUser,
  type ProblemMessage,
} from '@/app';
import { Checkbox, ConfirmDialog, toast } from '@/ui';
import { pendingReason } from '@/features/campaign/choices';
import { saveTitle } from './words';

const FAILED = "Couldn't restore the save";

export interface RestoreOptions {
  /** Names a save in the question that a person confirms. Defaults to {@link saveTitle}. */
  nameOf?: (save: SaveEntry) => string;
  /** Called when the save is restored, or the others have been asked. */
  onDone?: () => void;
  /** Shows why a restore failed in place of a notice. It gets `null` when a new attempt begins. */
  onProblem?: (problem: ProblemMessage | null) => void;
}

/**
 * Restores a save. At a table with a referee, the referee confirms it. In a game with no referee, a person confirms it when
 * nobody else is here or the game has ended, and otherwise the server asks the others. The server decides which happens,
 * so an answer that differs from what this browser expected is followed all the same.
 *
 * @returns `restore`, which takes a save, `blocked`, the reason why nobody can restore one now, or `null`,
 * `sending`, the ID of the save that a request is on its way for, and `dialog` to render.
 */
export function useRestore({ nameOf = saveTitle, onDone, onProblem }: RestoreOptions = {}): {
  restore: (save: SaveEntry) => void;
  blocked: string | null;
  sending: string | null;
  dialog: ReactNode;
} {
  const tableId = useTableId();
  const table = useTableDetail();
  const game = useGame();
  const noReferee = useNoReferee();
  const members = useMembers();
  const away = useAway();
  const me = useTableUser()?.id ?? null;
  const question = useRestoreQuestion();
  const { run } = useApiAction();
  const order = useGiveOrder();
  const [chosen, setChosen] = useState<SaveEntry | null>(null);
  const [saveFirst, setSaveFirst] = useState(true);
  const [sending, setSending] = useState<string | null>(null);
  // Which save to restore, and whether to save this game before it, are choices about this game alone.
  useForgetWithGame(() => {
    setChosen(null);
    setSaveFirst(true);
  });

  const finished = table?.phase === 'finished';
  const friendsHere = members.some((member) => member.user_id !== me && !away.has(member.user_id));

  const send = async (save: SaveEntry) => {
    onProblem?.(null);
    // In a game with no referee, the server saves the moment itself.
    if (!noReferee && saveFirst && game && !game.ended) {
      const before = await run(() => getApi().createSave(tableId, 'Before a restore'), {
        errorTitle: "Couldn't save the current game first",
      });
      if (!before.ok) return;
    }
    setSending(save.id);
    const result = await run<unknown>(
      () =>
        order<unknown>((api) =>
          noReferee ? api.askToRestore(tableId, save.id) : api.restoreSave(tableId, save.id),
        ),
      { display: 'inline' },
    );
    setSending(null);
    if (result.ok) {
      setChosen(null);
      onDone?.();
    } else if (onProblem !== undefined) onProblem(result.problem);
    else if (!hasOwnScreen(result.problem))
      toast.error(FAILED, { description: restoreCause(result.problem), id: 'restore-question' });
  };

  let sentence: string | undefined;
  if (noReferee) {
    if (!finished)
      sentence = gameCantLoad(table)
        ? "The game can't save this moment first."
        : 'The game saves this moment first.';
  } else if (game === null && chosen !== null) {
    if (table?.phase === 'lobby' && table.campaign) sentence = 'You play the party in the save.';
    else if (!table?.campaign) sentence = 'Play continues with the saved party rather than the lobby roster.';
  }

  const blocked =
    noReferee && table?.campaign?.question
      ? pendingReason(table.campaign.question)
      : question === null || finished || table === null
        ? null
        : table.campaign
          ? `${question.user_id === me ? 'You' : personAt(table, question.user_id)} already asked to restore a save.`
          : question.user_id === me
            ? "You've already asked to restore a save."
            : `${personAt(table, question.user_id)} has already asked to restore a save.`;

  return {
    restore: (save) => {
      if (noReferee && friendsHere && !finished) void send(save);
      else setChosen(save);
    },
    blocked,
    sending,
    dialog: (
      <ConfirmDialog
        open={chosen !== null}
        onOpenChange={(next) => !next && setChosen(null)}
        title={chosen ? `Restore “${nameOf(chosen)}”?` : 'Restore the save?'}
        description={sentence}
        confirmLabel="Restore"
        onConfirm={async () => {
          if (chosen !== null) await send(chosen);
        }}
      >
        {!noReferee && game && !game.ended ? (
          <Checkbox label="Save current game first" checked={saveFirst} onCheckedChange={setSaveFirst} />
        ) : undefined}
      </ConfirmDialog>
    ),
  };
}

/**
 * Why a restore failed, for a banner titled "Couldn't restore the save": the problem's detail, or its title when that is
 * the whole cause.
 */
export function restoreCause(problem: ProblemMessage): string {
  if (problem.code === 'not_found') return `${problem.title}.`;
  return problem.detail === '' ? `${problem.title}.` : problem.detail;
}
