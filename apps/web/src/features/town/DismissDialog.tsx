/** The dialog that lets a retainer go. The town's list of employers and the retainer's sheet both open it. */

export interface DismissDialogProps {
  /** The retainer, such as `character-0005`. */
  memberId: string;
  open: boolean;
  /** Called with `false` when the dialog closes, whether or not the retainer was dismissed. */
  onOpenChange: (open: boolean) => void;
}

/**
 * Asks before the party dismisses a retainer, and sends the command.
 *
 * It draws nothing yet. The pull request for the town (mmacy/bxvtt#270, item 2) fills it in, and the props stay as
 * they are, so another feature can open it now.
 */
export function DismissDialog(_props: DismissDialogProps) {
  return null;
}
