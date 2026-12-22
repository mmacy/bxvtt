import type { EncounterGroupView, EncounterView, MemberView, PlayerView } from '@bxvtt/shared/bxapi';
import {
  conditionLabel,
  audienceClause,
  describeRejection,
  encounterAudience,
  formatFeet,
  joinList,
  memberName,
  signed,
  rulebookIntro,
  spellName,
  stanceLabel,
  capitalizeFirst,
  count,
  type TextContext,
} from '@bxvtt/shared/text';
import { useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import {
  useEncounter,
  useParty,
  usePlayerView,
  useRefereeLens,
  useSendCommand,
  useSpellDetail,
  useTableId,
  useTableStore,
  useTableStoreApi,
  useTextContext,
  toParamMap,
} from '@/app';
import {
  Badge,
  breakpoints,
  Banner,
  Button,
  Checkbox,
  ConditionChip,
  cx,
  Field,
  Icon,
  LinkButton,
  List,
  ListItem,
  NumberInput,
  Popover,
  SectionLabel,
  DropdownMenu,
  Select,
  Spinner,
  TokenPortrait,
  useMediaQuery,
  type IconName,
} from '@/ui';
import { useWaking, type Waking } from '../sheet/wake';
import { closeEncounter, openEncounter } from './encounterEnd';
import { readiedSentence, readyingIsFree } from './FreeReady';
import { snapshotBefore } from './memory';
import {
  memberGear,
  putAwayNote,
  readyOptions,
  readyTitle,
  turningRejections,
  type CarriedItem,
} from './model';
import { PlaybackStrip } from './PlaybackStrip';
import type { AnyEvent } from './playback';
import { MonsterRoster, RefereeActions } from './RefereeTools';
import {
  NO_SPEAKER,
  useEncounterCommands,
  useEncounterOpening,
  type EncounterCommands,
} from './useEncounterCommands';
import { takesOrders } from './people';
import { useCombatUi } from './state';
import { ACCEPT_ALL, usePlayback } from './usePlayback';
import { useRecordSnapshots } from './useSnapshots';
import styles from './combat.module.css';
import fleeStyles from './flee.module.css';
import { useEncounterCreatures } from './text';
import { countBadge, countedGroup, groupHeading, isAre, theGroup, viewLabels } from './names';

/** The encounter as the panel records it, whatever it is. */
function anyEncounter(encounter: EncounterView | null): EncounterView | null {
  return encounter;
}

/** What each bearing means for the party's choices, from the `wait` and `parley` command documentation. */
const STANCE_IMPLICATIONS: Record<string, string> = {
  attacks: 'Fight, or flee before battle begins.',
  hostile: 'If you wait, they will attack once their patience runs out.',
  uncertain: 'Wait to see what they do, or talk to roll their reaction again.',
  indifferent: 'Talk if you want to test their reaction.',
  friendly: 'They mean the party no harm.',
};

const STANCE_TONE: Record<string, 'danger' | 'warning' | 'neutral' | 'success'> = {
  attacks: 'danger',
  hostile: 'danger',
  uncertain: 'warning',
  indifferent: 'neutral',
  friendly: 'success',
};

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * The encounter overlay: who the party has met, how they bear themselves, any surprise or pursuit, and the
 * party's choices, each explained in a line.
 */
export function EncounterPanel() {
  const encounter = useEncounter();
  const party = useParty();
  const tableId = useTableId();
  const ctx = useTextContext();
  const lens = useRefereeLens();
  const store = useTableStoreApi();
  const opening = useEncounterOpening();
  const commands = useEncounterCommands();
  // Entries since the encounter began on this client are news, so a result that arrives while the panel's code
  // loads still plays (#29). `usePlayback` reads `afterSeq` once, when the panel mounts.
  const playback = usePlayback({ accept: ACCEPT_ALL, afterSeq: store.getState().modeStartSeq });

  useRecordSnapshots(anyEncounter);

  // An encounter that ends with no battle in a parley, an evasion, a departure, a turning, or an escape closes, and
  // the map and the scene panel return. Every other end, such as a battle that turned into a chase or a victory with
  // no battle, shows its summary.
  // A layout cleanup runs while the panel is still in the page, so it can tell whether focus was inside it.
  useLayoutEffect(() => {
    const afterSeq = store.getState().modeStartSeq;
    openEncounter();
    return () => {
      const mode = store.getState().game?.mode;
      if (mode !== 'exploring' && mode !== 'town') return;
      closeEncounter(
        store,
        afterSeq,
        document.activeElement?.closest<HTMLElement>('[data-encounter-panel]') ?? null,
      );
    };
  }, [store]);

  if (encounter === null) return null;
  // While a round plays back, the heading, the cards, and the banners show the encounter as it stood before that
  // round, so nothing here runs ahead of the playback. The party's choices read the live view, so the table can act.
  const before = playback.current !== null ? snapshotBefore(tableId, playback.current.revision) : null;
  const shown = before?.encounter ?? encounter;
  const present = shown.groups.filter((g) => !g.fled && g.count > 0);
  const gap = shown.pursuit_gap_feet;
  const chase = gap !== null && gap !== undefined;
  const stance = shown.stance;
  const title = chase
    ? chaseTitle(shown.groups)
    : `The party meets ${joinList(present.map((g) => countedGroup(viewLabels(g))))}`;

  return (
    <div className={styles.board} data-encounter-panel="" role="region" aria-label="Encounter">
      <header className={styles.boardHead}>
        <div className={styles.boardTitle}>
          <Icon name={chase ? 'footprints' : 'eye'} size={18} />
          <h2 className={styles.heading}>{title}</h2>
          {lens && (
            <Badge tone="referee" appearance="outline">
              Referee lens
            </Badge>
          )}
        </div>
      </header>

      <ul className={styles.groupCards} aria-label="Groups the party meets">
        {shown.groups.map((group) => (
          <GroupCard key={group.id} group={group} behind={chase && leftBehind(group)} />
        ))}
      </ul>

      {stance && !chase && (
        <div className={cx(styles.bearing, styles[`bearing-${STANCE_TONE[stance] ?? 'neutral'}`])}>
          <SectionLabel level="none" className={styles.bearingLabel}>
            Bearing
          </SectionLabel>
          <Badge tone={STANCE_TONE[stance] ?? 'neutral'}>{stanceLabel(stance)}</Badge>
          <span className={styles.bearingText}>{STANCE_IMPLICATIONS[stance] ?? ''}</span>
        </div>
      )}

      {chase && (
        <Banner tone="warning" title={`The pursuers are ${formatFeet(gap)} behind`} icon="footprints">
          Each round of running is one round of the chase. Drop coins to tempt clever pursuers or food to
          tempt hungry ones, or turn and fight.
        </Banner>
      )}
      {!chase && opening.monstersSurprised && opening.partySurprised && (
        <Banner tone="info" title="Both sides are caught off guard">
          The party and {encounterAudience(ctx).text} surprise each other, so neither side gets a free round.
        </Banner>
      )}
      {!chase && opening.monstersSurprised && !opening.partySurprised && (
        <Banner tone="success" title={capitalizeFirst(audienceClause(ctx, 'are surprised', 'is surprised'))}>
          Fight now to take a free round.
        </Banner>
      )}
      {!chase && opening.partySurprised && !opening.monstersSurprised && (
        <Banner tone="warning" title="The party is caught off guard">
          {capitalizeFirst(audienceClause(ctx, 'surprise the party', 'surprises the party'))}.
        </Banner>
      )}

      {/* bxapi refuses every command that names a deserter, so the choices list only the people who take orders. */}
      <PartyOptions encounter={encounter} party={party.filter(takesOrders)} commands={commands} ctx={ctx} />

      <PlaybackStrip
        playback={playback}
        ctx={ctx}
        summaryTitle="Result"
        quietText={(item) => quietRound(item.commandType, shown)}
      />

      {lens && (
        <details className={styles.refereeBlock}>
          <summary className={styles.refereeSummary}>
            <Icon name="referee" size={14} /> Monsters and referee tools
          </summary>
          <RefereeFacts events={opening.refereeEvents} />
          <MonsterRoster encounter={shown} held={before?.referee} />
          <RefereeActions />
        </details>
      )}
    </div>
  );
}

/** What the monsters' bearing looks like after a quiet round, as a verb phrase for one or several. */
const QUIET_BEARING: Record<string, { one: string; many: string }> = {
  indifferent: { one: 'takes no interest in the party', many: 'take no interest in the party' },
  friendly: { one: 'seems friendly', many: 'seem friendly' },
  uncertain: { one: "hasn't decided what to do yet", many: "haven't decided what to do yet" },
  hostile: { one: 'glares but holds back for now', many: 'glare but hold back for now' },
};

/**
 * What a round said when bxapi reported no events for it, such as a wait while the monsters ignore the party:
 * "The party waits a round. The clerk and the bandit take no interest in the party."
 */
export function quietRound(commandType: string | null, encounter: EncounterView): string {
  const lead = commandType === 'wait' ? 'The party waits a round.' : 'The round passes.';
  const present = encounter.groups.filter((g) => !g.fled && g.count > 0);
  const bearing = encounter.stance ? QUIET_BEARING[encounter.stance] : undefined;
  if (present.length === 0 || !bearing) return lead;
  const names = capitalizeFirst(joinList(present.map((g) => theGroup(viewLabels(g)))));
  const one = present.length === 1 && present[0]?.count === 1;
  return `${lead} ${names} ${one ? bearing.one : bearing.many}.`;
}

/** Whether a group still in the encounter chases the party now. */
function pursues(group: EncounterGroupView): boolean {
  // A view from osrlib 2.12.0 or earlier lacks the field.
  const pursuing: boolean | undefined = group.pursuing;
  return pursuing === true && !group.fled && group.count > 0;
}

/**
 * Whether a group stopped chasing the party and stays behind: in the encounter, with living members, and with
 * `pursuing` false. A view that lacks the field shows no group left behind. Read it only during a chase.
 */
export function leftBehind(group: EncounterGroupView): boolean {
  const pursuing: boolean | undefined = group.pursuing;
  return pursuing === false && !group.fled && group.count > 0;
}

/**
 * The heading of a chase, naming the groups that give chase: "The goblins give chase", "Gashnak One-Ear gives
 * chase", "The goblins and the ogre give chase". When no group pursues, as on a view that lacks `pursuing`, it
 * reads "The party flees".
 *
 * @param groups - The encounter's groups, in the view's order.
 */
export function chaseTitle(groups: readonly EncounterGroupView[]): string {
  const pursuers = groups.filter(pursues);
  const [only] = pursuers;
  if (only === undefined) return 'The party flees';
  const names = capitalizeFirst(joinList(pursuers.map((g) => theGroup(viewLabels(g)))));
  const one = pursuers.length === 1 && isAre(viewLabels(only)) === 'is';
  return `${names} ${one ? 'gives' : 'give'} chase`;
}

/** A monster group's card. A group that stopped chasing the party shows **Left behind**, and stays undimmed. */
function GroupCard({ group, behind }: { group: EncounterGroupView; behind: boolean }) {
  const conditions = Object.entries(group.condition_counts);
  const intro = rulebookIntro(group);
  return (
    <li className={cx(styles.groupCard, group.fled && styles.groupFled)}>
      <TokenPortrait
        name={groupHeading(viewLabels(group))}
        kind="monster"
        size={40}
        state={group.count === 0 ? 'dead' : 'normal'}
        decorative
      />
      <div className={styles.groupInfo}>
        <span className={styles.groupTitle}>
          {groupHeading(viewLabels(group))}
          {countBadge(viewLabels(group)) && (
            <span className={styles.groupCount}>{countBadge(viewLabels(group))}</span>
          )}
          {behind && <Badge tone="neutral">Left behind</Badge>}
        </span>
        <span className={styles.groupMeta}>
          {group.fled
            ? 'Escaped'
            : group.distance_feet === null
              ? 'Unseen'
              : `${formatFeet(group.distance_feet)} away`}
          {group.categories.length > 0 && ` · ${group.categories.map(capitalize).join(', ')}`}
        </span>
        {intro !== null && <span className={styles.groupMeta}>{intro}</span>}
        {conditions.length > 0 && (
          <span className={styles.groupConditionsRow}>
            {conditions.map(([condition, count]) => (
              <ConditionChip
                key={condition}
                label={`${count} ${conditionLabel(condition).toLowerCase()}`}
                tone="magic"
              />
            ))}
          </span>
        )}
      </div>
    </li>
  );
}

// The party's options ------------------------------------------------------------------------------------------

interface OptionProps {
  icon: IconName;
  label: string;
  description: ReactNode;
  disabledReason: string | null;
  primary?: boolean;
  loading?: boolean;
  shortcut?: string;
  onClick?: () => void;
  /** Whether `disabledReason` is the one the panel states above every choice, so the explanation stays. */
  sharedReason?: boolean;
  /** A party command, which only the caller or a referee may send, so the panel's sentence covers its refusal. */
  party?: boolean;
  /** How many times something else has asked this option's popover to open, such as the action bar. */
  openRequests?: number;
  /** A popover with more choices, instead of `onClick`. A `className` and a `width` fit it to its choices. */
  popover?: { title: string; content: (close: () => void) => ReactNode; className?: string; width?: string };
}

function Option({
  icon,
  label,
  description,
  disabledReason,
  primary,
  loading,
  onClick,
  popover,
  openRequests,
  sharedReason,
}: OptionProps) {
  const [open, setOpen] = useState(false);
  // Another request to open adjusts the state while rendering, which React allows for state that follows a prop.
  const [handled, setHandled] = useState(openRequests);
  if (openRequests !== handled) {
    setHandled(openRequests);
    if (disabledReason === null) setOpen(true);
  }
  const button = (
    <Button
      size="sm"
      variant={primary ? 'primary' : 'secondary'}
      icon={icon}
      iconEnd={popover ? 'chevron-down' : undefined}
      disabled={disabledReason !== null}
      disabledReason={disabledReason}
      loading={loading}
      onClick={popover ? undefined : onClick}
    >
      {label}
    </Button>
  );
  return (
    <li className={styles.option}>
      {popover && disabledReason === null ? (
        <Popover
          open={open}
          onOpenChange={setOpen}
          title={popover.title}
          trigger={button}
          width={popover.width ?? '300px'}
          className={popover.className}
          side="top"
        >
          {popover.content(() => setOpen(false))}
        </Popover>
      ) : (
        button
      )}
      <span className={cx(styles.optionText, disabledReason && styles.optionDisabled)}>
        {disabledReason && !sharedReason ? disabledReason : description}
      </span>
    </li>
  );
}

/**
 * Whether no way to flee works: bxapi would refuse running, scattering coins, and dropping food alike. Flee is
 * unavailable only then, and the reason it gives is the one for running.
 *
 * @param fleeing - The refusals from {@link fleeReasons}.
 */
export function noWayToFlee(fleeing: Record<FleeDrop, string | null>): boolean {
  return fleeing.none !== null && fleeing.treasure !== null && fleeing.food !== null;
}

/** The ways to flee, each an `evade` `drop` value. */
export type FleeDrop = 'none' | 'treasure' | 'food';

/**
 * Why bxapi would refuse each way to flee, from the encounter's `evade_rejections`: the text of the first
 * rejection under each `drop` value, or `null` when the session would accept it. An empty map, on a stored view or
 * in a battle, refuses nothing.
 *
 * @param encounter - The encounter view.
 * @param ctx - The text context.
 */
export function fleeReasons(encounter: EncounterView, ctx: TextContext): Record<FleeDrop, string | null> {
  // A view recorded before osrlib 2.11 has no map at all.
  const rejections: EncounterView['evade_rejections'] | undefined = encounter.evade_rejections;
  const reason = (drop: FleeDrop): string | null => {
    const first = rejections?.[drop]?.[0];
    return first ? describeRejection({ code: first.code, params: toParamMap(first.params) }, ctx) : null;
  };
  return { none: reason('none'), treasure: reason('treasure'), food: reason('food') };
}

/**
 * Why bxapi would refuse a fight now, from the encounter's `engage_rejections`: the text of the first rejection, or
 * `null` when the session would accept it. An empty list, on a stored view, refuses nothing.
 *
 * @param encounter - The encounter view.
 * @param ctx - The text context.
 */
export function engageReason(encounter: EncounterView, ctx: TextContext): string | null {
  // A view recorded before osrlib 2.21 has no list.
  const rejections: EncounterView['engage_rejections'] | undefined = encounter.engage_rejections;
  const first = rejections?.[0];
  return first ? describeRejection({ code: first.code, params: toParamMap(first.params) }, ctx) : null;
}

/** The door effects a spell must state for the party to hold a door with it as it flees. */
const DOOR_HOLDS: ReadonlySet<string> = new Set(['hold_portal', 'wizard_lock']);

/**
 * One row for a caster's memorized spell that holds a door, such as "Hold portal (Mazpar)". The rules catalog says
 * which spells do: a spell holds a door when one of its modes has the `door` effect with a `door_effect` of
 * `hold_portal` or `wizard_lock`. Any other spell has no row.
 */
function DoorSpellRow({
  direction,
  caster,
  spellId,
}: {
  direction: string;
  caster: MemberView;
  spellId: string;
}) {
  const ctx = useTextContext();
  const spell = useSpellDetail(spellId).data;
  const holds = spell?.modes.some(
    (mode) =>
      mode.effect?.kind === 'door' &&
      typeof mode.effect.params['door_effect'] === 'string' &&
      DOOR_HOLDS.has(mode.effect.params['door_effect']),
  );
  if (!holds) return null;
  return (
    <ListItem
      value={`spell:${direction}:${caster.id}:${spellId}`}
      title={`${capitalizeFirst(spellName(spellId, ctx))} (${caster.name})`}
    />
  );
}

/** The spells a member has memorized, each once, in memorization order. */
function memorizedSpellIds(member: MemberView): string[] {
  const ids = new Set<string>();
  for (const entry of member.memorized_spells) {
    const id = entry['spell_id'];
    if (typeof id === 'string') ids.add(id);
  }
  return [...ids];
}

/**
 * The choices of the Flee popover. The ways to flee with no door come first, each one click. For each open door on
 * the party's square, a group follows with one click to slam the door shut behind the party, one to wedge it shut,
 * and one for each caster's memorized spell that holds a door. A door row is never unavailable ahead of time,
 * because the view doesn't say whether a spike or a spell would work. bxapi's refusal comes back after the command,
 * as a toast.
 */
function FleeList({
  encounter,
  party,
  fleeing,
  commands,
  close,
}: {
  encounter: EncounterView;
  party: readonly MemberView[];
  fleeing: Record<FleeDrop, string | null>;
  commands: EncounterCommands;
  close: () => void;
}) {
  const view = usePlayerView();
  const { send } = useSendCommand();
  // A view recorded before osrlib 2.21 has no list of doors.
  const targets: PlayerView['door_targets'] | undefined = view?.door_targets;
  const doors = (targets ?? []).filter((door) => door.door_open);
  // `EncounterView.declarers` lists the members who are able to act, and bxapi refuses a door spell from a caster
  // who can't (asleep, paralysed, petrified, or confused), so a row for that caster could never work.
  const casters = party
    .filter((member) => encounter.declarers.includes(member.id))
    .map((member) => ({ member, spells: memorizedSpellIds(member) }));
  const choose = (value: string) => {
    close();
    const [kind, direction, casterId, spellId] = value.split(':');
    if (direction === undefined) {
      commands.flee(value as FleeDrop);
      return;
    }
    const door = { command_type: 'evade', drop: 'none', through: direction };
    if (kind === 'wedge') void send({ ...door, spike: true });
    else if (kind === 'spell') void send({ ...door, door_spell: spellId, caster_id: casterId });
    else void send(door);
  };
  return (
    <List aria-label="How to flee" onValueChange={choose}>
      {(
        [
          ['none', 'Run', 'Drop nothing.'],
          ['treasure', 'Scatter coins', 'Tempt clever pursuers with every coin.'],
          ['food', 'Drop food', 'Tempt hungry pursuers with food.'],
        ] as const
      ).map(([drop, label, hint]) => {
        const reason = fleeing[drop];
        // A disabled item shows its reason in place of its description.
        return (
          <ListItem
            key={drop}
            value={drop}
            title={label}
            {...(reason === null ? { description: hint } : {})}
            disabled={reason !== null}
            disabledReason={reason}
          />
        );
      })}
      {doors.map(({ direction }) => {
        const heading = `Through the ${direction} door`;
        return (
          <li key={direction} role="presentation" className={fleeStyles.door}>
            <div aria-hidden="true">
              <SectionLabel level="none">{heading}</SectionLabel>
            </div>
            <ul role="group" aria-label={heading} className={fleeStyles.doorRows}>
              <ListItem value={`shut:${direction}`} title="Close it" />
              <ListItem value={`wedge:${direction}`} title="Wedge it shut" />
              {casters.flatMap(({ member, spells }) =>
                spells.map((spellId) => (
                  <DoorSpellRow
                    key={`${member.id}:${spellId}`}
                    direction={direction}
                    caster={member}
                    spellId={spellId}
                  />
                )),
              )}
            </ul>
          </li>
        );
      })}
    </List>
  );
}

function reasonFor(commands: EncounterCommands, type: string, memberId?: string): string | null {
  if (!commands.legal(type)) return null;
  const permission = commands.can(type, memberId);
  return permission.allowed ? null : permission.reason;
}

function PartyOptions({
  encounter,
  party,
  commands,
  ctx,
}: {
  encounter: EncounterView;
  party: readonly MemberView[];
  commands: EncounterCommands;
  ctx: TextContext;
}) {
  // One sentence above the choices says who chooses for the party, instead of the same refusal beside every
  // choice. Each button still gives its own reason on hover and focus.
  const partyReason = commands.partyPermission.reason;
  const fleeing = fleeReasons(encounter, ctx);
  // Flee opens the menu while any way to flee works, and says why when none does.
  const cannotFlee = noWayToFlee(fleeing);
  const fleeRequests = useCombatUi((s) => s.fleeMenuRequests);
  // Below 640 pixels, a Flee list that has door rows takes the page's width. With no open door it stays today's list.
  const phone = useMediaQuery(`(max-width: ${breakpoints.phone - 1}px)`);
  const view = usePlayerView();
  const openDoor = (view?.door_targets ?? []).some((door) => door.door_open);
  // bxapi's map says who can turn undead and why not (spec 217, C-22). A member whose class never turns is left out.
  // A cleric who can't act this round (asleep, held, or paralysed) is still a turner, with bxapi's reason.
  const living = party.filter((m) => !m.conditions.includes('dead'));
  const turners = living.filter((m) => turningRejections(encounter, m.id) !== null);
  const turnReason = (memberId: string): string | null => {
    const first = turningRejections(encounter, memberId)?.[0];
    return first
      ? describeRejection({ code: first.code, params: toParamMap(first.params ?? {}) }, ctx)
      : null;
  };
  const turnable = turners.filter((m) => turnReason(m.id) === null);
  const ready = turnable.filter((m) => commands.can('turn_undead', m.id).allowed);
  const undead = encounter.groups.some((g) => !g.fled && g.count > 0 && g.categories.includes('undead'));
  const busy = (type: string) => commands.pendingType === type;
  const [speaker] = commands.speakers;
  const onGrid = useTableStore((s) => s.game?.ruleset?.combat_mode === 'tactical');
  const options: OptionProps[] = [];

  if (!commands.pursuit && commands.legal('parley')) {
    options.push({
      icon: 'message',
      label: 'Talk',
      description: `Talk and see how ${audienceClause(ctx, 'react', 'reacts')}. ${speaker && speaker.reaction !== null ? `${speaker.name} has the best reaction bonus.` : ''}`,
      disabledReason: reasonFor(commands, 'parley') ?? (speaker === undefined ? NO_SPEAKER : null),
      party: true,
      loading: busy('parley'),
      popover: {
        title: 'Choose a speaker',
        content: (close) => (
          <List
            aria-label="Choose a speaker"
            onValueChange={(id) => {
              commands.talk(id);
              close();
            }}
          >
            {commands.speakers.map(({ id, name, reaction }) => (
              <ListItem
                key={id}
                value={id}
                title={name}
                trailing={
                  reaction !== null && <span className={styles.popoverMeta}>Reaction {signed(reaction)}</span>
                }
              />
            ))}
          </List>
        ),
      },
    });
  }
  if (commands.legal('wait')) {
    options.push({
      icon: commands.pursuit ? 'footprints' : 'hourglass',
      label: commands.pursuit ? 'Keep running' : 'Wait',
      description: commands.pursuit
        ? 'Run one more round of the chase.'
        : `Spend a round and see what ${audienceClause(ctx, 'do', 'does')}.`,
      disabledReason: reasonFor(commands, 'wait'),
      party: true,
      loading: busy('wait'),
      onClick: commands.wait,
    });
  }
  if (!commands.pursuit && commands.legal('evade')) {
    options.push({
      icon: 'footprints',
      label: 'Flee',
      description: 'Run before battle begins.',
      disabledReason: reasonFor(commands, 'evade') ?? (cannotFlee ? fleeing.none : null),
      party: true,
      loading: busy('evade'),
      openRequests: fleeRequests,
      popover: {
        title: 'Flee',
        // With an open door on the party's square the list is taller, and on a phone it takes the page's width.
        className: fleeStyles.popover,
        width: phone && openDoor ? 'calc(100vw - var(--space-4))' : '300px',
        content: (close) => (
          <FleeList encounter={encounter} party={party} fleeing={fleeing} commands={commands} close={close} />
        ),
      },
    });
  }
  if (commands.legal('engage_battle')) {
    options.push({
      icon: 'battle',
      label: commands.pursuit ? 'Turn and fight' : 'Fight',
      description: commands.pursuit
        ? 'Stop running and fight at the current distance.'
        : onGrid
          ? 'Engage in battle. Each character moves and acts on the grid.'
          : 'Engage in battle. Everyone declares an action before each round resolves.',
      disabledReason: reasonFor(commands, 'engage_battle') ?? engageReason(encounter, ctx),
      party: true,
      loading: busy('engage_battle'),
      primary: true,
      onClick: commands.fight,
    });
  }
  if (!commands.pursuit && commands.legal('turn_undead') && turners.length > 0) {
    // The button works when a turner bxapi accepts is one the viewer can act for (spec 217, C-24 and C-25). With
    // none that bxapi accepts, it gives the first turner's reason, and with none the viewer can act for, why not.
    const ownTurner = ready[0];
    options.push({
      icon: 'class-cleric',
      label: 'Turn undead',
      description: 'Present a holy symbol. Any undead left standing attack at once.',
      disabledReason: !undead
        ? 'The party faces no undead.'
        : turnable.length === 0
          ? turnReason(turners[0]?.id ?? '')
          : ownTurner
            ? null
            : reasonFor(commands, 'turn_undead', turnable[0]?.id),
      loading: busy('turn_undead'),
      popover:
        ready.length > 1
          ? {
              title: 'Choose who turns undead',
              content: (close) => (
                <List
                  aria-label="Choose who turns undead"
                  onValueChange={(id) => {
                    commands.turn(id);
                    close();
                  }}
                >
                  {turners.map((member) => {
                    const reason = turnReason(member.id) ?? reasonFor(commands, 'turn_undead', member.id);
                    return (
                      <ListItem
                        key={member.id}
                        value={member.id}
                        title={member.name}
                        disabled={reason !== null}
                        disabledReason={reason}
                      />
                    );
                  })}
                </List>
              ),
            }
          : undefined,
      onClick: () => ownTurner && commands.turn(ownTurner.id),
    });
  }

  return (
    <div className={styles.optionsBlock}>
      {partyReason && <p className={styles.partyReason}>{partyReason}</p>}
      <ul className={styles.options} aria-label="Encounter actions">
        {options.map((option) => (
          <Option
            key={option.label}
            {...option}
            sharedReason={
              option.party === true && option.disabledReason !== null && !commands.partyPermission.allowed
            }
          />
        ))}
      </ul>
      <ItemOptions encounter={encounter} party={party} commands={commands} ctx={ctx} />
    </div>
  );
}

// Items in an encounter ----------------------------------------------------------------------------------------

function ItemOptions({
  encounter,
  party,
  commands,
  ctx,
}: {
  encounter: EncounterView;
  party: readonly MemberView[];
  commands: EncounterCommands;
  ctx: TextContext;
}) {
  const waking = useWaking();
  const able = party.filter((m) => encounter.declarers.includes(m.id));
  const controllable = able.filter(
    (m) => commands.can('give_items', m.id).allowed || commands.can('use_item', m.id).allowed,
  );
  // bxapi lists what each member can ready. The members the viewer can act for who have something to ready choose.
  const readiers = able.filter(
    (m) => readyOptions(encounter, m.id).length > 0 && commands.can('ready_item', m.id).allowed,
  );
  if (controllable.length === 0 && readiers.length === 0 && waking.pairs.length === 0) return null;
  const hasItems = controllable.length > 0;
  return (
    <div className={styles.itemOptions}>
      {hasItems && commands.legal('use_item') && (
        <UseItemPopover members={controllable} encounter={encounter} ctx={ctx} />
      )}
      {readiers.length > 0 && commands.legal('ready_item') && (
        <ReadyItemPopover members={readiers} encounter={encounter} ctx={ctx} />
      )}
      {hasItems && commands.legal('give_items') && able.length > 1 && (
        <GivePopover members={controllable} all={able} ctx={ctx} />
      )}
      {hasItems && commands.legal('drop_items') && (
        <DropPopover members={controllable} ctx={ctx} pursuit={commands.pursuit} />
      )}
      <WakeOption waking={waking} />
    </div>
  );
}

/**
 * Wakes a sleeping member from the encounter panel, where the party panel can be out of sight. One sleeper and one
 * member who can wake them send at once, and any other number open a menu of who wakes whom. It shows only while
 * bxapi accepts a waking.
 */
function WakeOption({ waking }: { waking: Waking }) {
  const [only] = waking.pairs;
  if (only === undefined) return null;
  const busy = waking.waking !== null;
  const label = (
    <>
      {busy ? <Spinner size={12} label="" /> : <Icon name="hand" size={12} />}
      Wake
    </>
  );
  if (waking.pairs.length === 1)
    return (
      <LinkButton
        tone="quiet"
        aria-label={`Wake ${only.sleeper.name}`}
        disabled={busy}
        onClick={() => void waking.wake(only)}
      >
        {label}
      </LinkButton>
    );
  return (
    <DropdownMenu
      trigger={
        <LinkButton tone="quiet" disabled={busy}>
          {label}
        </LinkButton>
      }
      items={waking.pairs.map((pair) => ({
        label: `${pair.waker.name} wakes ${pair.sleeper.name}`,
        onSelect: () => void waking.wake(pair),
      }))}
    />
  );
}

/** The gold pieces in a member's purse, from the inventory the player view reports. */
function purseGold(member: MemberView | undefined): number {
  const purse = (member?.inventory as { purse?: { gp?: number } } | null)?.purse;
  return purse?.gp ?? 0;
}

/** Why the gold field stops at the purse, as the sheet's transfer dialog says it. */
function goldReason(member: MemberView): string {
  return `${member.name} carries only ${count(purseGold(member), 'gold piece')}.`;
}

function useMemberItems(member: MemberView | undefined, ctx: TextContext): CarriedItem[] {
  return useMemo(() => (member ? memberGear(member, ctx).items : []), [member, ctx]);
}

function MemberSelect({
  members,
  value,
  onChange,
  label,
}: {
  members: readonly MemberView[];
  value: string;
  onChange: (id: string) => void;
  label: string;
}) {
  return (
    <Field label={label}>
      <Select
        size="sm"
        value={value}
        onValueChange={onChange}
        options={members.map((m) => ({ value: m.id, label: m.name }))}
      />
    </Field>
  );
}

function UseItemPopover({
  members,
  encounter,
  ctx,
}: {
  members: MemberView[];
  encounter: EncounterView;
  ctx: TextContext;
}) {
  const creatures = useEncounterCreatures();
  const { send, pending } = useSendCommand();
  const [open, setOpen] = useState(false);
  // Read against the list on every render, so a seat handed to someone else never leaves a stale member chosen.
  const [chosenMember, setMemberId] = useState('');
  const member = members.find((m) => m.id === chosenMember) ?? members[0];
  const memberId = member?.id ?? '';
  const items = useMemberItems(member, ctx).filter((i) => i.magic && i.kind !== 'magic');
  const [itemId, setItemId] = useState('');
  const item = items.find((i) => i.id === itemId) ?? items[0];
  const [target, setTarget] = useState('');
  const [error, setError] = useState<string | null>(null);
  const party = useParty();
  const drinkers = encounter.declarers.filter((id) =>
    party.every((person) => person.id !== id || takesOrders(person)),
  );
  const targets =
    item?.kind === 'potion'
      ? drinkers.map((id) => ({
          value: id,
          label: id === memberId ? `${memberName(id, ctx)} drinks it` : `Give it to ${memberName(id, ctx)}`,
        }))
      : [
          { value: '', label: 'No target' },
          ...encounter.groups
            .filter((g) => !g.fled && g.count > 0)
            .map((g) => ({ value: g.id, label: `At ${theGroup(viewLabels(g))}` })),
          ...creatures
            .filter((creature) => creature.status === 'alive')
            .map((creature) => ({ value: creature.id, label: `At ${creature.name}` })),
          ...encounter.declarers.map((id) => ({ value: id, label: `On ${memberName(id, ctx)}` })),
        ];
  // The target is read against the item's own targets on every render, so a target chosen for another item, such
  // as a monster group before switching to a potion, is never sent.
  const fallback = item?.kind === 'potion' ? memberId : '';
  const chosenTarget = targets.some((t) => t.value === target) ? target : fallback;
  const use = async () => {
    if (!item) return;
    setError(null);
    const result = await send(
      {
        command_type: 'use_item',
        character_id: memberId,
        item_id: item.id,
        target_id: chosenTarget === '' ? null : chosenTarget,
      },
      { display: 'inline' },
    );
    if (result.status === 'accepted') setOpen(false);
    else if (result.status === 'refused' || result.status === 'error') setError(result.message);
  };
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      title="Use an item"
      width="300px"
      side="top"
      trigger={
        <Button size="sm" variant="ghost" icon="potion">
          Use an item
        </Button>
      }
    >
      <div className={styles.popoverForm}>
        <MemberSelect
          members={members}
          value={memberId}
          onChange={(id) => {
            setMemberId(id);
            setItemId('');
            setTarget('');
          }}
          label="Who"
        />
        {items.length === 0 ? (
          <p className={styles.choiceHint}>
            {member?.name ?? 'This member'} carries no potion, scroll, wand, staff, or rod.
          </p>
        ) : (
          <>
            <Field label="Item">
              <Select
                size="sm"
                value={item?.id ?? ''}
                onValueChange={setItemId}
                options={items.map((i) => ({ value: i.id, label: capitalize(i.name) }))}
              />
            </Field>
            <Field label={item?.kind === 'potion' ? 'Who drinks it' : 'Target'}>
              <Select size="sm" value={chosenTarget} onValueChange={setTarget} options={targets} />
            </Field>
            <p className={styles.choiceHint}>
              Using an item takes one round, and then {audienceClause(ctx, 'act', 'acts')}.
            </p>
            {error && <Banner tone="danger">{error}</Banner>}
            <Button size="sm" variant="primary" loading={pending} onClick={() => void use()}>
              Use {item?.name ?? 'the item'}
            </Button>
          </>
        )}
      </div>
    </Popover>
  );
}

/**
 * Readies a weapon or shield from a member's pack before a battle starts. The list shows the items bxapi lists in
 * `ready_items` for the chosen member, in pack order, with bxapi's reason on one it refuses and what readying puts
 * away. Choosing an item sends the command at once. A refusal shows in the popover, which stays open.
 */
function ReadyItemPopover({
  members,
  encounter,
  ctx,
}: {
  members: MemberView[];
  encounter: EncounterView;
  ctx: TextContext;
}) {
  const { send, pending } = useSendCommand();
  const [open, setOpen] = useState(false);
  // Read against the list on every render, so a seat handed to someone else never leaves a stale member chosen.
  const [chosenMember, setMemberId] = useState('');
  const member = members.find((m) => m.id === chosenMember) ?? members[0];
  const memberId = member?.id ?? '';
  const gear = useMemo(() => (member ? memberGear(member, ctx) : { wielded: [], items: [] }), [member, ctx]);
  const [error, setError] = useState<string | null>(null);
  // At a table where readying is free, the readying passes no round, so the popover announces what happened.
  const free = readyingIsFree(encounter);
  const [readied, setReadied] = useState('');
  const ready = async (itemId: string) => {
    if (pending) return;
    setError(null);
    const result = await send(
      { command_type: 'ready_item', character_id: memberId, item_id: itemId },
      { display: 'inline' },
    );
    if (result.status === 'accepted') {
      setOpen(false);
      if (free) setReadied(readiedSentence(result, ctx) ?? '');
    } else if (result.status === 'refused' || result.status === 'error') setError(result.message);
  };
  return (
    <>
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setError(null);
        }}
        title="Ready an item"
        width="300px"
        side="top"
        trigger={
          <Button size="sm" variant="ghost" icon="weapon-dagger">
            Ready an item
          </Button>
        }
      >
        <div className={styles.popoverForm}>
          <MemberSelect
            members={members}
            value={memberId}
            onChange={(id) => {
              setMemberId(id);
              setError(null);
            }}
            label="Who"
          />
          <List aria-label="Items to ready" onValueChange={(itemId) => void ready(itemId)}>
            {readyOptions(encounter, memberId).map((option) => {
              const [first] = option.rejections;
              const reason = first
                ? describeRejection({ code: first.code, params: toParamMap(first.params) }, ctx)
                : null;
              return (
                <ListItem
                  key={option.item_id}
                  value={option.item_id}
                  title={readyTitle(option.item_id, gear, ctx)}
                  description={putAwayNote(option.puts_away, ctx, first?.code ?? null)}
                  disabled={reason !== null}
                  disabledReason={reason}
                />
              );
            })}
          </List>
          <p className={styles.choiceHint}>
            {free
              ? 'Readying takes no time.'
              : `Readying takes one round, and then ${audienceClause(ctx, 'act', 'acts')}.`}
          </p>
          {error && <Banner tone="danger">{error}</Banner>}
        </div>
      </Popover>
      {free && (
        <span className="visually-hidden" aria-live="polite">
          {readied}
        </span>
      )}
    </>
  );
}

function GivePopover({ members, all, ctx }: { members: MemberView[]; all: MemberView[]; ctx: TextContext }) {
  const { send, pending } = useSendCommand();
  const [open, setOpen] = useState(false);
  // The choices are read against the lists on every render, so a list that changes after the popover mounts, such
  // as a seat handed to someone else, never leaves a stale giver or recipient selected.
  const [chosenGiver, setGiverId] = useState('');
  const giver = members.find((m) => m.id === chosenGiver) ?? members[0];
  const giverId = giver?.id ?? '';
  const items = useMemberItems(giver, ctx);
  const recipients = all.filter((m) => m.id !== giverId);
  const [recipientId, setRecipientId] = useState('');
  const [chosenItem, setItemId] = useState('');
  const itemId = items.some((i) => i.id === chosenItem) ? chosenItem : '';
  const [gold, setGold] = useState<number | null>(0);
  const [error, setError] = useState<string | null>(null);
  const recipient = (recipients.find((m) => m.id === recipientId) ?? recipients[0])?.id ?? '';
  const giveReason =
    recipient === '' ? 'Choose who gets it.' : !itemId && !gold ? 'Nothing is chosen yet.' : null;
  const give = async () => {
    setError(null);
    const result = await send(
      {
        command_type: 'give_items',
        character_id: giverId,
        recipient_id: recipient,
        item_ids: itemId ? [itemId] : [],
        coins: { pp: 0, gp: gold ?? 0, ep: 0, sp: 0, cp: 0 },
      },
      { display: 'inline' },
    );
    if (result.status === 'accepted') setOpen(false);
    else if (result.status === 'refused' || result.status === 'error') setError(result.message);
  };
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      title="Give items"
      width="300px"
      side="top"
      trigger={
        <Button size="sm" variant="ghost" icon="hand">
          Give items
        </Button>
      }
    >
      <div className={styles.popoverForm}>
        <MemberSelect
          members={members}
          value={giverId}
          onChange={(id) => {
            setGiverId(id);
            setItemId('');
            setRecipientId('');
          }}
          label="From"
        />
        <MemberSelect members={recipients} value={recipient} onChange={setRecipientId} label="To" />
        <Field label="Item">
          <Select
            size="sm"
            value={itemId || 'none'}
            onValueChange={(value) => setItemId(value === 'none' ? '' : value)}
            options={[
              { value: 'none', label: 'No item' },
              ...items.map((i) => ({ value: i.id, label: capitalize(i.name) })),
            ]}
          />
        </Field>
        <Field label="Gold pieces">
          <NumberInput
            value={gold}
            onChange={setGold}
            min={0}
            max={purseGold(giver)}
            maxReason={giver ? goldReason(giver) : undefined}
            width={6}
          />
        </Field>
        <p className={styles.choiceHint}>Giving items takes one round.</p>
        {error && <Banner tone="danger">{error}</Banner>}
        <Button
          size="sm"
          variant="primary"
          loading={pending}
          disabled={giveReason !== null}
          disabledReason={giveReason}
          onClick={() => void give()}
        >
          Give
        </Button>
      </div>
    </Popover>
  );
}

function DropPopover({
  members,
  ctx,
  pursuit,
}: {
  members: MemberView[];
  ctx: TextContext;
  pursuit: boolean;
}) {
  const { send, pending } = useSendCommand();
  const [open, setOpen] = useState(false);
  // Read against the list on every render, so a seat handed to someone else never leaves a stale member chosen.
  const [chosenMember, setMemberId] = useState('');
  const member = members.find((m) => m.id === chosenMember) ?? members[0];
  const memberId = member?.id ?? '';
  const items = useMemberItems(member, ctx);
  const [ticked, setChosen] = useState<string[]>([]);
  // Read against the member's items on every render, so an item given away or a member who changed never sends an
  // item the player can't see checked.
  const chosen = ticked.filter((id) => items.some((item) => item.id === id));
  const [gold, setGold] = useState<number | null>(0);
  const [error, setError] = useState<string | null>(null);
  const drop = async () => {
    setError(null);
    const result = await send(
      {
        command_type: 'drop_items',
        character_id: memberId,
        item_ids: chosen,
        coins: { pp: 0, gp: gold ?? 0, ep: 0, sp: 0, cp: 0 },
      },
      { display: 'inline' },
    );
    if (result.status === 'accepted') {
      setOpen(false);
      setChosen([]);
    } else if (result.status === 'refused' || result.status === 'error') setError(result.message);
  };
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      title={pursuit ? 'Drop bait for pursuers' : 'Drop items'}
      width="300px"
      side="top"
      trigger={
        <Button size="sm" variant={pursuit ? 'secondary' : 'ghost'} icon="coins">
          {pursuit ? 'Drop bait' : 'Drop items'}
        </Button>
      }
    >
      <div className={styles.popoverForm}>
        <MemberSelect
          members={members}
          value={memberId}
          onChange={(id) => {
            setMemberId(id);
            setChosen([]);
          }}
          label="Who"
        />
        <div className={styles.checkList}>
          {items.map((item) => (
            <Checkbox
              key={item.id}
              label={`${capitalize(item.name)}${item.quantity > 1 ? ` (one of ${item.quantity})` : ''}`}
              checked={chosen.includes(item.id)}
              onCheckedChange={(checked) =>
                setChosen((list) => (checked ? [...list, item.id] : list.filter((id) => id !== item.id)))
              }
            />
          ))}
        </div>
        <Field label="Gold pieces">
          <NumberInput
            value={gold}
            onChange={setGold}
            min={0}
            max={purseGold(member)}
            maxReason={member ? goldReason(member) : undefined}
            width={6}
          />
        </Field>
        <p className={styles.choiceHint}>
          {pursuit
            ? 'Items dropped during a chase are lost. Coins tempt clever pursuers, while food tempts hungry ones.'
            : 'Dropped goods stay on the floor here. Dropping items takes one round.'}
        </p>
        {error && <Banner tone="danger">{error}</Banner>}
        <Button
          size="sm"
          variant="primary"
          loading={pending}
          disabled={chosen.length === 0 && !gold}
          disabledReason="Nothing is chosen yet."
          onClick={() => void drop()}
        >
          Drop
        </Button>
      </div>
    </Popover>
  );
}

// Referee facts ------------------------------------------------------------------------------------------------

function RefereeFacts({ events }: { events: AnyEvent[] }) {
  const lines: string[] = [];
  for (const event of events) {
    if (event.event_type === 'reaction_rolled') {
      const roll = typeof event.roll === 'number' ? event.roll : 0;
      const modifier = typeof event.modifier === 'number' ? event.modifier : 0;
      const total = typeof event.total === 'number' ? event.total : roll + modifier;
      const result = typeof event.result === 'string' ? stanceLabel(event.result).toLowerCase() : '';
      lines.push(`Reaction roll: ${roll} ${signed(modifier)} = ${total}, ${result}.`);
    } else if (event.event_type === 'surprise_rolled') {
      const side = event.side === 'party' ? 'The party' : 'The monsters';
      const roll = typeof event.roll === 'number' ? event.roll : null;
      const threshold = typeof event.threshold === 'number' ? event.threshold : null;
      lines.push(
        `${side} rolled ${roll ?? 'no die'} for surprise${threshold !== null ? `, surprised on 1-${threshold}` : ''}: ${event.surprised === true ? 'surprised' : 'not surprised'}.`,
      );
    }
  }
  if (lines.length === 0) return null;
  return (
    <ul className={styles.refereeFacts}>
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}
