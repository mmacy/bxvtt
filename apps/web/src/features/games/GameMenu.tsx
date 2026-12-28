import type { TableDetail } from '@bxvtt/shared/protocol';
import { useState } from 'react';
import { getApi, useApiAction, useIdentity } from '@/app';
import { ConfirmDialog, DropdownMenu, IconButton } from '@/ui';
import type { Game } from './games';

/** What the person chose in a game's menu, once the server said whose game it is. */
type Exit = 'delete' | 'leave';

export interface GameMenuProps {
  game: Game;
  size?: 'sm' | 'md';
  /** Called after the game is gone from the person's games. */
  onGone: () => void;
}

/**
 * Whether the person plays a character of the game. Once a game runs, its seats say who plays each one. A game that can't be
 * loaded answers `true`, because the characters that they may have stay.
 */
async function playsCharacter(table: TableDetail, userId: string | undefined): Promise<boolean> {
  if (table.phase === 'lobby') return table.roster.some((entry) => entry.owner_user_id === userId);
  if (table.phase === 'between')
    return table.campaign?.party?.members.some((m) => m.user_id === userId) ?? true;
  try {
    return (await getApi().getGame(table.id)).seats.some((seat) => seat.user_id === userId);
  } catch {
    return true;
  }
}

/**
 * The menu of a game on the first page. The person whose game it is deletes it, and anyone else leaves it. The list of games
 * doesn't say whose a game is, so with other people in it the menu asks the server when it opens.
 */
export function GameMenu({ game, size = 'sm', onGone }: GameMenuProps) {
  const userId = useIdentity((s) => s.user?.id);
  const { run } = useApiAction();
  const alone = game.card.people.length <= 1;
  const [open, setOpen] = useState(false);
  const [starter, setStarter] = useState<string | null>(null);
  /** Whether the person plays a character. */
  const [plays, setPlays] = useState(true);
  const [exit, setExit] = useState<Exit | null>(null);
  const mine = alone || (starter !== null && starter === userId);

  const change = async (next: boolean) => {
    if (!next || alone) {
      setOpen(next);
      return;
    }
    const result = await run(() => getApi().getTable(game.id));
    if (!result.ok) return;
    const table = result.value;
    setStarter(table.created_by);
    setPlays(await playsCharacter(table, userId));
    setOpen(true);
  };

  const remove = async () => {
    const result = await run(() => getApi().deleteTable(game.id), { errorTitle: "Couldn't delete the game" });
    if (result.ok) onGone();
  };
  const leave = async () => {
    // strings-ui.md has no title for a leave that fails, so the problem's own title stands.
    const result = await run(() => getApi().leaveTable(game.id));
    if (result.ok) onGone();
  };

  return (
    <>
      <DropdownMenu
        open={open}
        onOpenChange={(next) => void change(next)}
        align="end"
        trigger={
          <IconButton icon="more" label={`More actions for ${game.name}`} variant="ghost" size={size} />
        }
        items={
          mine
            ? [{ label: 'Delete game', icon: 'trash', danger: true, onSelect: () => setExit('delete') }]
            : [{ label: 'Leave game', icon: 'log-out', danger: true, onSelect: () => setExit('leave') }]
        }
      />
      <ConfirmDialog
        open={exit === 'delete'}
        onOpenChange={(next) => !next && setExit(null)}
        title="Delete this game?"
        description={
          game.lasting
            ? alone
              ? 'You lose the party, its progress in every adventure, your saves and your notes.'
              : 'Everyone loses the party, its progress in every adventure, the saves, messages and notes.'
            : alone
              ? `This deletes your game of ${game.name}, with its saves and notes.`
              : 'This deletes the game for everyone, with its saves, messages, and notes.'
        }
        confirmLabel="Delete game"
        tone="danger"
        onConfirm={remove}
      />
      <ConfirmDialog
        open={exit === 'leave'}
        onOpenChange={(next) => !next && setExit(null)}
        title="Leave this game?"
        description={plays ? 'Your characters stay in the party, and anyone can play them.' : undefined}
        confirmLabel="Leave game"
        tone="danger"
        onConfirm={leave}
      />
    </>
  );
}
