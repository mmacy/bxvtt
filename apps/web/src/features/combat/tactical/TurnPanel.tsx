/**
 * The turn panel of the Battle tab: the selected member's card, the move hint, and the attacks the preview offers.
 * An option exists here only when the preview lists it, so nothing is judged in the browser. A member that the
 * person doesn't command shows the card alone.
 *
 * Hook points for the rest of a turn (2.2, 3.5): the preview's `magic`, `doors`, `exits`, `body_attacks`, and
 * `can_hide` options belong below the attacks, in a section each, and a pick on the board (3.6) takes over this
 * panel's body with its own heading.
 */
import type { TacticalAttackOption, TacticalTurnPreview } from '@bxvtt/shared/bxapi';
import { capitalizeFirst, conditionLabel, describeRejection, entityName } from '@bxvtt/shared/text';
import { useId, useMemo, useRef } from 'react';
import {
  Accordion,
  Avatar,
  Badge,
  Banner,
  Button,
  ConditionChip,
  DropdownMenu,
  Field,
  HpBar,
  SectionLabel,
  type MenuEntry,
} from '@/ui';
import {
  kindPhrase,
  levelClassLine,
  OrdersMark,
  useIsReferee,
  useNoReferee,
  useSendCommand,
  useTextContext,
} from '@/app';
import { conditionTone } from '@/features/sheet/SheetSections';
import { FreeReadyButton, readyingIsFree } from '../FreeReady';
import { emptyLauncher, memberGear, type ActingMember } from '../model';
import type { BattlePerson } from '../people';
import { useAmmunitionCatalog } from '../useAmmunitionCatalog';
import {
  useDeclareCommands,
  useMyCombatants,
  useShownEncounter,
  useShownPeople,
  useTacticalSlice,
  useTacticalView,
} from './hooks';
import {
  attackEntries,
  backStabReason,
  deserterHint,
  declaredBadges,
  groupAttacks,
  listedStatus,
  memberStatus,
  moveHint,
  sheetItemOrder,
  STATUS_LABELS,
  weaponLabel,
  type Naming,
} from './model';
import { usePartyInPhases } from './frameHooks';
import { ENDS_THE_TURN, endsTurn } from './actions';
import { ActionSections } from './ActionSections';
import { GuardSelect } from './GuardSelect';
import { PickPanel } from './PickPanel';
import { usePickState } from './pick';
import { useRefusalAlert } from './refusalAlert';
import { useTacticalUi } from './state';
import { TurnControls, useTurnKeys } from './turnControls';
import { useTurnActions, type TurnActions } from './useTurnActions';
import styles from './tactical.module.css';

/**
 * The buttons for one target: a button for one weapon, and a menu when there is a choice. A button for one weapon
 * shows the weapon and the range band, or what makes a back-stab legal, under its label, because a touch screen has no
 * tooltip, and its accessible name includes them. Its verb is Attack for a blow, a shot, and a throw alike, so the
 * buttons read alike. The menu names the ammunition of a weapon that fires several kinds, and lists two choices that
 * read the same once. When every weapon has the same reason for a back-stab, the menu's button shows it too.
 */
function AttackButtons({
  targetId,
  options,
  turn,
  order,
}: {
  targetId: string;
  options: readonly TacticalAttackOption[];
  turn: TurnActions;
  /** The IDs of the member's items in the order the character sheet lists them. */
  order: readonly string[];
}) {
  const ctx = useTextContext();
  const target = capitalizeFirst(entityName(targetId, ctx));
  const text = (option: TacticalAttackOption, naming: Naming) => weaponLabel(option, ctx, naming);
  const buttons = [
    {
      label: `Attack ${target}`,
      entries: attackEntries(
        options.filter((option) => option.back_stab == null),
        text,
        order,
      ),
    },
    {
      label: `Back-stab ${target}`,
      entries: attackEntries(
        options.filter((option) => option.back_stab != null),
        text,
        order,
      ),
    },
  ];
  return (
    <>
      {buttons.map(({ label, entries }) => {
        const only = entries.length === 1 ? entries[0] : undefined;
        if (entries.length === 0) return null;
        if (only) {
          return (
            <Button
              key={label}
              size="sm"
              variant="secondary"
              className={styles.attackButton}
              icon={only.option.kind === 'melee' ? 'weapon-sword' : 'weapon-bow'}
              aria-label={`${label}, ${only.label}`}
              disabled={turn.pending}
              onClick={() => turn.attack(only.option)}
            >
              <span className={styles.attackLine}>
                {label}
                <span className={styles.attackDetail}>{only.label}</span>
              </span>
            </Button>
          );
        }
        // A reason that every weapon shares is on the button too.
        const reasons = new Set(entries.map(({ option }) => backStabReason(option)));
        const [shared = null] = reasons.size === 1 ? reasons : [];
        const items: MenuEntry[] = entries.map(({ option, label: entry }) => ({
          label: entry,
          onSelect: () => turn.attack(option),
        }));
        return (
          <DropdownMenu
            key={label}
            items={items}
            trigger={
              <Button
                size="sm"
                variant="secondary"
                icon="weapon-bow"
                iconEnd="chevron-down"
                className={shared === null ? undefined : styles.attackButton}
                aria-label={shared === null ? undefined : `${label}, ${shared}`}
                disabled={turn.pending}
              >
                {shared === null ? (
                  label
                ) : (
                  <span className={styles.attackLine}>
                    {label}
                    <span className={styles.attackDetail}>{capitalizeFirst(shared)}</span>
                  </span>
                )}
              </Button>
            }
          />
        );
      })}
    </>
  );
}

/** The choices that end the turn, or the target prompt that one of them opened, under their label. */
function EndsTheTurn({ labelled = true, children }: { labelled?: boolean; children: React.ReactNode }) {
  const label = useId();
  return (
    <div
      role={labelled ? 'group' : undefined}
      aria-labelledby={labelled ? label : undefined}
      className={styles.turnActions}
    >
      {labelled && (
        <SectionLabel level={4} id={label}>
          {ENDS_THE_TURN}
        </SectionLabel>
      )}
      {children}
    </div>
  );
}

/** What the member can do now, from the preview. */
function Choices({
  member,
  preview,
  stale,
  deserting,
}: {
  member: ActingMember;
  preview: TacticalTurnPreview;
  stale: boolean;
  /** Whether the member is a retainer who deserts, so their turn has only their moves. */
  deserting: boolean;
}) {
  // While the choices are older than the game, every button waits, with no reason text. The turn's actions say so.
  const turn = useTurnActions(member.id, preview);
  const ctx = useTextContext();
  const hint = deserting ? deserterHint(preview, member.name, ctx) : moveHint(preview, ctx);
  const groups = groupAttacks(preview);
  const order = useMemo(() => sheetItemOrder(member.inventory), [member.inventory]);
  // The preview leaves out the shots of a launcher with nothing to shoot, and doesn't say why.
  const ammunition = useAmmunitionCatalog();
  const empty = deserting ? null : emptyLauncher(memberGear(member, ctx), ammunition);
  const usable = endsTurn(preview, readyingIsFree(useShownEncounter()));
  const hintId = useId();
  return (
    <>
      {hint && !stale && (
        <p id={hintId} className={styles.hint}>
          {hint}
        </p>
      )}
      {empty && (
        <p className={styles.hint}>
          {describeRejection(
            { code: 'battle.declaration.no_ammunition', params: { character: member.id, weapon: empty.id } },
            ctx,
          )}
        </p>
      )}
      {/* A refused action keeps its button and its reason, and with nothing else to do it needs no label. */}
      <EndsTheTurn labelled={usable}>
        {groups.length > 0 && (
          <div className={styles.actions}>
            {groups.map((group) => (
              <AttackButtons
                key={group.targetId}
                targetId={group.targetId}
                options={group.options}
                turn={turn}
                order={order}
              />
            ))}
          </div>
        )}
        <ActionSections
          member={member}
          preview={preview}
          hint={hint && !stale ? { id: hintId, text: hint } : null}
        />
      </EndsTheTurn>
    </>
  );
}

/**
 * **Ready an item** on the member's card, at a table where readying is free. The member readies during their turn,
 * before their action, and keeps their move and their action, so the selection stays. A refusal shows in the turn
 * panel's banner, and the feed's sentence is announced.
 */
function CardReady({
  member,
  section,
}: {
  member: ActingMember;
  section: React.RefObject<HTMLElement | null>;
}) {
  const encounter = useShownEncounter();
  // The turn's other buttons wait while a command is on its way or the choices are older than the game.
  const { pending } = useSendCommand();
  const { fresh } = useTacticalSlice();
  const setRefusal = useTacticalUi((s) => s.setRefusal);
  const announce = useTacticalUi((s) => s.announce);
  if (encounter === null) return null;
  return (
    <div className={styles.cardReady}>
      <FreeReadyButton
        member={member}
        encounter={encounter}
        waiting={pending || !fresh}
        onRefusal={setRefusal}
        onAnnounce={(sentence) => announce(sentence)}
        onTriggerGone={() => {
          // Focus moves to the first enabled button below the card.
          const card = section.current?.querySelector('[data-turn-card]');
          const below = Array.from(section.current?.querySelectorAll<HTMLButtonElement>('button') ?? []).find(
            (button) =>
              !button.disabled &&
              button.getAttribute('aria-disabled') !== 'true' &&
              card != null &&
              (card.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 &&
              !card.contains(button),
          );
          below?.focus();
        }}
      />
    </div>
  );
}

/**
 * The guard against a gaze, under **More**, in a game with no referee: the one that the member has this round, until
 * someone chooses another. A choice counts from the next round on, and it lasts until the next choice.
 */
function KeptGuard({ memberId, name }: { memberId: string; name: string }) {
  const { state, fresh } = useTacticalSlice();
  const view = useTacticalView();
  const { pending, chooseGuard } = useDeclareCommands();
  const choices = useTacticalUi((s) => s.guardChoices[memberId]);
  if (state === null || choices === undefined || choices.length === 0) return null;
  const chosen = state.guards?.[memberId];
  const active = view?.declarations[memberId]?.gaze_defense ?? null;
  return (
    <Accordion
      size="compact"
      items={[
        {
          value: 'more',
          title: 'More',
          content: (
            <Field label="Guard against a gaze">
              <GuardSelect
                name={name}
                guards={choices}
                value={chosen === undefined ? active : chosen}
                onChange={(guard) => void chooseGuard(memberId, guard, state)}
                disabled={pending || !fresh}
              />
            </Field>
          ),
        },
      ]}
    />
  );
}

/** The refusal of the last command, at the top of the panel. */
function RefusalBanner({ id, text, onDismiss }: { id: number; text: string; onDismiss: () => void }) {
  const alerts = useRefusalAlert(id);
  return (
    <Banner tone="danger" announce={alerts ? 'alert' : 'none'} onDismiss={onDismiss} dismissLabel="Close">
      {text}
    </Banner>
  );
}

/** The selected member's card and what they can do. */
export function TurnPanel({ fighter }: { fighter: BattlePerson }) {
  const { person: member, sheet } = fighter;
  const known = member.member ?? member.companion;
  const referee = useIsReferee();
  const noReferee = useNoReferee();
  const view = useTacticalView();
  const { state, fresh, held } = useTacticalSlice();
  const mine = useMyCombatants();
  const people = useShownPeople();
  const ctx = useTextContext();
  const refusal = useTacticalUi((s) => s.refusal);
  const setRefusal = useTacticalUi((s) => s.setRefusal);
  const pick = usePickState((s) => s.pick);
  const inPhases = usePartyInPhases();
  const encounter = useShownEncounter();
  const section = useRef<HTMLElement>(null);
  const turn = useTurnKeys();
  if (view === null || state === null) return null;

  const status = memberStatus(view, member.id);
  const owner = people.ownerOf(member.id);
  const yours = mine.includes(member.id);
  const preview = state.turns[member.id];
  const badges = declaredBadges(state.previous[member.id], ctx);
  const disrupted = view.disrupted.includes(member.id);
  const { dead } = member;
  const conditions = known.conditions.filter((condition) => condition !== 'dead');
  const acting = view.acting.includes(member.id);

  // The choices have loaded and no pick is open, so the member can ready before acting.
  const choosing =
    yours && acting && !state.unavailable && preview !== undefined && pick?.memberId !== member.id;
  const readyHere = choosing && readyingIsFree(encounter);

  let body: React.ReactNode = null;
  if (status === 'entering') {
    body = (
      <p className={styles.hint}>
        {describeRejection({ code: 'tactical.actor.waiting', params: { character: member.id } }, ctx)}
      </p>
    );
  } else if (status === 'left' || status === 'played') {
    // The Party list under the panel says so.
    body = null;
  } else if (sheet === null) {
    // A companion whom the referee controls. The status line says who everyone waits for.
    body = referee && acting && (
      <p className={styles.hint}>Turn on the referee lens to declare for {member.name}.</p>
    );
  } else if (yours && acting) {
    if (state.unavailable || !preview) {
      body = <p className={styles.hint}>This turn&apos;s choices didn&apos;t load. Trying again.</p>;
    } else {
      body =
        pick?.memberId === member.id ? (
          <EndsTheTurn>
            <PickPanel pick={pick} />
          </EndsTheTurn>
        ) : (
          <Choices member={sheet} preview={preview} stale={!fresh && !held} deserting={member.deserting} />
        );
    }
  }

  return (
    <section ref={section} className={styles.section} aria-label={`${member.name}'s turn`}>
      {refusal && (
        <RefusalBanner
          key={refusal.id}
          id={refusal.id}
          text={refusal.text}
          onDismiss={() => setRefusal(null)}
        />
      )}
      <div className={styles.card} data-turn-card="">
        <div className={styles.cardHead}>
          <h3 className={styles.name}>{member.name}</h3>
          {member.deserting && !dead && status !== 'played' ? (
            <Badge tone="danger">Deserting</Badge>
          ) : member.companion !== null && sheet === null ? (
            <OrdersMark id={member.id} person={member} />
          ) : (
            owner && !yours && <Avatar name={owner.name} color={owner.color} size="xs" />
          )}
        </div>
        <span className={styles.meta}>
          {[levelClassLine(sheet ?? known), kindPhrase(member)].filter(Boolean).join(', ')}
        </span>
        {sheet !== null && (
          <HpBar
            current={sheet.current_hp}
            max={sheet.max_hp}
            size="sm"
            label={`${member.name}'s hit points`}
          />
        )}
        <div className={styles.chips}>
          {dead && <ConditionChip label="Dead" tone="harm" icon="skull" />}
          {conditions.map((condition) => (
            <ConditionChip
              key={condition}
              label={conditionLabel(condition)}
              tone={conditionTone(condition)}
            />
          ))}
          {/* The Party list says so in the member's row, unless the row says that they act. */}
          {disrupted && listedStatus(view, member.id, inPhases) !== 'disrupted' && (
            <Badge tone="danger">{STATUS_LABELS.disrupted}</Badge>
          )}
          {!disrupted && badges.map((badge) => <Badge key={badge}>{badge}</Badge>)}
        </div>
        {readyHere && sheet !== null && !member.deserting && (
          <TurnControls key={turn.member}>
            <CardReady member={sheet} section={section} />
          </TurnControls>
        )}
      </div>
      <TurnControls key={turn.member}>{body}</TurnControls>
      {noReferee && yours && !dead && !member.deserting && status !== 'left' && (
        <KeptGuard memberId={member.id} name={member.name} />
      )}
    </section>
  );
}
