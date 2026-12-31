/**
 * The things where the party stands, each as a row with its action: stairs, the way back to town, passages, treasure,
 * dropped goods, doors, known traps, and features, after the calm groups that the party left there. The room in the page
 * column and the scene panel on a phone list the same rows.
 */
import type { PileView, TransitionView } from '@bxvtt/shared/bxapi';
import { capitalizeFirst, directionLabel, doorStateLabel } from '@bxvtt/shared/text';
import { useId, type ReactNode, type Ref } from 'react';
import {
  cachesNotEmptied,
  calmGroups,
  featuresToUse,
  pileContentsLine,
  rolledTreasureNumbers,
  treasureRowText,
  useCanSend,
  useLegalCommand,
  useNoReferee,
  usePlaceNews,
  usePlayerTextContext,
  type Here,
  type HereFeature,
  type Permission,
} from '@/app';
import { levelKey } from '@/map';
import {
  Badge,
  Button,
  DropdownMenu,
  Icon,
  IconButton,
  type BadgeTone,
  type IconName,
  type MenuEntry,
} from '@/ui';
import {
  cacheMoreEntries,
  cacheSnippet,
  doorEntries,
  doorLoreText,
  doorsHere,
  guardedReason,
  openTrapsHere,
  stairsHere,
  takeLabel,
  transitionAction,
  transitionDescription,
  wayOutHere,
  type ActionContext,
  type WayOutAct,
} from './actions';
import { CalmGroups } from './CalmGroups';
import type { RowFit } from './columnFit';
import { useSummaryPicksUp, useActionContext, useSessionDoors } from './hooks';
import { doorLoreKey } from './levels';
import { useFocusFallsToMap } from './mapFocus';
import { wayOutName } from './route';
import { ThingUses } from './ThingUses';
import { useMoveParty } from './useMoveParty';
import styles from './explore.module.css';

type KnownTrapState = 'found' | 'sprung' | 'removed';

/**
 * The badge for a trap the party knows about: beside a treasure, beside a door, or beside the room's name in the
 * header for a room trap.
 */
export function treasureTrapBadge(state: KnownTrapState): {
  label: string;
  tone: BadgeTone;
  icon?: IconName;
} {
  switch (state) {
    case 'found':
      return { label: 'Trapped', tone: 'warning', icon: 'trap' };
    case 'sprung':
      return { label: 'Trap sprung', tone: 'neutral' };
    case 'removed':
      return { label: 'Trap disarmed', tone: 'neutral' };
  }
}

/**
 * The accessible name of a treasure's More menu, which differs for each treasure when several lie here.
 *
 * @param cache - The treasure.
 * @param count - How many treasures here have a More menu.
 * @param numbers - The rolled treasures' numbers, from `rolledTreasureNumbers`.
 */
export function treasureMoreLabel(
  cache: Pick<HereFeature, 'id' | 'description'>,
  count: number,
  numbers: ReadonlyMap<string, number> = new Map(),
): string {
  if (count <= 1) return 'More for this treasure';
  const snippet = cacheSnippet(cache);
  return snippet === null ? `More for treasure ${numbers.get(cache.id) ?? 1}` : `More for ${snippet}`;
}

/** The mark on a thing that reads differently from the last time, or that wasn't there before. */
export function NewsBadge({ id }: { id: string }) {
  const news = usePlaceNews((s) => s.news);
  if (news === null) return null;
  if (news.added.includes(id)) return <Badge tone="accent">New</Badge>;
  return news.changed.includes(id) ? <Badge tone="accent">Changed</Badge> : null;
}

interface RowProps {
  icon: IconName;
  children: ReactNode;
  action?: ReactNode;
}

/** A row of a list of things, with its icon and what the party can do about it. */
export function Row({ icon, children, action }: RowProps) {
  return (
    <li className={styles.sceneRow}>
      <Icon name={icon} size={16} className={styles.sceneRowIcon} />
      <div className={styles.sceneRowText}>{children}</div>
      {action && <div className={styles.sceneRowAction}>{action}</div>}
    </li>
  );
}

/** One action as a button, or several as a menu. */
function Actions({ entries, label }: { entries: MenuEntry[]; label: string }) {
  const actionable = entries.filter((entry) => entry.type !== 'label' && entry.type !== 'separator');
  if (actionable.length === 0) return null;
  const [only] = actionable;
  if (actionable.length === 1 && only && (only.type === undefined || only.type === 'item')) {
    return (
      <Button
        size="sm"
        variant="secondary"
        disabled={only.disabled}
        disabledReason={only.disabledReason}
        onClick={() => only.onSelect?.()}
      >
        {only.label}
      </Button>
    );
  }
  return (
    <DropdownMenu
      align="end"
      items={entries}
      trigger={
        <Button size="sm" variant="secondary" iconEnd="chevron-down">
          {label}
        </Button>
      }
    />
  );
}

/** Whether `take_treasure` is legal now, and whether the viewer may send it. */
export interface TakeState {
  legal: boolean;
  permission: Permission;
}

/**
 * The dropped goods on the party's cell or hex: what lies there, from the pile's coins and contents, and the Pick up
 * button. Its visible label is short, and its accessible name says what it picks up.
 */
export function PileRow({ pile, take, run }: { pile: PileView; take: TakeState; run: ActionContext['run'] }) {
  const contentsId = useId();
  const text = usePlayerTextContext();
  const contents = pileContentsLine(pile, text);
  const action = take.legal ? (
    <Button
      size="sm"
      variant="secondary"
      data-treasure-act=""
      aria-label="Pick up dropped goods"
      aria-describedby={contents === '' ? undefined : contentsId}
      disabled={!take.permission.allowed}
      disabledReason={take.permission.reason}
      onClick={() => run({ command_type: 'take_treasure', feature_id: 'pile' })}
    >
      Pick up
    </Button>
  ) : undefined;
  return (
    <Row icon="coins" action={action}>
      <span>Dropped goods</span>
      {contents !== '' && (
        <span id={contentsId} className={styles.sceneSub}>
          {contents}
        </span>
      )}
    </Row>
  );
}

/**
 * One treasure where the party stands: its description, the trap the party knows about, and its actions. Take
 * is a button of its own, and the rest of the actions sit in the More menu. An emptied treasure stays on the list
 * with an "Emptied" badge and no actions. A treasure out of reach says to step closer while the party explores.
 */
function TreasureRow({
  cache,
  list,
  menus,
  here,
  take,
  ctx,
}: {
  cache: HereFeature;
  /** Every treasure on the list, for the rolled treasures' numbers. */
  list: readonly HereFeature[];
  /** How many treasures on the list have a More menu. */
  menus: number;
  here: Here;
  take: TakeState;
  ctx: ActionContext;
}) {
  const descriptionId = useId();
  const guardedId = useId();
  const text = treasureRowText(cache, list);
  if (cache.emptied) {
    return (
      <Row icon="chest">
        <span className={styles.sceneLine}>
          <span className={styles.sceneMuted}>{text}</span>
          <Badge tone="neutral">Emptied</Badge>
        </span>
      </Row>
    );
  }
  const badge = cache.trapState ? treasureTrapBadge(cache.trapState) : null;
  // The badge is the reason, so the button has no other.
  const guarded = guardedReason(ctx, cache) !== null;
  const more = cache.inReach ? cacheMoreEntries(ctx, cache) : [];
  const showTake = cache.inReach && take.legal;
  const action =
    showTake || more.length > 0 ? (
      <div className={styles.sceneRowButtons}>
        {showTake && (
          <Button
            size="sm"
            variant="secondary"
            data-treasure-act=""
            aria-describedby={descriptionId}
            disabled={guarded || !take.permission.allowed}
            disabledReason={guarded ? null : take.permission.reason}
            disabledBy={guarded ? guardedId : undefined}
            onClick={() => ctx.run({ command_type: 'take_treasure', feature_id: cache.id })}
          >
            {takeLabel(cache)}
          </Button>
        )}
        {more.length > 0 && (
          <DropdownMenu
            align="end"
            items={more}
            trigger={
              <IconButton
                icon="more"
                size="sm"
                variant="ghost"
                label={treasureMoreLabel(cache, menus, rolledTreasureNumbers(list))}
              />
            }
          />
        )}
      </div>
    ) : undefined;
  return (
    <Row icon="chest" action={action}>
      <span className={styles.sceneLine}>
        <span id={descriptionId}>{text}</span>
        <NewsBadge id={cache.id} />
        {cache.guarded && (
          <span id={guardedId}>
            <Badge tone="danger">Guarded</Badge>
          </span>
        )}
        {badge && (
          <Badge tone={badge.tone} icon={badge.icon}>
            {badge.label}
          </Badge>
        )}
      </span>
      {here.exploring && !cache.inReach && <span className={styles.sceneSub}>Step closer to reach it.</span>}
    </Row>
  );
}

/**
 * One feature where the party stands: its description, which the latest view states, and for a feature the party can
 * work, such as a lever, its uses. A feature the party can't reach from its square has no button, and says to step closer
 * while the party explores.
 */
function FeatureRow({
  feature,
  here,
  ctx,
  blocked,
}: {
  feature: HereFeature;
  here: Here;
  ctx: ActionContext;
  blocked: string | null;
}) {
  const descriptionId = useId();
  const usable = featuresToUse(here).some((candidate) => candidate.id === feature.id);
  const action = usable ? (
    <ThingUses
      ctx={ctx}
      thing={feature}
      blocked={blocked}
      describedBy={feature.description.trim() === '' ? undefined : descriptionId}
    />
  ) : undefined;
  const outOfReach = here.exploring && feature.uses.length > 0 && !usable;
  return (
    <Row
      icon={feature.kind === 'construction_trick' ? 'search' : feature.uses.length > 0 ? 'hand' : 'eye'}
      action={action}
    >
      <span className={styles.sceneLine}>
        <span id={descriptionId}>{feature.description}</span>
        <NewsBadge id={feature.id} />
      </span>
      {outOfReach && <span className={styles.sceneSub}>Step closer to reach it.</span>}
    </Row>
  );
}

/** What {@link ThingsList} lists, read once for the list and for the screen around it. */
export interface Things {
  here: Here;
  ctx: ActionContext;
  stairs: ReturnType<typeof stairsHere>;
  /** How the party can leave the dungeon from here now, or `null`. */
  exit: WayOutAct | null;
  passages: Array<TransitionView & { side: 'north' | 'east' | 'south' | 'west' }>;
  doors: ReturnType<typeof doorsHere>;
  openTraps: ReturnType<typeof openTrapsHere>;
  /** The treasures here that the party hasn't emptied. */
  openCaches: HereFeature[];
  /** The dropped goods here, or `null` for none, and while the summary of a fight offers them. */
  pile: Here['pile'];
  /** How many rows the list has. */
  rows: number;
  /** How many things are here. An emptied treasure and the room's trap don't count: the number is a cue to look. */
  count: number;
}

/** The things where the party stands, or `null` in town and before the game loads. */
export function useThings(): Things | null {
  const ctx = useActionContext();
  const noReferee = useNoReferee();
  const inSummary = useSummaryPicksUp();
  const here = ctx?.here ?? null;
  if (ctx === null || here === null) return null;
  const { view } = ctx;
  const stairs = stairsHere(here);
  // The way out shows while the player view says the party stands on it, as the action bar's key does.
  const exit = wayOutHere(ctx);
  const passages = here.transitions.filter(
    (transition): transition is Things['passages'][number] =>
      transition.kind === 'passage' &&
      (transition.side === 'north' ||
        transition.side === 'east' ||
        transition.side === 'south' ||
        transition.side === 'west'),
  );
  const pile = inSummary ? null : here.pile;
  const doors = doorsHere(view);
  // With no referee, the badge at the room's name says all there is to say of the room's own trap.
  const openTraps = openTrapsHere(view).filter((side) => !noReferee || side.trap !== here.roomTrap);
  const openCaches = cachesNotEmptied(here);
  const others =
    calmGroups(here.area).length +
    stairs.length +
    (exit === null ? 0 : 1) +
    passages.length +
    doors.length +
    here.features.length;
  return {
    here,
    ctx,
    stairs,
    exit,
    passages,
    doors,
    openTraps,
    openCaches,
    pile,
    rows: others + here.caches.length + (pile === null ? 0 : 1) + openTraps.length,
    count: others + openCaches.length + (here.pile ? 1 : 0),
  };
}

/**
 * The **Things here** list.
 *
 * @param things - From {@link useThings}.
 * @param blocked - Why nothing here can be worked now, such as the creatures the party has met, which turns the buttons
 *   off. `null` while the party explores. In an encounter it doesn't hold for a feature's uses, because calm creatures
 *   don't stop them and bxapi's view has the answer for each.
 */
function ThingsList({ things, blocked = null }: { things: Things; blocked?: string | null }) {
  const { here, ctx, stairs, exit, passages, doors, openTraps, openCaches, pile } = things;
  const { caches } = here;
  const usesBlocked = ctx.view.mode === 'encounter' ? null : blocked;
  const moveParty = useMoveParty();
  const doorLore = useSessionDoors();
  const onFocus = useFocusFallsToMap();
  const noReferee = useNoReferee();
  const takeLegal = useLegalCommand('take_treasure') !== null;
  const takePermission = useCanSend('take_treasure');
  // Taking is an act of the party's own, so a row that can't be worked has no button for it.
  // The summary of a fight has the button for a treasure too.
  const inSummary = useSummaryPicksUp();
  const take: TakeState = { legal: takeLegal && blocked === null && !inSummary, permission: takePermission };
  // The More menu offers something only for a treasure in reach.
  const menus = openCaches.filter((cache) => cache.inReach && cacheMoreEntries(ctx, cache).length > 0).length;
  const key = levelKey(here.dungeonId, here.levelNumber);
  const [x, y] = here.position;
  const exitReason = exit === null ? null : (exit.reason ?? blocked ?? ctx.permission(exit.command).reason);
  return (
    <ul className={styles.sceneList} aria-label="Things here" onFocus={onFocus}>
      {here.area && <CalmGroups area={here.area} ctx={ctx} />}
      {stairs.map((transition) => (
        <Row
          key={`${transition.kind}-${transition.position.join(',')}`}
          icon={transition.kind === 'stairs_up' ? 'arrow-up' : 'stairs'}
          action={
            blocked !== null || ctx.can('use_stairs') ? (
              <Button
                size="sm"
                variant="secondary"
                disabled={blocked !== null}
                disabledReason={blocked}
                onClick={() => ctx.run({ command_type: 'use_stairs' })}
              >
                {transitionAction(transition)}
              </Button>
            ) : undefined
          }
        >
          {transitionDescription(transition)}
        </Row>
      ))}
      {exit && (
        <Row
          icon={exit.icon}
          action={
            <Button
              size="sm"
              variant="secondary"
              disabled={exitReason !== null}
              disabledReason={exitReason}
              onClick={() => ctx.run({ command_type: exit.command })}
            >
              {exit.label}
            </Button>
          }
        >
          {capitalizeFirst(wayOutName(ctx.view))}
        </Row>
      )}
      {passages.map((passage) => (
        <Row
          key={`passage-${passage.side}`}
          icon="arrow-right"
          action={
            blocked !== null || ctx.can('move_party') ? (
              <Button
                size="sm"
                variant="secondary"
                disabled={blocked !== null}
                disabledReason={blocked}
                onClick={() => void moveParty(passage.side)}
              >
                Go through
              </Button>
            ) : undefined
          }
        >
          {`A passage leads through the ${directionLabel(passage.side).toLowerCase()} wall.`}
        </Row>
      ))}
      {caches.map((cache) => (
        <TreasureRow
          key={cache.id}
          cache={cache}
          list={caches}
          menus={menus}
          here={here}
          take={take}
          ctx={ctx}
        />
      ))}
      {pile && <PileRow pile={pile} take={take} run={ctx.run} />}
      {doors.map((door) => {
        const name = directionLabel(door.direction).toLowerCase();
        const lore = doorLore[doorLoreKey(key, x, y, door.direction)];
        const entries = doorEntries(ctx, door.direction, door, lore);
        // In a game with no referee the badge says that the door is stuck or locked.
        const marks =
          noReferee && !door.open ? (['stuck', 'locked'] as const).filter((mark) => lore?.[mark]) : [];
        const marked = marks.length > 0;
        const known = doorLoreText(
          !marked ? lore : { ...lore, locked: undefined, stuck: undefined },
          ctx.view.party,
        );
        // The header's badge shows the room's trap, so the door's row shows the same state only once.
        const trap = door.trap !== null && door.trap !== here.roomTrap ? treasureTrapBadge(door.trap) : null;
        return (
          <Row
            key={door.direction}
            icon={door.open ? 'door-open' : 'door'}
            action={<Actions entries={entries.filter((entry) => entry.type !== 'label')} label="Door" />}
          >
            <span className={styles.sceneLine}>
              {/* The strings give a screen reader the mark and the door as one name. */}
              {marked && (
                <span
                  className={styles.srOnly}
                >{`${capitalizeFirst(marks.join(' and '))} door to the ${name}`}</span>
              )}
              <span aria-hidden={marked || undefined}>{`Door to the ${name}`}</span>
              {marks.map((mark) => (
                <span key={mark} aria-hidden="true">
                  <Badge tone="warning">{doorStateLabel(mark)}</Badge>
                </span>
              ))}
              {/* A stuck or a locked door is shut, and a spike in it is another fact. */}
              {(!marked || door.wedged) && (
                <Badge tone="neutral">
                  {door.open
                    ? door.wedged
                      ? 'Wedged open'
                      : 'Open'
                    : door.wedged
                      ? 'Wedged shut'
                      : 'Closed'}
                </Badge>
              )}
              {door.held && <Badge tone="magic">Held</Badge>}
              {door.wizardLocked && <Badge tone="magic">Wizard locked</Badge>}
              {trap && (
                <Badge tone={trap.tone} icon={trap.icon}>
                  {trap.label}
                </Badge>
              )}
            </span>
            {known && <span className={styles.sceneSub}>{known}</span>}
          </Row>
        );
      })}
      {openTraps.map((side) => {
        // The header's badge shows the room's trap, so the row shows the same state only once.
        const trap = side.trap === here.roomTrap ? null : treasureTrapBadge(side.trap);
        const way = directionLabel(side.direction).toLowerCase();
        return (
          <Row key={`trap-${side.direction}`} icon="trap">
            <span className={styles.sceneLine}>
              <span>{noReferee ? `The way ${way} is trapped.` : `A trap lies beyond the ${way} side.`}</span>
              {trap && (
                <Badge tone={trap.tone} icon={trap.icon}>
                  {trap.label}
                </Badge>
              )}
            </span>
          </Row>
        );
      })}
      {here.features.map((feature) => (
        <FeatureRow key={feature.id} feature={feature} here={here} ctx={ctx} blocked={usesBlocked} />
      ))}
    </ul>
  );
}

/**
 * The **Things here** list with the rows that fit, and **Show more** under them when some don't. `fitRows` in
 * `columnFit.ts` measures the rows and takes those past the last out of reach.
 */
export function FoldedThings({
  ref,
  things,
  blocked = null,
  fit,
  open,
  onOpenChange,
}: {
  ref: Ref<HTMLDivElement>;
  things: Things;
  blocked?: string | null;
  fit: RowFit;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const id = useId();
  return (
    <div>
      <div
        ref={ref}
        id={id}
        className={styles.foldedThings}
        style={open || fit.rows === null ? undefined : { height: `${fit.height}px` }}
      >
        <ThingsList things={things} blocked={blocked} />
      </div>
      {(open || fit.rows !== null) && (
        <Button
          variant="ghost"
          size="sm"
          icon={open ? 'chevron-up' : 'chevron-down'}
          className={styles.thingsMore}
          aria-expanded={open}
          aria-controls={id}
          onClick={() => onOpenChange(!open)}
        >
          {open ? 'Show less' : 'Show more'}
        </Button>
      )}
    </div>
  );
}
