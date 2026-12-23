import type { Member } from '@bxvtt/shared/protocol';
import {
  getApi,
  hasSteppedAway,
  useAlone,
  useApiAction,
  useCompany,
  useMembers,
  useNoReferee,
  usePermissionContext,
  usePlayerView,
  useTableId,
  useTableUser,
  type CompanyEntry,
} from '@/app';
import { Button, DropdownMenu, Icon, IconButton, LinkButton, type MenuEntry } from '@/ui';
import { focusWhenSettled, memberRowButton } from '../sheet/focusAfter';
import styles from './friends.module.css';

/** Moves focus to the character's row, because the control that gave or took them goes. */
function focusRow(memberId: string): void {
  focusWhenSettled(() => memberRowButton(memberId));
}

/** Gives a player character to a person in the game, whose orders they follow from then on. */
function useGive(): {
  give: (character: Named, to: Pick<Member, 'user_id' | 'name'>) => void;
  busy: boolean;
} {
  const tableId = useTableId();
  const { run, pending } = useApiAction();
  return {
    give: (character, to) =>
      void run(() => getApi().setSeat(tableId, character.id, to.user_id), {
        errorTitle: `Couldn't give ${character.name} to ${to.name}`,
      }).then(({ ok }) => {
        if (ok) focusRow(character.id);
      }),
    busy: pending,
  };
}

type Named = Pick<CompanyEntry, 'id' | 'name'>;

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
  if (!noReferee || alone || away || me === null || !playable(person) || person.orderedBy !== null)
    return null;
  return {
    take: () =>
      void run(() => getApi().setSeat(tableId, person.id, me)).then(({ ok }) => {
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
 * The controls of a character's sheet for who plays them: **Play this character** when nobody does, and a menu that gives
 * the viewer's own character to a friend. A person alone and a table with a referee see neither.
 */
export function PlayerActions({ person }: { person: CompanyEntry }) {
  const noReferee = useNoReferee();
  const members = useMembers();
  const me = useTableUser()?.id ?? null;
  const take = useTake(person);
  const { give, busy } = useGive();
  if (!noReferee) return null;
  if (take !== null)
    return (
      <Button size="sm" variant="secondary" loading={take.busy} onClick={take.take}>
        Play this character
      </Button>
    );
  const friends = members.filter((member) => member.user_id !== me);
  if (friends.length === 0 || !person.yours || !playable(person)) return null;
  return (
    <DropdownMenu
      align="end"
      trigger={
        <IconButton
          icon="more"
          label={`More actions for ${person.name}`}
          variant="ghost"
          size="sm"
          disabled={busy}
        />
      }
      items={friends.map((friend): MenuEntry => ({
        label: `Give to ${friend.name}`,
        icon: 'user',
        onSelect: () => give(person, friend),
      }))}
    />
  );
}

/**
 * A line for each friend with no living character in the party, with the viewer's characters to give them. A viewer with
 * no character to give reads the line alone.
 */
export function FriendsWithoutCharacters() {
  const noReferee = useNoReferee();
  const members = useMembers();
  const company = useCompany();
  const me = useTableUser()?.id ?? null;
  const loaded = usePlayerView() !== null;
  const { give, busy } = useGive();
  if (!noReferee || !loaded) return null;
  const without = members.filter(
    (member) =>
      member.user_id !== me &&
      !company.some((person) => playable(person) && person.orderedBy?.user_id === member.user_id),
  );
  const mine = company.filter((person) => person.yours && playable(person));
  return without.map((friend) => (
    <section key={friend.user_id} className={styles.card} aria-label={friend.name}>
      <p className={styles.line}>{`${friend.name} has no character in the party.`}</p>
      {mine.length > 0 && (
        <DropdownMenu
          trigger={
            <Button size="sm" variant="secondary" loading={busy}>
              Give a character
            </Button>
          }
          items={mine.map((person): MenuEntry => ({
            label: person.name,
            onSelect: () => give(person, friend),
          }))}
        />
      )}
    </section>
  ));
}
