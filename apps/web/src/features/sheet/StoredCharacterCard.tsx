import { classLabel } from '@bxvtt/shared/text';
import { useState, type ReactNode } from 'react';
import { YoursBadge, getApi, tokenClass, useApiAction, useMyCharacters, useStoredCharacter } from '@/app';
import {
  Banner,
  Button,
  Card,
  ConfirmDialog,
  Drawer,
  IconButton,
  Skeleton,
  TokenPortrait,
  Tooltip,
  toast,
} from '@/ui';
import { RuleLinksContext } from './RuleLink';
import { StoredSheet } from './StoredSheet';
import sheetStyles from './sheet.module.css';
import styles from './StoredCharacterCard.module.css';

export interface StoredCharacterCardProps {
  /** The stored character's ID (`chr_...`). Load the full character with `useStoredCharacter(characterId)`. */
  characterId: string;
  /** What the roster or the character list already knows, to show before anything loads. */
  summary: { name: string; class_id: string; level: number };
  /** The player who owns the character, shown on roster cards. `yours` shows the **Yours** badge in the name's place. */
  owner?: { name: string; color: string; yours?: boolean } | null;
  /**
   * In a game with no referee, who plays the character: a `PlayerChip`, "No player", or `null` for a person alone. It
   * goes in the place of the owner's name, and it gives the card the words of such a game.
   */
  player?: ReactNode;
  /** Whether the character's sheet is open, for a card whose menu opens it too. Pass it with `onSheetOpen`. */
  sheetOpen?: boolean;
  onSheetOpen?: (open: boolean) => void;
  /** Controls the lobby puts on the card, such as reorder and remove buttons. */
  actions?: ReactNode;
  /**
   * A line under the level and class, such as the referee's mark on a character built under other rules. It sits
   * in the text column, so it never squeezes the name on a narrow screen.
   */
  status?: ReactNode;
}

/** A stored character in the lobby: on the roster, or in the user's list of characters to add. */
export function StoredCharacterCard({
  characterId,
  summary,
  owner,
  player,
  sheetOpen,
  onSheetOpen,
  actions,
  status,
}: StoredCharacterCardProps) {
  const [openHere, setOpenHere] = useState(false);
  const open = sheetOpen ?? openHere;
  const setOpen = onSheetOpen ?? setOpenHere;
  const inGame = player !== undefined;
  return (
    <Card padding="sm" className={styles.card}>
      <TokenPortrait
        name={summary.name}
        characterClass={tokenClass(summary.class_id)}
        color={owner?.color}
        size={40}
        decorative
      />
      <div className={styles.text}>
        <Tooltip content="Open the character sheet">
          <button type="button" className={styles.nameButton} onClick={() => setOpen(true)}>
            <span className={styles.name}>{summary.name}</span>
          </button>
        </Tooltip>
        <p className={styles.meta}>
          <span>
            Level {summary.level} {classLabel(summary.class_id)}
            {player || (owner && !inGame) ? <span className="visually-hidden-inline">,</span> : null}
          </span>
          {inGame ? (
            player
          ) : owner?.yours ? (
            <span className={styles.owner}>
              <YoursBadge />
            </span>
          ) : owner ? (
            <span className={styles.owner}>
              <span className="visually-hidden-inline">played by </span>
              {owner.name}
            </span>
          ) : null}
        </p>
        {status && <div className={styles.status}>{status}</div>}
      </div>
      <div className={styles.actions}>{actions}</div>
      <StoredSheetDrawer
        characterId={open ? characterId : null}
        name={summary.name}
        color={owner?.color}
        inGame={inGame}
        onClose={() => setOpen(false)}
      />
    </Card>
  );
}

interface DrawerProps {
  characterId: string | null;
  name: string;
  color?: string;
  /** Whether the card is in a game with no referee. */
  inGame: boolean;
  onClose: () => void;
}

/**
 * Deletes one of the user's stored characters after they confirm, then refreshes the list of their characters.
 *
 * @param characterId - The `chr_` ID of a character the user owns.
 * @param name - The character's name, for the dialog and the toast.
 * @param onDeleted - Called after the character is gone.
 * @param inGame - Whether the character is in a game with no referee.
 * @returns `remove` to run on confirm, and `dialogProps` to spread on a `ConfirmDialog`.
 */
function useDeleteCharacter(
  characterId: string | null,
  name: string,
  onDeleted?: () => void,
  inGame = false,
) {
  const { refresh } = useMyCharacters();
  const { run } = useApiAction();
  const remove = async () => {
    if (characterId === null) return;
    const result = await run(() => getApi().deleteCharacter(characterId), {
      errorTitle: `Couldn't delete ${name}`,
    });
    if (result.ok) {
      toast.success(`Deleted ${name}`, { description: 'Removed from every party.' });
      await refresh();
      onDeleted?.();
    }
  };
  return {
    title: `Delete ${name}?`,
    description: inGame
      ? `This permanently deletes ${name} and takes them out of every game that hasn't begun. A game that has begun keeps its copy.`
      : `This permanently deletes ${name} and removes them from all lobby parties. Saved games keep their copy.`,
    confirmLabel: 'Delete character',
    tone: 'danger' as const,
    onConfirm: remove,
  };
}

/** Props for {@link DeleteCharacterButton}. */
export interface DeleteCharacterButtonProps {
  /** The `chr_` ID of a character the user owns. */
  characterId: string;
  /** The character's name. */
  name: string;
}

/** A trash button that deletes one of the user's characters after they confirm. Put it in a card's actions. */
export function DeleteCharacterButton({ characterId, name }: DeleteCharacterButtonProps) {
  const dialog = useDeleteCharacter(characterId, name);
  return (
    <ConfirmDialog
      {...dialog}
      trigger={<IconButton icon="trash" label={`Delete ${name}`} variant="ghost" size="sm" />}
    />
  );
}

/** A stored character's sheet in a drawer, with delete for its owner. */
function StoredSheetDrawer({ characterId, name, color, inGame, onClose }: DrawerProps) {
  const { data, loading, error } = useStoredCharacter(characterId);
  const mine = useMyCharacters();
  const [confirming, setConfirming] = useState(false);
  const owned = characterId !== null && (mine.items ?? []).some((c) => c.id === characterId);
  const deleteDialog = useDeleteCharacter(characterId, name, onClose, inGame);

  return (
    <Drawer
      open={characterId !== null}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={name}
      description="Character sheet"
      hideTitle
      width="min(700px, 96vw)"
      flush
      footer={
        owned ? (
          <div className={sheetStyles.storedFooter}>
            <span className={sheetStyles.note}>Characters only change during an active game.</span>
            <Button variant="danger" icon="trash" size="sm" onClick={() => setConfirming(true)}>
              Delete character
            </Button>
          </div>
        ) : undefined
      }
    >
      <div className={sheetStyles.sheetScroll}>
        {loading && <Skeleton shape="block" height={480} />}
        {error && (
          <Banner
            tone="warning"
            title={error.code === 'not_found' && !inGame ? "You can't open this sheet" : error.title}
          >
            {error.code === 'not_found' && !inGame
              ? "Only the character's owner or the table's referee can view this sheet."
              : error.detail}
          </Banner>
        )}
        {data && (
          // The lobby and the home page render the compendium, so names on a stored sheet open it.
          <RuleLinksContext.Provider value={true}>
            <StoredSheet character={data} color={color} />
          </RuleLinksContext.Provider>
        )}
      </div>
      <ConfirmDialog {...deleteDialog} open={confirming} onOpenChange={setConfirming} />
    </Drawer>
  );
}
