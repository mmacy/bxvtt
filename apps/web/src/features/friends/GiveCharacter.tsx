import type { Member } from '@bxvtt/shared/protocol';
import { describeRejectionsText, possessive } from '@bxvtt/shared/text';
import { useState, type ReactNode } from 'react';
import {
  hasSteppedAway,
  useAlone,
  useApiAction,
  useCanSend,
  useCompany,
  useGame,
  useGameMode,
  useGiveOrder,
  useIsReferee,
  useMembers,
  useNoReferee,
  usePermissionContext,
  usePlayerView,
  useSeats,
  useSendCommand,
  useShownGame,
  useTableId,
  useTableUi,
  useTableUser,
  useTextContext,
  type CompanyEntry,
} from '@/app';
import { Button, ConfirmDialog, DropdownMenu, Icon, IconButton, LinkButton, type MenuEntry } from '@/ui';
import { focusWhenSettled, marchingOrderHeading, memberRowButton } from '../sheet/focusAfter';
import styles from './friends.module.css';

/** Moves focus to the character's row, because the control that gave or took them goes. */
function focusRow(memberId: string): void {
  focusWhenSettled(() => memberRowButton(memberId));
}

type Named = Pick<CompanyEntry, 'id' | 'name'>;
type Friend = Pick<Member, 'user_id' | 'name'>;

/** Asks before a character goes to a friend, who gives their orders from then on. */
export function GiveDialog({
  character,
  friend,
  onGive,
  onClose,
}: {
  /** The character's name. */
  character: string;
  /** The friend's name. */
  friend: string;
  onGive: () => Promise<void>;
  onClose: () => void;
}) {
  return (
    <ConfirmDialog
      open
      onOpenChange={(next) => !next && onClose()}
      title={`Give ${character} to ${friend}?`}
      description={`${friend} gives ${possessive(character)} orders from then on.`}
      confirmLabel={`Give ${character}`}
      onConfirm={onGive}
    />
  );
}

/**
 * Gives a player character to a person in the game, once the viewer has confirmed it. Render `dialog` where it stays on
 * the page after the character has a new player.
 */
function useGive(): { ask: (character: Named, to: Friend) => void; dialog: ReactNode } {
  const tableId = useTableId();
  const { run } = useApiAction();
  const order = useGiveOrder();
  const [gift, setGift] = useState<{ character: Named; to: Friend } | null>(null);
  const give = async (character: Named, to: Friend) => {
    const { ok } = await run(() => order((api) => api.setSeat(tableId, character.id, to.user_id)), {
      errorTitle: `Couldn't give ${character.name} to ${to.name}`,
    });
    if (ok) focusRow(character.id);
  };
  return {
    ask: (character, to) => setGift({ character, to }),
    dialog: gift !== null && (
      <GiveDialog
        character={gift.character.name}
        friend={gift.to.name}
        onGive={() => give(gift.character, gift.to)}
        onClose={() => setGift(null)}
      />
    ),
  };
}

/** Whether a person in the party is a living player character, which someone can play. */
function playable(person: CompanyEntry): boolean {
  return person.kind === 'player_character' && !person.dead;
}

/**
 * Takes a character that nobody plays, or `null` when the viewer can't: the character has a player or is dead, the viewer
 * has the game to themselves, or they stepped away.
 */
function useTake(person: CompanyEntry): { take: () => void; busy: boolean } | null {
  const tableId = useTableId();
  const me = useTableUser()?.id ?? null;
  const noReferee = useNoReferee();
  const alone = useAlone();
  const away = hasSteppedAway(usePermissionContext());
  const { run, pending } = useApiAction();
  const order = useGiveOrder();
  if (!noReferee || alone || away || me === null || !playable(person) || person.orderedBy !== null)
    return null;
  return {
    take: () =>
      void run(() => order((api) => api.setSeat(tableId, person.id, me))).then(({ ok }) => {
        if (ok) focusRow(person.id);
      }),
    busy: pending,
  };
}

/** Under a character that nobody plays, in the party panel: the link that makes the viewer their player. */
export function PlayThisMarker({ person }: { person: CompanyEntry }) {
  const take = useTake(person);
  if (take === null) return null;
  return (
    <LinkButton
      tone="inline"
      className={styles.marker}
      disabled={take.busy}
      aria-label={`Play this character, ${person.name}`}
      onClick={take.take}
    >
      <Icon name="user" size={12} />
      Play this character
    </LinkButton>
  );
}

/**
 * The menu entry that leaves a member in town, or `null` where the viewer can't: outside a town, and for a member whom
 * another person plays. The game's reason disables it, such as the last player character standing.
 */
function useLeaveInTown(person: CompanyEntry, ask: () => void): MenuEntry | null {
  const ctx = useTextContext();
  const allowed = useCanSend('leave_behind', person.id).allowed;
  const rejections = usePlayerView()?.town_leave_behind_rejections?.[person.id];
  if (!allowed || rejections === undefined) return null;
  const reason =
    rejections.length === 0
      ? undefined
      : describeRejectionsText(rejections.slice(0, 1), ctx, { command: 'leave_behind' });
  return {
    label: 'Leave in town',
    icon: 'log-out',
    disabled: reason !== undefined,
    disabledReason: reason,
    onSelect: ask,
  };
}

/**
 * Asks before a member stays in town, and says what the party loses while they're there. A character whom a fallen party
 * leaves can't come back. The sheet closes after they leave.
 */
function LeaveInTownDialog({ person, onClose }: { person: Named; onClose: () => void }) {
  const view = usePlayerView();
  const onReturn = useGame()?.ruleset?.xp_award_timing === 'on_return';
  const { name } = person;
  const town = view?.town_name || 'town';
  const fallen = view?.party_fallen === true;
  const description = fallen
    ? `${name} leaves the party for good.`
    : [
        `${name} keeps everything except items the adventure still needs.`,
        ...(view?.expedition_open === true && onReturn
          ? [
              `If the expedition ends before ${name} returns, they get no XP from it and their treasure earns none.`,
            ]
          : []),
      ].join(' ');
  const closeSheet = useTableUi((s) => s.closeCharacterSheet);
  const { send } = useSendCommand();
  return (
    <ConfirmDialog
      open
      onOpenChange={(next) => !next && onClose()}
      title={`Leave ${name} in ${town}?`}
      description={description}
      confirmLabel="Leave in town"
      tone={fallen ? 'danger' : 'primary'}
      onConfirm={async () => {
        const result = await send({ command_type: 'leave_behind', character_id: person.id });
        if (result.status !== 'accepted') return;
        closeSheet();
        focusWhenSettled(marchingOrderHeading);
      }}
    />
  );
}

/**
 * **Leave in town** in a sheet's header, for a referee in town. It shows for everyone whom the game can leave there, a
 * retainer or a companion who is turned to stone included.
 */
export function RefereeLeaveInTown({ person }: { person: CompanyEntry }) {
  const noReferee = useNoReferee();
  const referee = useIsReferee();
  const mode = useGameMode();
  const ctx = useTextContext();
  const permission = useCanSend('leave_behind', person.id);
  const rejections = usePlayerView()?.town_leave_behind_rejections?.[person.id];
  const [asking, setAsking] = useState(false);
  if (noReferee || !referee || mode !== 'town' || rejections === undefined) return null;
  const reason =
    permission.reason ??
    (rejections.length === 0
      ? null
      : describeRejectionsText(rejections.slice(0, 1), ctx, { command: 'leave_behind' }));
  return (
    <>
      <Button
        size="sm"
        variant="secondary"
        disabled={reason !== null}
        disabledReason={reason}
        onClick={() => setAsking(true)}
      >
        Leave in town
      </Button>
      {asking && <LeaveInTownDialog person={person} onClose={() => setAsking(false)} />}
    </>
  );
}

/**
 * The controls of a character's sheet for who plays them: **Play this character** when nobody does, and a menu that gives
 * the viewer's own character to a friend and leaves a member in town. A table with a referee has neither.
 */
export function PlayerActions({ person }: { person: CompanyEntry }) {
  const noReferee = useNoReferee();
  const members = useMembers();
  const me = useTableUser()?.id ?? null;
  const take = useTake(person);
  const { ask, dialog } = useGive();
  const [leaving, setLeaving] = useState(false);
  const leave = useLeaveInTown(person, () => setLeaving(true));
  if (!noReferee) return null;
  const friends = person.yours && playable(person) ? members.filter((member) => member.user_id !== me) : [];
  const items = friends.map((friend): MenuEntry => ({
    label: `Give to ${friend.name}`,
    icon: 'user',
    onSelect: () => ask(person, friend),
  }));
  if (leave !== null) items.push(leave);
  return (
    <>
      {take !== null && (
        <Button size="sm" variant="secondary" loading={take.busy} onClick={take.take}>
          Play this character
        </Button>
      )}
      {items.length > 0 && (
        <DropdownMenu
          align="end"
          trigger={
            <IconButton icon="more" label={`More actions for ${person.name}`} variant="ghost" size="sm" />
          }
          items={items}
        />
      )}
      {dialog}
      {leaving && <LeaveInTownDialog person={person} onClose={() => setLeaving(false)} />}
    </>
  );
}

/**
 * A line for each friend with no living character in the party, with the viewer's characters to give them. A viewer with
 * no character to give reads the line alone. While the board plays a round, the line waits for the board to show a death.
 */
export function FriendsWithoutCharacters() {
  const noReferee = useNoReferee();
  const members = useMembers();
  const { view } = useShownGame();
  const seats = useSeats();
  const company = useCompany(view === null ? undefined : { view, seats });
  const me = useTableUser()?.id ?? null;
  const { ask, dialog } = useGive();
  if (!noReferee || view === null) return null;
  const without = members.filter(
    (member) =>
      member.user_id !== me &&
      !company.some((person) => playable(person) && person.orderedBy?.user_id === member.user_id),
  );
  const mine = company.filter((person) => person.yours && playable(person));
  const lost = (userId: string) =>
    company.some((person) => person.dead && person.orderedBy?.user_id === userId);
  const lines = without.map((friend) => (
    <section key={friend.user_id} className={styles.card} aria-label={friend.name}>
      <p
        className={styles.line}
      >{`${friend.name} has no ${lost(friend.user_id) ? 'living ' : ''}character in the party.`}</p>
      {mine.length > 0 && (
        <DropdownMenu
          trigger={
            <Button size="sm" variant="secondary">
              Give a character
            </Button>
          }
          items={mine.map((person): MenuEntry => ({
            label: person.name,
            onSelect: () => ask(person, friend),
          }))}
        />
      )}
    </section>
  ));
  return (
    <>
      {lines}
      {dialog}
    </>
  );
}
