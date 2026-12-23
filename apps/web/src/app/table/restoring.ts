/** What the people in a game with no referee hear about a question to restore a save, and who has a say in one. */
import type { RestoreQuestion, RestoreQuestionEnd, TableDetail } from '@bxvtt/shared/protocol';
import { joinList } from '@bxvtt/shared/text';

/** The parts of a table that the words about a restore depend on. */
type RestoringTable = Pick<TableDetail, 'game' | 'members'>;

/** Whether the game service lost the table's game, or has it and can't read it. */
export function gameCantLoad(table: Pick<TableDetail, 'game'> | null): boolean {
  return table?.game?.missing === true || table?.game?.unreadable === true;
}

/** A person's name at a table, or "Someone else" for one who has left. */
export function personAt(table: Pick<TableDetail, 'members'>, userId: string | null): string {
  return table.members.find((member) => member.user_id === userId)?.name || 'Someone else';
}

/**
 * The notice for a person when a question about restoring a save ends without a restore, or `null` when there is nothing to
 * tell them. The person who asked hears of a refusal and of silence. They and everyone who agreed hear why a restore failed.
 *
 * @param ended - How the question ended.
 * @param question - The question as this browser last had it, which says who agreed.
 * @param table - The table.
 * @param userId - The person who reads the notice.
 */
export function restoreEndNotice(
  ended: RestoreQuestionEnd,
  question: RestoreQuestion | null,
  table: RestoringTable,
  userId: string | null,
): { title: string; detail?: string } | null {
  const asked = ended.user_id === userId;
  const cantLoad = gameCantLoad(table);
  switch (ended.reason) {
    case 'refused': {
      if (!asked) return null;
      const name = personAt(table, ended.by_user_id);
      return {
        title: cantLoad ? `${name} doesn't want to restore this save.` : `${name} wants to keep playing.`,
      };
    }
    case 'lapsed': {
      if (!asked || ended.unanswered.length === 0) return null;
      const names = joinList(ended.unanswered.map((id) => personAt(table, id)));
      return {
        title: `${names} didn't answer, so ${cantLoad ? 'nothing was restored' : 'play goes on'}.`,
      };
    }
    case 'failed': {
      const agreed =
        question?.id === ended.id && userId !== null && question.agreed.includes(userId) === true;
      const { problem } = ended;
      if (problem === null || ended.by_user_id === userId || !(asked || agreed)) return null;
      // Somebody deleted the save, and the server's sentence says who.
      if (problem.code === 'not_found') return { title: problem.detail };
      // The title says the first sentence of a save that no longer loads.
      return {
        title: "Couldn't restore the save",
        detail: problem.detail.replace(/^This save can't be restored\. /, ''),
      };
    }
    // The card goes, or the game changes for everyone with a notice of its own.
    case 'withdrawn':
    case 'restored':
      return null;
  }
}
