import type { MemberView } from '@bxvtt/shared/bxapi';
import {
  capitalizeFirst,
  classAndLevel,
  classInSentence,
  conditionLabel,
  possessive,
} from '@bxvtt/shared/text';
import {
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import {
  OrdersMark,
  useAlone,
  useMySeats,
  useNoReferee,
  PersonToken,
  isEndedMode,
  kindPhrase,
  levelClassLine,
  lightTimeLeft,
  memberClassName,
  rowDescription,
  useCanSend,
  useShownGame,
  useCompany,
  useGame,
  useGameMode,
  useLegalCommand,
  usePartyLight,
  usePartyLocation,
  useSeats,
  useSendCommand,
  useShownMode,
  useTableUi,
  useTextContext,
  type CompanyEntry,
  type MemberLight,
} from '@/app';
import {
  AcShield,
  Badge,
  Button,
  ConditionChip,
  DropdownMenu,
  EmptyState,
  HpBar,
  LinkButton,
  SectionLabel,
  Select,
  Icon,
  IconButton,
  Spinner,
  Tooltip,
  cx,
} from '@/ui';
import { FriendsWithoutCharacters, PlayThisMarker } from '@/features/friends';
import { PartySupplies } from '@/features/table/Supplies';
import { isOverloaded } from '../town/overload';
import { effectsBesideConditions, uniqueConditions } from './model';
import { effectName, effectRemaining } from './actions';
import { DeprivedPill } from './DeprivedPill';
import { deprivedGroups } from './deprivation';
import { MarchingWidth } from './MarchingWidth';
import { AddCharacter } from './AddCharacter';
import { InTown, useOwnInTown } from './InTown';
import { NewCharacter, NoCharacterCard, useNeedsCharacter } from './NewCharacter';
import { ChooseClassDialog, useClassChoice } from './ChooseClass';
import { useNewLevels } from './newLevel';
import { PromoteDialog, promoteLabel, useOfferedPromotions } from './Promote';
import { conditionTone } from './SheetSections';
import { WaitingToJoin } from './WaitingToJoin';
import { useWaking, type WakePair, type Waking } from './wake';
import styles from './party.module.css';

/**
 * Moves one entry of a list to another index.
 *
 * @param ids - The list.
 * @param from - The index of the entry to move.
 * @param to - The index it ends up at.
 */
export function moveTo<T>(ids: readonly T[], from: number, to: number): T[] {
  const next = [...ids];
  if (from < 0 || from >= next.length || to < 0 || to >= next.length) return next;
  const [entry] = next.splice(from, 1);
  if (entry !== undefined) next.splice(to, 0, entry);
  return next;
}

/** The living in the order they have, and then the dead, who have no place in the marching order. */
function livingFirst(people: readonly CompanyEntry[]): CompanyEntry[] {
  return [...people].sort((a, b) => Number(a.dead) - Number(b.dead));
}

/** With more people than this, every row is compact and each one's place is a list to choose from. */
const FULL_ROWS = 8;

/** The effects behind the view's `exhausted` and `fatigued`. */
const TIRED_KINDS = ['exhausted', 'fatigue'];

/**
 * The party tab of the dock: everyone in the party at a glance, companions included. The living have their places in the
 * marching order, and the dead follow with none. Select a person to open their sheet.
 */
export function PartyPanel() {
  const shownMode = useShownMode();
  const location = usePartyLocation();
  // While the board plays a round, the panel shows each member at the beat on screen, so nobody shows dead before the
  // blow that kills them lands.
  const { view, referee, states: memberStates } = useShownGame();
  const seats = useSeats();
  const company = useCompany(view === null ? undefined : { view, seats });
  const party = useMemo(() => view?.party ?? [], [view]);
  // The players never see a companion's hit points while the referee controls them, and a referee with the lens on does.
  // Turning the lens off hides them at once, also while a round plays back.
  const secretHp = (id: string): { current: number; max: number } | null => {
    const truly = referee?.party.members.find((member) => member.id === id);
    if (truly === undefined) return null;
    const state = memberStates?.[id];
    return state ? { current: state.hp, max: state.maxHp } : { current: truly.current_hp, max: truly.max_hp };
  };
  const ended = isEndedMode(shownMode);
  const showLight = location?.kind === 'dungeon' && !ended;
  // The map's toolbar states the party's light. Each row shows the light its member carries, in a dungeon.
  const light = usePartyLight();
  const inTown = location?.kind === 'town' && !ended;
  /** A living caster with nothing memorized and spells bxapi would let them prepare. */
  const unprepared = (member: MemberView) =>
    member.memorized_spells.length === 0 &&
    member.conditions.indexOf('dead') === -1 &&
    member.preparable_spells.length > 0;
  const noReferee = useNoReferee();
  const needsCharacter = useNeedsCharacter(useMySeats(), party);
  const ownInTown = useOwnInTown() && noReferee;
  const promotions = useOfferedPromotions();
  const classChoice = useClassChoice();
  const newLevel = useNewLevels();
  const openSheet = useTableUi((s) => s.openCharacterSheet);
  // A fight or a chase that still plays keeps the order as it was in it, so the button doesn't tell that it's over.
  const playsOut = useGameMode() !== shownMode;
  const reorderNow = useLegalCommand('reorder_party');
  const reorderLegal = playsOut ? null : reorderNow;
  const reorderPermission = useCanSend('reorder_party');
  const { send, pending } = useSendCommand();
  const waking = useWaking();
  const [editingChoice, setEditing] = useState(false);
  const [pendingOrder, setOrder] = useState<{ base: string; ids: string[] } | null>(null);
  const session = useGame()?.session_id;
  const [dragging, setDragging] = useState<string | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const [announcement, setAnnouncement] = useState('');

  // The dialogs outlive the markers that open them, which go once the choice is made.
  const [dialog, setDialog] = useState<{ kind: 'promote' | 'class'; memberId: string; open: boolean } | null>(
    null,
  );
  const closeDialog = (open: boolean) =>
    setDialog((current) => (current === null ? null : { ...current, open }));

  const partyKey = company.map((person) => person.id).join(' ');
  // A pending order applies only to the order it was made from. Once the order changes, the pending one is dropped, or
  // it would come back when someone else restores the order it was made from.
  if (pendingOrder !== null && pendingOrder.base !== partyKey) setOrder(null);
  const order = pendingOrder !== null && pendingOrder.base === partyKey ? pendingOrder.ids : null;
  const canReorder = reorderLegal !== null && reorderPermission.allowed;
  const editing = editingChoice && canReorder;

  const ordered = useMemo(() => {
    if (order === null) return livingFirst(company);
    const byId = new Map(company.map((m) => [m.id, m]));
    return livingFirst(order.flatMap((id) => byId.get(id) ?? []));
  }, [company, order]);
  // The dead come after the living, so a living person's index is their place in the marching order.
  const places = ordered.filter((person) => !person.dead).length;
  const crowded = company.length > FULL_ROWS;
  // Someone who dies or leaves while a person drags their row has no place to take, so the drag is over. So is a drag that
  // began before a restored save.
  const [draggedIn, setDraggedIn] = useState(session);
  const restored = draggedIn !== session;
  if (restored) setDraggedIn(session);
  if (dragging !== null && (restored || !ordered.slice(0, places).some((person) => person.id === dragging))) {
    setDragging(null);
    setDropIndex(null);
  }

  // An arrow that takes someone to the first or the last place has nothing left to do, so focus goes to the other one.
  const list = useRef<HTMLOListElement>(null);
  const nextArrow = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (nextArrow.current === null) return;
    list.current?.querySelector<HTMLElement>(`[data-arrow="${nextArrow.current}"]`)?.focus();
    nextArrow.current = null;
  }, [ordered]);

  if (company.length === 0) {
    return (
      <div className={styles.panel}>
        <EmptyState icon="users" size="compact" title="No party" />
      </div>
    );
  }

  const commit = async (ids: string[], movedId: string, to: number) => {
    setOrder({ base: partyKey, ids });
    const name = company.find((m) => m.id === movedId)?.name ?? 'The character';
    // A screen reader hears the same words again only when they come back.
    setAnnouncement('');
    const sent = await send({ command_type: 'reorder_party', order: ids });
    // When someone else's order came first, or the game refused this one, nobody moved.
    if (sent.status === 'accepted')
      setAnnouncement(`${name} moves to place ${to + 1} in the marching order.`);
    // An accepted order is in the game by now, and a refused one never will be.
    setOrder((current) => (current?.ids === ids ? null : current));
  };

  const move = (from: number, to: number) => {
    const member = ordered[from];
    if (!member || from === to || to < 0 || to >= places || pending) return;
    void commit(
      moveTo(
        ordered.map((m) => m.id),
        from,
        to,
      ),
      member.id,
      to,
    );
  };

  /** Moves someone one place, or ignores the press while a move is on its way, so the arrow keeps the focus. */
  const step = (event: MouseEvent, index: number, by: 1 | -1) => {
    const member = ordered[index];
    const to = index + by;
    if (member === undefined || pending) return;
    if (event.currentTarget === document.activeElement) {
      if (to === 0) nextArrow.current = `${member.id} back`;
      else if (to === places - 1) nextArrow.current = `${member.id} forward`;
    }
    move(index, to);
  };

  const onHandleKey = (event: KeyboardEvent, index: number) => {
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      move(index, index - 1);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      move(index, index + 1);
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      move(index, event.key === 'Home' ? 0 : places - 1);
    }
  };

  const onDragStart = (event: DragEvent, id: string) => {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', id);
    setDragging(id);
  };
  const onDrop = (event: DragEvent, index: number) => {
    event.preventDefault();
    const from = ordered.findIndex((m) => m.id === dragging);
    setDragging(null);
    setDropIndex(null);
    if (from !== -1 && from !== index) move(from, index);
  };

  const deprived = deprivedGroups(view?.deprivation ?? {}, company);
  // bxapi's `fatigued` and `exhausted` are true when any member is, such as when the others joined later. The head's badge
  // stands for a row's own only when every living member has the state.
  const everyone = (kind: string) => {
    const living = party.filter((member) => !member.conditions.includes('dead'));
    return living.every((member) =>
      view?.effects.some((effect) => effect.character_id === member.id && effect.kind === kind),
    );
  };
  const partyStates = TIRED_KINDS.filter(everyone);
  // A living member the engine gives a rate of 0 can't move, and the party moves at its slowest member's rate.
  const cantMove = !ended && party.some(isOverloaded);

  return (
    <div className={styles.panel}>
      <PartySupplies />
      {!ended && (view?.fatigued || view?.exhausted || deprived.length > 0 || cantMove) && (
        <section className={styles.partyState} aria-label="Party conditions">
          {(view?.fatigued || view?.exhausted || deprived.length > 0 || cantMove) && (
            <div className={styles.stateRow}>
              {view?.exhausted && (
                <Badge tone="danger" icon="warning">
                  Exhausted
                </Badge>
              )}
              {view?.fatigued && (
                <Badge tone="warning" icon="hourglass">
                  Fatigued
                </Badge>
              )}
              {cantMove && (
                <Badge tone="danger" icon="warning">
                  Can&apos;t move
                </Badge>
              )}
              {deprived.map((group) => (
                <DeprivedPill key={group.state} group={group} />
              ))}
            </div>
          )}
        </section>
      )}

      {ownInTown && <InTown own />}
      {noReferee && shownMode !== null && !ended && needsCharacter && (
        <NoCharacterCard mode={shownMode} second={ownInTown} />
      )}
      {!ended && <FriendsWithoutCharacters />}
      <WaitingToJoin
        party={party}
        mode={shownMode}
        onPlayAs={(memberId) => setDialog({ kind: 'promote', memberId, open: true })}
      />

      <SectionLabel
        actions={
          reorderLegal !== null ? (
            <Button
              size="sm"
              variant={editing ? 'secondary' : 'ghost'}
              icon={editing ? 'check' : 'sort'}
              disabled={!reorderPermission.allowed || (places < 2 && !editing)}
              disabledReason={
                !reorderPermission.allowed
                  ? reorderPermission.reason
                  : places === 0
                    ? 'Everyone in the party is dead.'
                    : `${ordered[0]?.name ?? 'This character'} is the only one in the marching order.`
              }
              onClick={() => setEditing((e) => !e)}
            >
              {editing ? 'Done' : 'Change order'}
            </Button>
          ) : undefined
        }
      >
        <span data-marching-order-heading="">Marching order</span>
      </SectionLabel>
      <MarchingWidth />
      {editing && <p className={styles.hint}>Drag a member, or press ↑ or ↓ on its grip.</p>}

      <ol ref={list} className={styles.list} aria-label="Marching order">
        {ordered.map((person, index) => {
          const { member } = person;
          const promotion = promotions.get(person.id);
          const handle = (
            <Tooltip content={`Move ${person.name}`} describe={false}>
              <button
                type="button"
                className={styles.handle}
                aria-label={`${person.name}, place ${index + 1} of ${places}. Press the up or down arrow to move.`}
                onKeyDown={(event) => onHandleKey(event, index)}
              >
                <Icon name="grip" size={16} />
              </button>
            </Tooltip>
          );
          const arrows = (
            <>
              <IconButton
                icon="arrow-up"
                label={`Move ${person.name} forward`}
                size="sm"
                variant="ghost"
                data-arrow={`${person.id} forward`}
                disabled={index === 0}
                disabledReason={
                  index === 0 ? `${person.name} is already first in the marching order.` : undefined
                }
                onClick={(event) => step(event, index, -1)}
              />
              <IconButton
                icon="arrow-down"
                label={`Move ${person.name} back`}
                size="sm"
                variant="ghost"
                data-arrow={`${person.id} back`}
                disabled={index === places - 1}
                disabledReason={
                  index === places - 1 ? `${person.name} is already last in the marching order.` : undefined
                }
                onClick={(event) => step(event, index, 1)}
              />
            </>
          );
          return (
            <li
              key={person.id}
              className={cx(
                styles.item,
                dragging === person.id && styles.dragging,
                dropIndex === index && dragging !== person.id && styles.dropTarget,
              )}
              draggable={editing && !person.dead}
              onDragStart={(event) => onDragStart(event, person.id)}
              onDragOver={(event) => {
                if (dragging === null || person.dead) return;
                event.preventDefault();
                setDropIndex(index);
              }}
              onDragLeave={() => setDropIndex(null)}
              onDrop={(event) => onDrop(event, index)}
              onDragEnd={() => {
                setDragging(null);
                setDropIndex(null);
              }}
            >
              {editing && !crowded && (
                <div className={styles.reorder}>
                  {!person.dead && handle}
                  {!person.dead && arrows}
                </div>
              )}
              <div className={styles.rowStack}>
                <PersonRow
                  person={person}
                  place={person.dead ? null : index + 1}
                  ordering={
                    editing && crowded
                      ? {
                          handle: person.dead ? null : handle,
                          arrows: person.dead ? null : arrows,
                          places,
                          moving: pending,
                          onPlace: (place) => move(index, place - 1),
                        }
                      : null
                  }
                  compact={crowded || person.kind !== 'player_character'}
                  secretHp={member === null ? secretHp(person.id) : null}
                  newLevel={member !== null && newLevel(member)}
                  light={showLight ? (light.lights.find((l) => l.memberId === person.id) ?? null) : null}
                  effects={(view?.effects ?? []).filter(
                    (e) => e.character_id === person.id && e.kind !== 'light',
                  )}
                  partyStates={partyStates}
                  onOpen={() => openSheet(person.id)}
                />
                {person.deserting && (
                  <span className={styles.badgeLine} aria-hidden="true">
                    <Badge tone="danger" icon="footprints">
                      Deserting
                    </Badge>
                  </span>
                )}
                {promotion !== undefined && (
                  <LinkButton
                    tone="inline"
                    className={styles.spellMarker}
                    onClick={() => setDialog({ kind: 'promote', memberId: person.id, open: true })}
                    aria-label={promotion.forViewer ? undefined : `Promote ${person.name}`}
                  >
                    <Icon name="user" size={12} />
                    {promoteLabel(promotion)}
                  </LinkButton>
                )}
                {classChoice(person.id).length > 0 && (
                  <LinkButton
                    tone="inline"
                    className={styles.spellMarker}
                    onClick={() => setDialog({ kind: 'class', memberId: person.id, open: true })}
                    aria-label={`Choose a class for ${person.name}`}
                  >
                    <Icon name="plus" size={12} />
                    Choose a class
                  </LinkButton>
                )}
                {member !== null && inTown && unprepared(member) && (
                  <LinkButton
                    tone="quiet"
                    className={styles.spellMarker}
                    onClick={() => openSheet(member.id, 'spells')}
                    aria-label={`No spells memorized for ${member.name}`}
                  >
                    <Icon name="spell" size={12} />
                    No spells memorized
                  </LinkButton>
                )}
                {member !== null && !ended && isOverloaded(member) && (
                  <LinkButton
                    tone="quiet"
                    className={styles.spellMarker}
                    onClick={() => openSheet(member.id, 'inventory')}
                    aria-label={`${member.name} is overloaded`}
                  >
                    <Icon name="warning" size={12} />
                    Overloaded
                  </LinkButton>
                )}
                <PlayThisMarker person={person} />
                {member !== null && <WakeMarker member={member} waking={waking} />}
              </div>
            </li>
          );
        })}
      </ol>
      {!ownInTown && <InTown />}
      {!noReferee && shownMode !== null && <AddCharacter mode={shownMode} />}
      {noReferee && shownMode === 'town' && !needsCharacter && <NewCharacter />}
      {dialog?.kind === 'promote' && (
        <PromoteDialog
          key={dialog.memberId}
          memberId={dialog.memberId}
          open={dialog.open}
          onOpenChange={closeDialog}
        />
      )}
      {dialog?.kind === 'class' && (
        <ChooseClassDialog
          key={dialog.memberId}
          memberId={dialog.memberId}
          open={dialog.open}
          onOpenChange={closeDialog}
        />
      )}
      <div className="visually-hidden" aria-live="polite">
        {announcement}
      </div>
    </div>
  );
}

/**
 * Wakes a sleeping member. One member who can wake them sends at once, and several open a menu of who does. It shows
 * only while bxapi accepts a waking, so a sleep nobody here can end has no button.
 */
function WakeMarker({ member, waking }: { member: MemberView; waking: Waking }) {
  const wakers = waking.pairs.filter((pair) => pair.sleeper.id === member.id);
  const busy = waking.waking === member.id;
  const [only] = wakers;
  if (only === undefined) return null;
  const label = (
    <>
      {busy ? <Spinner size={12} label="" /> : <Icon name="hand" size={12} />}
      Wake {member.name}
    </>
  );
  if (wakers.length === 1)
    return (
      <LinkButton
        tone="quiet"
        className={styles.spellMarker}
        disabled={busy}
        onClick={() => void waking.wake(only)}
      >
        {label}
      </LinkButton>
    );
  return (
    <DropdownMenu
      trigger={
        <LinkButton tone="quiet" className={styles.spellMarker} disabled={busy}>
          {label}
        </LinkButton>
      }
      items={[
        { type: 'label', label: `Who wakes ${member.name}` },
        ...wakers.map((pair: WakePair) => ({
          label: pair.waker.name,
          onSelect: () => void waking.wake(pair),
        })),
      ]}
    />
  );
}

interface PersonRowProps {
  person: CompanyEntry;
  /** The person's place in the marching order, or `null` for the dead, who have none. */
  place: number | null;
  /** The controls that move someone in a crowded party, on the row's own line, or `null` to show the place alone. */
  ordering: {
    handle: ReactNode;
    arrows: ReactNode;
    /** How many places the list of places offers. */
    places: number;
    /** Whether a new order is on its way. */
    moving: boolean;
    onPlace: (place: number) => void;
  } | null;
  /** Whether the row takes two lines, with the hit points beside the class. */
  compact: boolean;
  /** For a referee with the lens on, the hit points of a companion whose hit points the players don't see. */
  secretHp: { current: number; max: number } | null;
  /** The light the person carries, when one burns. */
  light: MemberLight | null;
  effects: Array<{ kind: string; label?: string; remaining_rounds: number | null }>;
  /** The effects that every living member has, which the panel's head shows once. */
  partyStates: readonly string[];
  /** Whether the viewer sees the person's "New level" badge. */
  newLevel: boolean;
  onOpen: () => void;
}

/** A member's light on their own row, where the name is already shown: "Torch, about 6 turns left". */
function lightRowText(light: MemberLight): string {
  const left = lightTimeLeft(light.remainingRounds);
  const noun = light.noun.charAt(0).toUpperCase() + light.noun.slice(1);
  return left ? `${noun}, ${left} left` : noun;
}

/**
 * Whose a retainer is, or that someone is a companion, and then their class: "Wren's fighter, level 1". The row cuts the
 * line off at its end, so the level goes first. A normal human's class is on the token and in the tooltip.
 */
function followerLine(person: CompanyEntry): string {
  const shown = person.member ?? person.companion;
  const kind = capitalizeFirst(kindPhrase(person) ?? '');
  if (shown.class_id === 'normal_human') return kind;
  const name = classInSentence(memberClassName(shown));
  const level = person.member === null || person.member.level === 0 ? '' : `, level ${person.member.level}`;
  return `${person.employer === null ? `${kind}, ${name}` : `${possessive(person.employer)} ${name}`}${level}`;
}

/** The tooltip of a retainer's or a companion's row: "Wren's retainer, level 1 fighter". */
function wholeLine(person: CompanyEntry): string {
  const name = classInSentence(memberClassName(person.member ?? person.companion));
  return `${capitalizeFirst(kindPhrase(person) ?? '')}, ${classAndLevel(person.member?.level ?? 0, name)}`;
}

function PersonRow({
  person,
  place,
  ordering,
  compact,
  secretHp,
  light,
  effects: listed,
  partyStates,
  newLevel,
  onOpen,
}: PersonRowProps) {
  const ctx = useTextContext();
  const alone = useAlone();
  const noReferee = useNoReferee();
  const { member, dead } = person;
  const shown = member ?? person.companion;
  const follower = person.kind !== 'player_character';
  // The panel's head says once that the party is tired, and nothing but death matters on a dead character.
  const conditions = dead ? [] : uniqueConditions(shown.conditions).filter((c) => !partyStates.includes(c));
  const effects = dead
    ? []
    : effectsBesideConditions(listed, shown.conditions).filter((e) => !partyStates.includes(e.kind));
  const detailId = useId();
  const hp = member === null ? secretHp : { current: member.current_hp, max: member.max_hp };
  // The controls that move someone leave no room for the bar or the shield.
  const hpBar =
    hp !== null &&
    (ordering === null ? (
      <HpBar current={hp.current} max={hp.max} size="sm" label={`${person.name}'s hit points`} />
    ) : (
      <span className={styles.hpNumbers}>{`${hp.current} / ${hp.max}`}</span>
    ));
  const badge = newLevel && <Badge tone="gold">New level</Badge>;
  const nameButton = (
    <button
      type="button"
      className={cx(styles.name, styles.nameButton)}
      data-member-id={person.id}
      onClick={onOpen}
      aria-describedby={detailId}
    >
      {person.name}
    </button>
  );
  // Only the name is inside the button, so its accessible name is exactly the text it shows. The button's
  // hit area stretches over the whole row, and the rest of the row reaches screen readers as its description.
  return (
    <>
      <span id={detailId} className="visually-hidden">
        {rowDescription(person, {
          newLevel,
          secretHp,
          alone,
          noReferee,
          notes: [
            ...(light ? [lightRowText(light).toLowerCase()] : []),
            ...effects.map((e) => (e.label ? e.label : effectName(e, ctx).toLowerCase())),
          ],
        })}
      </span>
      <div
        className={cx(
          styles.row,
          compact && styles.compactRow,
          ordering !== null && styles.orderingRow,
          dead && styles.deadRow,
        )}
      >
        {ordering?.handle}
        {ordering === null ? (
          <span className={styles.rank} aria-hidden="true">
            {place}
          </span>
        ) : place === null ? (
          <span className={styles.noPlace} />
        ) : (
          <Select
            size="sm"
            className={styles.place}
            aria-label={`${possessive(person.name)} place in the marching order`}
            value={String(place)}
            loading={ordering.moving}
            onValueChange={(value) => ordering.onPlace(Number(value))}
            options={Array.from({ length: ordering.places }, (_, i) => ({
              value: String(i + 1),
              label: String(i + 1),
            }))}
          />
        )}
        <span className={styles.token}>
          <PersonToken id={person.id} person={person} size={compact ? 32 : 40} />
        </span>
        <span className={styles.body}>
          <span className={styles.topLine}>
            {follower ? (
              <Tooltip content={wholeLine(person)} describe={false}>
                {nameButton}
              </Tooltip>
            ) : (
              nameButton
            )}
            <span className={styles.orders} aria-hidden="true">
              <OrdersMark id={person.id} person={person} />
            </span>
          </span>
          {compact ? (
            <span className={cx(styles.compactLine, hpBar !== false && styles.withHp)} aria-hidden="true">
              <span className={styles.shortMeta}>
                {follower ? followerLine(person) : levelClassLine(shown)}
              </span>
              {hpBar}
            </span>
          ) : (
            <span className={styles.meta} aria-hidden="true">
              {levelClassLine(shown)}
              {badge}
            </span>
          )}
          {light && (
            <span className={styles.lightLine} aria-hidden="true">
              <Icon name="torch" size={12} className={styles.lit} />
              {lightRowText(light)}
            </span>
          )}
          {!compact && (
            <span className={styles.hpLine} aria-hidden="true">
              {hpBar}
            </span>
          )}
          {(conditions.length > 0 || dead || effects.length > 0 || (compact && newLevel)) && (
            <span className={styles.chips} aria-hidden="true">
              {compact && badge}
              {dead && <ConditionChip label="Dead" tone="harm" icon="skull" />}
              {conditions.map((c) => (
                <ConditionChip key={c} label={conditionLabel(c)} tone={conditionTone(c)} />
              ))}
              {effects.map((e, i) => (
                <ConditionChip
                  key={`${e.kind}-${i}`}
                  label={effectName(e, ctx)}
                  tone="magic"
                  duration={effectRemaining(e.remaining_rounds)}
                />
              ))}
            </span>
          )}
        </span>
        {ordering === null ? (
          <span className={styles.ac} aria-hidden="true">
            {member !== null && <AcShield value={member.armour_class} size="sm" />}
          </span>
        ) : (
          <span className={styles.arrows}>{ordering.arrows}</span>
        )}
      </div>
    </>
  );
}
