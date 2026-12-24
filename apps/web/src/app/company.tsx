/**
 * The people of the party: who they are, who gives their orders, and how every screen shows both. A party has player
 * characters, retainers whom they hire, and companions from the adventure.
 *
 * Every screen shows a person with the same signals. The ring of the token has the color of the player who gives the
 * orders, and a coin marks a retainer. {@link kindPhrase} says the same in words.
 *
 * ```tsx
 * const company = useCompany();
 * company.map((person) => (
 *   <li key={person.id}>
 *     <PersonToken id={person.id} person={person} size={32} />
 *     {person.name}, {levelClassLine(person.member ?? person.companion)}
 *     <OrdersMark id={person.id} person={person} />
 *   </li>
 * ));
 * ```
 */
import type { CompanionView, MemberView } from '@bxvtt/shared/bxapi';
import {
  marchingMembers,
  orderSeat,
  orderedBy,
  type AwayPerson,
  type MarchingView,
  type Member,
  type OrdersView,
  type RefereeState,
  type Seat,
} from '@bxvtt/shared/protocol';
import {
  classAndLevel,
  classCatalogName,
  classInLabel,
  classInSentence,
  classLabel,
  conditionLabel,
  possessive,
  withArticle,
} from '@bxvtt/shared/text';
import { useMemo, type RefObject } from 'react';
import { create } from 'zustand';
import { ConfirmDialog, PlayerChip, TokenPortrait, cx, type TokenSize, type TokenState } from '@/ui';
import { isDeserting } from './deserters';
import { memberClassName, tokenClass } from './display';
import {
  useAlone,
  useAwayPeople,
  useNoReferee,
  usePlayerView,
  useRefereeState,
  useSeats,
} from './table/hooks';
import { useTableStore } from './table/context';
import { YoursBadge } from './YoursBadge';
import styles from './company.module.css';

/**
 * The ring of a person whose orders no player gives: the referee orders them, their seat is empty, or they don't work
 * for the party yet. `PersonToken` uses it for the party. Pass it to `TokenPortrait` as `color` for anyone else, such
 * as a person for hire in town.
 */
export const REFEREE_RING = 'var(--palette-bone-400)';

interface PersonFacts {
  id: string;
  name: string;
  /**
   * The player character whose seat gives the orders, or `null` when only a referee gives them. With a seat and no
   * `orderedBy`, the seat is empty.
   */
  orderSeat: string | null;
  /** The person at the table who gives the orders, or `null` when only a referee does. */
  orderedBy: Member | null;
  /** Whether the viewer gives the orders from a seat. It's `false` for a referee who has no part in the seat. */
  yours: boolean;
  /** Whether the person in `orderedBy` is away from a game with no referee. */
  away?: boolean;
  /** The name of the player character a retainer works for, or `null` for anyone else. */
  employer: string | null;
  /** Whether the person is a retainer who deserts. */
  deserting: boolean;
  dead: boolean;
}

/** One person of the party whose sheet the players see. */
export interface CompanyMember extends PersonFacts {
  kind: 'player_character' | 'retainer' | 'companion';
  member: MemberView;
  companion: null;
}

/** A companion the referee controls. The entry has only what the party can observe: no level and no hit points. */
export interface ObservedCompanion extends PersonFacts {
  kind: 'companion';
  member: null;
  companion: CompanionView;
}

/** One person of the party. `member` is `null` for a companion the referee controls, and `companion` for the others. */
export type CompanyEntry = CompanyMember | ObservedCompanion;

/** The parts of a game state that say who is in the party and who gives their orders. */
export interface CompanyGame {
  view: MarchingView & OrdersView;
  seats: readonly Seat[];
}

/**
 * Lists the whole party in marching order, the dead and the referee's companions included.
 *
 * @param game - The player view and the seats.
 * @param members - The people at the table.
 * @param userId - The viewer.
 * @param away - The people who are away from a game with no referee.
 */
export function companyOf(
  { view, seats }: CompanyGame,
  members: readonly Member[],
  userId: string | null,
  away: readonly Pick<AwayPerson, 'user_id'>[] = [],
): CompanyEntry[] {
  const nameOf = (id: string) => view.party.find((member) => member.id === id)?.name ?? null;
  return marchingMembers(view).map((entry): CompanyEntry => {
    const { id, name } = entry.member ?? entry.companion;
    const user = orderedBy(view, seats, id);
    const orders = {
      id,
      name,
      orderSeat: orderSeat(view, id),
      orderedBy: members.find((member) => member.user_id === user) ?? null,
      yours: user !== null && user === userId,
      away: away.some((person) => person.user_id === user),
    };
    if (entry.member === null)
      return {
        ...orders,
        kind: 'companion',
        member: null,
        companion: entry.companion,
        employer: null,
        deserting: false,
        dead: entry.companion.dead,
      };
    const { member } = entry;
    return {
      ...orders,
      // A member from before osrlib 2.35.0 has no kind, and every member was a player character then.
      kind: member.kind ?? 'player_character',
      member,
      companion: null,
      employer: member.retainer ? nameOf(member.retainer.employer_id) : null,
      deserting: isDeserting(member, view.party),
      dead: member.conditions.includes('dead'),
    };
  });
}

const NOBODY: readonly CompanyEntry[] = [];
const NO_MEMBERS: readonly Member[] = [];

/**
 * The whole party in marching order, the dead and the referee's companions included. The list is empty in the lobby.
 * `useParty` has only the people whose sheets the players see.
 *
 * @param held - The view and the seats to read in place of the live ones, such as those the party panel holds while a
 *   round plays back. Leave it out for the live game.
 */
export function useCompany(held?: CompanyGame): readonly CompanyEntry[] {
  const liveView = usePlayerView();
  const liveSeats = useSeats();
  const members = useTableStore((s) => s.table?.members) ?? NO_MEMBERS;
  const userId = useTableStore((s) => s.user?.id ?? null);
  const away = useAwayPeople();
  const view = held?.view ?? liveView;
  const seats = held?.seats ?? liveSeats;
  return useMemo(
    () => (view === null ? NOBODY : companyOf({ view, seats }, members, userId, away)),
    [view, seats, members, userId, away],
  );
}

/** One person of the party from {@link useCompany}, or `null` for an ID that isn't in the party. */
export function usePerson(id: string | null | undefined): CompanyEntry | null {
  const company = useCompany();
  return useMemo(() => company.find((person) => person.id === id) ?? null, [company, id]);
}

/** The color of a person's ring: the color of the player who gives the orders, or {@link REFEREE_RING}. */
export function ringColor(person: CompanyEntry): string {
  return person.orderedBy?.color ?? REFEREE_RING;
}

function tokenState(person: CompanyEntry): TokenState {
  if (person.dead) return 'dead';
  return person.member !== null && person.member.current_hp <= 0 ? 'unconscious' : 'normal';
}

export interface PersonTokenProps {
  /** The party member's ID, such as `character-0003`. */
  id: string;
  /**
   * The person's entry, when you have it. A list that reads `useCompany` already has one, and a screen that holds an
   * older view must pass the entry from that view. Without it, the token finds the person in the live game.
   */
  person?: CompanyEntry;
  size?: TokenSize;
  /** Defaults to the state from the person's conditions and hit points. */
  state?: TokenState;
  selected?: boolean;
  /** Pass `false` to leave a retainer's coin off, such as where a hit point bar covers its place. */
  coin?: boolean;
  className?: string;
}

/**
 * A person's token: their class, a ring in the color of the player who gives the orders, and a coin on a retainer.
 *
 * It's hidden from a screen reader, so put the name beside it and say the kind in words with {@link kindPhrase} or
 * {@link rowDescription}. It draws nothing for an ID that isn't in the party. For someone who left or hasn't joined,
 * use `TokenPortrait`.
 */
export function PersonToken({
  id,
  person,
  size = 40,
  state,
  selected = false,
  coin = true,
  className,
}: PersonTokenProps) {
  const live = usePerson(id);
  const shown = person ?? live;
  if (shown === null) return null;
  return (
    <TokenPortrait
      name={shown.name}
      characterClass={tokenClass((shown.member ?? shown.companion).class_id)}
      color={ringColor(shown)}
      size={size}
      state={state ?? tokenState(shown)}
      selected={selected}
      hired={coin && shown.kind === 'retainer'}
      showInitials={false}
      decorative
      {...(className === undefined ? {} : { className })}
    />
  );
}

export interface OrdersMarkProps {
  /** The party member's ID. */
  id: string;
  /** The person's entry, when you have it, as in {@link PersonTokenProps}. */
  person?: CompanyEntry;
  className?: string;
}

/**
 * Who gives a person's orders, for the end of a row or under a name: the **Yours** badge, the player's avatar and name,
 * **Empty seat**, or **Referee**. In a game with no referee, the viewer's own rows say **You**, a friend who is away has an
 * **Away** badge, and a character whose player left says **No player**. It draws nothing for someone who deserts, because their **Deserting** badge says it.
 */
export function OrdersMark({ id, person, className }: OrdersMarkProps) {
  const live = usePerson(id);
  const alone = useAlone();
  const noReferee = useNoReferee();
  const shown = person ?? live;
  // Alone, everyone's orders come from one person, so a mark would tell nothing apart.
  if (shown === null || shown.deserting || alone) return null;
  if (shown.yours)
    return (
      <span className={cx(styles.orders, className)}>
        <YoursBadge />
      </span>
    );
  if (shown.orderedBy !== null)
    return (
      <PlayerChip
        name={shown.orderedBy.name}
        color={shown.orderedBy.color}
        {...(shown.away === true ? { away: 'Away' } : {})}
        {...(className === undefined ? {} : { className })}
      />
    );
  return (
    <span className={cx(styles.nobody, className)}>
      {noReferee ? 'No player' : shown.orderSeat === null ? 'Referee' : 'Empty seat'}
    </span>
  );
}

/**
 * Whom a person came with, to follow the class: `Wren's retainer` or `companion`. It's `null` for a player character.
 * Use `capitalizeFirst` where the phrase stands alone, such as in a tooltip.
 */
export function kindPhrase(person: Pick<CompanyEntry, 'kind' | 'employer'>): string | null {
  if (person.kind === 'player_character') return null;
  if (person.kind === 'companion') return 'companion';
  return person.employer === null ? 'retainer' : `${possessive(person.employer)} retainer`;
}

function ordersPhrase(person: CompanyEntry, noReferee: boolean): string {
  if (person.deserting) return 'deserting';
  if (person.yours) return noReferee ? 'you' : 'yours';
  if (person.orderedBy !== null)
    return person.away === true ? `${person.orderedBy.name}, away` : person.orderedBy.name;
  if (noReferee) return 'no player';
  return person.orderSeat === null ? 'referee' : 'empty seat';
}

/**
 * What a screen reader says about a party row after the name: "yours, level 1 fighter, Wren's retainer, 4 of 7 hit
 * points, armour class 5, poisoned. Opens the character sheet." A companion the referee controls has no hit points and
 * no armour class.
 *
 * @param person - The person.
 * @param options - `newLevel` adds "new level" after the class. `notes` go after the conditions, such as a light the
 *   person carries. Write each as it reads inside a sentence. `secretHp` is the hit points of a companion whom the
 *   referee controls, for a referee with the lens on. `alone` leaves out whose orders the person follows, for a reader
 *   who has the game to themselves. `noReferee` words whose orders the person follows for a game with no referee.
 */
export function rowDescription(
  person: CompanyEntry,
  {
    newLevel = false,
    notes = [],
    secretHp = null,
    alone = false,
    noReferee = false,
  }: {
    newLevel?: boolean;
    notes?: readonly string[];
    secretHp?: { current: number; max: number } | null;
    alone?: boolean;
    noReferee?: boolean;
  } = {},
): string {
  const { member } = person;
  const shown = member ?? person.companion;
  const kind = kindPhrase(person);
  const conditions = [...new Set(shown.conditions)].filter((condition) => condition !== 'dead');
  const details = [
    ...(alone && !person.deserting ? [] : [ordersPhrase(person, noReferee)]),
    classAndLevel(member?.level ?? 0, classInSentence(memberClassName(shown))),
    ...(newLevel ? ['new level'] : []),
    ...(kind === null ? [] : [kind]),
    ...(member === null
      ? secretHp === null
        ? []
        : [`${secretHp.current} of ${secretHp.max} hit points`]
      : [`${member.current_hp} of ${member.max_hp} hit points`, `armour class ${member.armour_class}`]),
    ...(person.dead ? ['dead'] : []),
    ...conditions.map((condition) => conditionLabel(condition).toLowerCase()),
    ...notes,
  ];
  return `${details.join(', ')}. Opens the character sheet.`;
}

/** The two classes of a disguised companion, as labels, such as `Fighter`. */
export interface Disguise {
  /** The class the players see. */
  shown: string;
  /** The true class. Show it only to a referee with the lens on. */
  truth: string;
}

/**
 * The disguise of a companion the referee controls, or `null` when the players see the companion's true class.
 *
 * @param companion - The companion's entry in the player view.
 * @param referee - The referee state, or `null` for a player and with the lens off.
 */
function disguiseOf(
  companion: CompanionView | undefined,
  referee: Pick<RefereeState, 'party'> | null,
): Disguise | null {
  if (companion === undefined || referee === null) return null;
  const truly = referee.party.members.find((member) => member.id === companion.id);
  if (truly === undefined || truly.class_id === companion.class_id) return null;
  const name = truly.custom_class?.name ?? classCatalogName(truly.class_id) ?? classLabel(truly.class_id);
  return { shown: memberClassName(companion), truth: classInLabel(name) };
}

/**
 * The disguise of a companion, for a referee with the lens on. It's `null` for a player, with the lens off, for a
 * companion whose true class the players see, and for one whose orders a player gives.
 */
export function useDisguise(memberId: string | null | undefined): Disguise | null {
  const referee = useRefereeState();
  const view = usePlayerView();
  return useMemo(
    () =>
      disguiseOf(
        view?.companions?.find((companion) => companion.id === memberId),
        referee,
      ),
    [view, referee, memberId],
  );
}

/**
 * Whether a companion is disguised, for a referee with the lens on: the class the players see isn't the true one.
 *
 * Ask with {@link RevealClassDialog} before you send `grant_control`, `set_retainer`, or `make_player_character` for
 * someone who is. Each of them shows the players the true class.
 *
 * @returns A function that takes a party member's ID. It always returns `false` for a player and with the lens off.
 */
export function useIsDisguised(): (memberId: string) => boolean {
  const referee = useRefereeState();
  const view = usePlayerView();
  return useMemo(() => {
    const disguised = new Set(
      (view?.companions ?? [])
        .filter((companion) => disguiseOf(companion, referee) !== null)
        .map((companion) => companion.id),
    );
    return (memberId: string) => disguised.has(memberId);
  }, [view, referee]);
}

/**
 * What the players learn when a disguise ends. Every dialog that asks the referee before it does says this.
 *
 * @param name - The companion's name.
 * @param disguise - From {@link useDisguise}.
 */
export function revealSentence(name: string, disguise: Disguise): string {
  const truth = withArticle(classInSentence(disguise.truth));
  const shown = withArticle(classInSentence(disguise.shown));
  return `The players will see that ${name} is ${truth}, not ${shown}.`;
}

export interface RevealClassDialogProps {
  /** The disguised companion. */
  memberId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Sends the command that shows the class. While a promise is pending, the button shows a spinner. */
  onConfirm: () => void | Promise<void>;
  /** Takes focus on close when the element that opened the dialog has left the page. */
  returnFocus?: RefObject<HTMLElement | null>;
}

/**
 * Asks the referee before the players learn a companion's true class. It draws nothing
 * for someone who isn't disguised, so check {@link useIsDisguised} first and send the command at once when it's false.
 */
export function RevealClassDialog({
  memberId,
  open,
  onOpenChange,
  onConfirm,
  returnFocus,
}: RevealClassDialogProps) {
  const person = usePerson(memberId);
  const disguise = useDisguise(memberId);
  if (person === null || disguise === null) return null;
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Show ${possessive(person.name)} true class?`}
      description={revealSentence(person.name, disguise)}
      confirmLabel="Show class"
      tone="danger"
      onConfirm={onConfirm}
      {...(returnFocus === undefined ? {} : { returnFocus })}
    />
  );
}

export interface RefereePersonState {
  /** The person the referee panel should open, with the request's count, or `null` when nobody asks. */
  request: { memberId: string; count: number } | null;
  /** Asks the referee panel to open a retainer or a companion. */
  show: (memberId: string) => void;
  /** Marks the request done, once the panel has focused the person. */
  done: () => void;
}

/**
 * A request to open the referee panel at one retainer or companion, such as from the **Referee panel** button on a
 * companion's sheet. Offer it only with the lens on, because the panel shows only then.
 *
 * The play screen turns the dock to the referee panel, and the panel turns to its Act tab, opens the person's item, moves
 * focus to it, and calls `done`.
 */
export const useRefereePerson = create<RefereePersonState>()((set) => ({
  request: null,
  show: (memberId) => set((state) => ({ request: { memberId, count: (state.request?.count ?? 0) + 1 } })),
  done: () => set({ request: null }),
}));
