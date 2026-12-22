import type { MemberView, PlayerView } from '@bxvtt/shared/bxapi';
import { classLevelLabel, conditionLabel, possessive } from '@bxvtt/shared/text';
import { useId, useMemo, useState, type DragEvent, type KeyboardEvent } from 'react';
import {
  OrdersMark,
  PersonToken,
  kindPhrase,
  levelClassLine,
  lightTimeLeft,
  memberClassName,
  rowDescription,
  shortClassLine,
  useCanSend,
  useCombatStage,
  useCompany,
  useLegalCommand,
  usePartyLight,
  usePartyLocation,
  usePlayerView,
  useRefereeState,
  useSeats,
  useSendCommand,
  useShownMode,
  useTableUi,
  useTextContext,
  type CompanyEntry,
  type MemberLight,
  type PlaybackMemberState,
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
import { PartySupplies } from '@/features/table/Supplies';
import { isOverloaded } from '../town/overload';
import { effectsBesideConditions, uniqueConditions } from './model';
import { effectLabel, effectRemaining } from './actions';
import { MarchingWidth } from './MarchingWidth';
import { AddCharacter } from './AddCharacter';
import { ChooseClassDialog, useClassChoice } from './ChooseClass';
import { useNewLevels } from './newLevel';
import { PromoteDialog, promoteLabel, usePromotions } from './Promote';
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

/** With more people than this, every row is compact and each one's place is a list to choose from. */
const FULL_ROWS = 8;

/**
 * The player view with everyone as the board shows them at a beat of a round that plays back.
 *
 * @param view - The view from before the round.
 * @param states - The state of each member at the beat, or `null` when the board publishes none.
 */
function viewAtBeat(
  view: PlayerView | null,
  states: Record<string, PlaybackMemberState> | null,
): PlayerView | null {
  if (view === null || states === null) return view;
  return {
    ...view,
    party: view.party.map((member) => {
      const state = states[member.id];
      return state
        ? { ...member, current_hp: state.hp, max_hp: state.maxHp, conditions: state.conditions }
        : member;
    }),
    companions: (view.companions ?? []).map((companion) => {
      const state = states[companion.id];
      return state ? { ...companion, conditions: state.conditions, dead: state.dead } : companion;
    }),
  };
}

/**
 * The party tab of the dock: everyone in the party at a glance, in marching order, companions included. Select a person
 * to open their sheet.
 */
export function PartyPanel() {
  const liveView = usePlayerView();
  const liveReferee = useRefereeState();
  const playing = useCombatStage((st) => st.playing);
  const shownMode = useShownMode();
  const location = usePartyLocation();
  // While combat plays a round back, the panel keeps the state from before the round, so nobody shows dead
  // before the blow that kills them lands on the board.
  const [held, setHeld] = useState({ view: liveView, referee: liveReferee });
  if (!playing && (held.view !== liveView || held.referee !== liveReferee)) {
    setHeld({ view: liveView, referee: liveReferee });
  }
  // During playback, the board publishes each member's state at the beat it shows, and the panel follows it.
  const memberStates = useCombatStage((st) => st.memberStates);
  const heldView = playing ? held.view : liveView;
  const view = useMemo(() => viewAtBeat(heldView, memberStates), [heldView, memberStates]);
  const seats = useSeats();
  const company = useCompany(view === null ? undefined : { view, seats });
  const party = useMemo(() => view?.party ?? [], [view]);
  // The players never see a companion's hit points while the referee controls them, and a referee with the lens on does.
  // Turning the lens off hides them at once, also while a round plays back.
  const referee = playing && liveReferee !== null ? held.referee : liveReferee;
  const secretHp = (id: string): { current: number; max: number } | null => {
    const truly = referee?.party.members.find((member) => member.id === id);
    if (truly === undefined) return null;
    const state = memberStates?.[id];
    return state ? { current: state.hp, max: state.maxHp } : { current: truly.current_hp, max: truly.max_hp };
  };
  const ended = shownMode === 'game_over' || shownMode === 'victory';
  const showLight = location?.kind === 'dungeon' && !ended;
  // The map's toolbar states the party's light. Each row shows the light its member carries, in a dungeon.
  const light = usePartyLight();
  const inTown = location?.kind === 'town' && !ended;
  /** A living caster with nothing memorized and spells bxapi would let them prepare. */
  const unprepared = (member: MemberView) =>
    member.memorized_spells.length === 0 &&
    member.conditions.indexOf('dead') === -1 &&
    member.preparable_spells.length > 0;
  const promotions = usePromotions();
  const classChoice = useClassChoice();
  const newLevel = useNewLevels();
  const openSheet = useTableUi((s) => s.openCharacterSheet);
  const reorderLegal = useLegalCommand('reorder_party');
  const reorderPermission = useCanSend('reorder_party');
  const { send, pending } = useSendCommand();
  const waking = useWaking();
  const [editingChoice, setEditing] = useState(false);
  const [pendingOrder, setOrder] = useState<{ base: string; ids: string[] } | null>(null);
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
    if (order === null) return company;
    const byId = new Map(company.map((m) => [m.id, m]));
    return order.flatMap((id) => {
      const m = byId.get(id);
      return m ? [m] : [];
    });
  }, [company, order]);
  const crowded = company.length > FULL_ROWS;

  if (company.length === 0) {
    return (
      <div className={styles.panel}>
        <EmptyState
          icon="users"
          size="compact"
          title="No party yet"
          description="The party appears when the game starts."
        />
      </div>
    );
  }

  const commit = async (ids: string[], movedId: string, to: number) => {
    setOrder({ base: partyKey, ids });
    const name = company.find((m) => m.id === movedId)?.name ?? 'The character';
    setAnnouncement(`${name} moves to place ${to + 1} in the marching order.`);
    await send({ command_type: 'reorder_party', order: ids });
    // An accepted order is in the game by now, and a refused one never will be.
    setOrder((current) => (current?.ids === ids ? null : current));
  };

  const move = (from: number, to: number) => {
    const member = ordered[from];
    if (!member || from === to || to < 0 || to >= ordered.length || pending) return;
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

  const onHandleKey = (event: KeyboardEvent, index: number) => {
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      move(index, index - 1);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      move(index, index + 1);
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      move(index, event.key === 'Home' ? 0 : ordered.length - 1);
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

  const nameOf = (id: string) => company.find((m) => m.id === id)?.name ?? 'Someone';
  const deprived = Object.entries(view?.deprivation ?? {});
  // A living member the engine gives a rate of 0 can't move, and the party moves at its slowest member's rate.
  const cantMove = !ended && party.some(isOverloaded);

  return (
    <div className={styles.panel}>
      <PartySupplies />
      {(view?.fatigued || view?.exhausted || deprived.length > 0 || cantMove) && (
        <section className={styles.partyState} aria-label="Party conditions">
          {(view?.fatigued || view?.exhausted || deprived.length > 0 || cantMove) && (
            <div className={styles.stateRow}>
              {view?.exhausted ? (
                <Badge tone="danger" icon="warning">
                  Exhausted
                </Badge>
              ) : view?.fatigued ? (
                <Badge tone="warning" icon="hourglass">
                  Fatigued: rest a turn
                </Badge>
              ) : null}
              {cantMove && (
                <Badge tone="danger" icon="warning">
                  Can&apos;t move
                </Badge>
              )}
              {deprived.map(([id, d]) => (
                <Badge key={id} tone="warning">
                  {nameOf(id)}: {(d.food_days ?? 0) > 0 ? `${d.food_days} days without food` : ''}
                  {(d.food_days ?? 0) > 0 && (d.water_days ?? 0) > 0 ? ', ' : ''}
                  {(d.water_days ?? 0) > 0 ? `${d.water_days} days without water` : ''}
                </Badge>
              ))}
            </div>
          )}
        </section>
      )}

      <WaitingToJoin party={party} mode={shownMode} />

      <SectionLabel
        actions={
          reorderLegal !== null ? (
            <Button
              size="sm"
              variant={editing ? 'secondary' : 'ghost'}
              icon={editing ? 'check' : 'sort'}
              disabled={!reorderPermission.allowed || (ordered.length < 2 && !editing)}
              disabledReason={
                reorderPermission.allowed
                  ? `${ordered[0]?.name ?? 'This character'} is the only one in the marching order.`
                  : reorderPermission.reason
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
      {editing && (
        <p className={styles.hint}>
          Drag a character, or focus a handle and press the Up or Down arrow key. The front rank leads the
          party.
        </p>
      )}

      <ol className={styles.list} aria-label="Marching order">
        {ordered.map((person, index) => {
          const { member } = person;
          const promotion = promotions.get(person.id);
          return (
            <li
              key={person.id}
              className={cx(
                styles.item,
                dragging === person.id && styles.dragging,
                dropIndex === index && dragging !== person.id && styles.dropTarget,
              )}
              draggable={editing}
              onDragStart={(event) => onDragStart(event, person.id)}
              onDragOver={(event) => {
                if (dragging === null) return;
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
              {editing && (
                <div className={styles.reorder}>
                  <Tooltip
                    content={`Drag ${person.name} to a new place in the marching order`}
                    describe={false}
                  >
                    <button
                      type="button"
                      className={styles.handle}
                      aria-label={`${person.name}, place ${index + 1} of ${ordered.length}. Press the up or down arrow to move.`}
                      onKeyDown={(event) => onHandleKey(event, index)}
                    >
                      <Icon name="grip" size={16} />
                    </button>
                  </Tooltip>
                  <IconButton
                    icon="arrow-up"
                    label={`Move ${person.name} forward`}
                    size="sm"
                    variant="ghost"
                    disabled={index === 0 || pending}
                    disabledReason={
                      index === 0 ? `${person.name} is already first in the marching order.` : undefined
                    }
                    onClick={() => move(index, index - 1)}
                  />
                  <IconButton
                    icon="arrow-down"
                    label={`Move ${person.name} back`}
                    size="sm"
                    variant="ghost"
                    disabled={index === ordered.length - 1 || pending}
                    disabledReason={
                      index === ordered.length - 1
                        ? `${person.name} is already last in the marching order.`
                        : undefined
                    }
                    onClick={() => move(index, index + 1)}
                  />
                </div>
              )}
              <div className={styles.rowStack}>
                <PersonRow
                  person={person}
                  rank={index + 1}
                  places={editing && crowded ? ordered.length : null}
                  moving={pending}
                  onPlace={(place) => move(index, place - 1)}
                  compact={crowded || person.kind !== 'player_character'}
                  secretHp={member === null ? secretHp(person.id) : null}
                  newLevel={member !== null && newLevel(member)}
                  light={showLight ? (light.lights.find((l) => l.memberId === person.id) ?? null) : null}
                  effects={(view?.effects ?? []).filter(
                    (e) => e.character_id === person.id && e.kind !== 'light',
                  )}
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
                    tone="quiet"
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
                    tone="quiet"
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
                    tooltip="Open the Spells tab to prepare spells"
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
                    tooltip="Open the inventory to lighten the load"
                    onClick={() => openSheet(member.id, 'inventory')}
                    aria-label={`${member.name} is overloaded`}
                  >
                    <Icon name="warning" size={12} />
                    Overloaded
                  </LinkButton>
                )}
                {member !== null && <WakeMarker member={member} waking={waking} />}
              </div>
            </li>
          );
        })}
      </ol>
      {shownMode !== null && <AddCharacter mode={shownMode} />}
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
  rank: number;
  /** How many places the row's list of places offers, or `null` to show the rank alone. */
  places: number | null;
  /** Whether a new order is on its way. */
  moving: boolean;
  onPlace: (place: number) => void;
  /** Whether the row takes two lines, with the hit points beside the class. */
  compact: boolean;
  /** For a referee with the lens on, the hit points of a companion whose hit points the players don't see. */
  secretHp: { current: number; max: number } | null;
  /** The light the person carries, when one burns. */
  light: MemberLight | null;
  effects: Array<{ kind: string; remaining_rounds: number | null }>;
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

/** The class of a retainer or a companion and whose they are, short enough to share a line with the hit points. */
function followerLine(person: CompanyEntry): string {
  const whose = person.employer === null ? kindPhrase(person) : possessive(person.employer);
  return `${shortClassLine(person.member ?? person.companion)}, ${whose ?? ''}`;
}

/** The whole of a line that the row can cut short: "Level 1 Fighter, Wren's retainer". */
function wholeLine(person: CompanyEntry): string {
  const shown = person.member ?? person.companion;
  return `${classLevelLabel(person.member?.level ?? 0, memberClassName(shown))}, ${kindPhrase(person) ?? ''}`;
}

function PersonRow({
  person,
  rank,
  places,
  moving,
  onPlace,
  compact,
  secretHp,
  light,
  effects: listed,
  newLevel,
  onOpen,
}: PersonRowProps) {
  const ctx = useTextContext();
  const { member, dead } = person;
  const shown = member ?? person.companion;
  const follower = person.kind !== 'player_character';
  const conditions = uniqueConditions(shown.conditions).filter((c) => c !== 'dead');
  const effects = effectsBesideConditions(listed, conditions);
  const detailId = useId();
  const hp = member === null ? secretHp : { current: member.current_hp, max: member.max_hp };
  const hpBar = hp !== null && (
    <HpBar current={hp.current} max={hp.max} size="sm" label={`${person.name}'s hit points`} />
  );
  const badge = newLevel && <Badge tone="gold">New level</Badge>;
  // Only the name is inside the button, so its accessible name is exactly the text it shows. The button's
  // hit area stretches over the whole row, and the rest of the row reaches screen readers as its description.
  return (
    <>
      <span id={detailId} className="visually-hidden">
        {rowDescription(person, {
          newLevel,
          notes: [
            ...(light ? [lightRowText(light).toLowerCase()] : []),
            ...effects.map((e) => effectLabel(e.kind, ctx).toLowerCase()),
          ],
        })}
      </span>
      <div className={cx(styles.row, compact && styles.compactRow, dead && styles.deadRow)}>
        {places === null ? (
          <span className={styles.rank} aria-hidden="true">
            {rank}
          </span>
        ) : (
          <Select
            size="sm"
            className={styles.place}
            aria-label={`${possessive(person.name)} place in the marching order`}
            value={String(rank)}
            loading={moving}
            onValueChange={(value) => onPlace(Number(value))}
            options={Array.from({ length: places }, (_, i) => ({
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
            <Tooltip content={follower ? wholeLine(person) : 'Open the character sheet'} describe={false}>
              <button
                type="button"
                className={cx(styles.name, styles.nameButton)}
                data-member-id={person.id}
                onClick={onOpen}
                aria-describedby={detailId}
              >
                {person.name}
              </button>
            </Tooltip>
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
                  label={effectLabel(e.kind, ctx)}
                  tone="magic"
                  duration={effectRemaining(e.remaining_rounds)}
                />
              ))}
            </span>
          )}
        </span>
        <span className={styles.ac} aria-hidden="true">
          {member !== null && <AcShield value={member.armour_class} size="sm" />}
        </span>
      </div>
    </>
  );
}
