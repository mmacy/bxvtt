/**
 * The turn panel of the Battle tab: the selected member's card, the move hint, and the attacks the preview offers.
 * An option exists here only when the preview lists it, so nothing is judged in the browser. A member that the
 * person doesn't command shows the card alone.
 *
 * Hook points for the rest of a turn (2.2, 3.5): the preview's `magic`, `doors`, `exits`, `body_attacks`, and
 * `can_hide` options belong below the attacks, in a section each, and a pick on the board (3.6) takes over this
 * panel's body with its own heading.
 */
import type { MemberView, TacticalAttackOption, TacticalTurnPreview } from '@bxvtt/shared/bxapi';
import { capitalizeFirst, conditionLabel, describeRejection, entityName } from '@bxvtt/shared/text';
import { useMemo } from 'react';
import { Avatar, Badge, Banner, Button, ConditionChip, DropdownMenu, HpBar, type MenuEntry } from '@/ui';
import { memberClassName, toParamMap, useTextContext } from '@/app';
import { conditionTone } from '@/features/sheet/SheetSections';
import { useCombatPeople } from '../people';
import { useMyCombatants, useTacticalSlice, useTacticalView } from './hooks';
import {
  anyMoveEnds,
  attackEntries,
  declaredBadges,
  groupAttacks,
  memberStatus,
  sheetItemOrder,
  weaponLabel,
} from './model';
import { ActionSections } from './ActionSections';
import { PickPanel } from './PickPanel';
import { usePickState } from './pick';
import { useTacticalUi } from './state';
import { useTurnActions, type TurnActions } from './useTurnActions';
import styles from './tactical.module.css';

/** The sentence under the card that says how to move, or why the member can't. */
function useMoveHint(preview: TacticalTurnPreview): string | null {
  const ctx = useTextContext();
  if (preview.moves.length > 0) {
    return anyMoveEnds(preview)
      ? 'Select a highlighted square to move. A move ends next to an enemy.'
      : 'Select a highlighted square to move.';
  }
  const why = preview.move_rejection;
  return why ? describeRejection({ code: why.code, params: toParamMap(why.params) }, ctx) : null;
}

/**
 * The buttons for one target: a button for one weapon, and a menu when there is a choice. A button for one weapon
 * shows the weapon and the range band under its label, because a touch screen has no tooltip, and its accessible name
 * includes them. Its verb is Attack for a blow, a shot, and a throw alike, so the buttons read alike. The menu names
 * the ammunition of a weapon that fires several kinds, and lists two choices that read the same once.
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
  const text = (option: TacticalAttackOption, ammunition: boolean, nth: string | null) =>
    weaponLabel(option, ctx, ammunition, nth);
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
                disabled={turn.pending}
              >
                {label}
              </Button>
            }
          />
        );
      })}
    </>
  );
}

/** What the member can do now, from the preview. */
function Choices({
  member,
  preview,
  stale,
}: {
  member: MemberView;
  preview: TacticalTurnPreview;
  stale: boolean;
}) {
  // While the choices are older than the game, every button waits, with no reason text. The turn's actions say so.
  const turn = useTurnActions(member.id, preview);
  const hint = useMoveHint(preview);
  const groups = groupAttacks(preview);
  const order = useMemo(() => sheetItemOrder(member.inventory), [member.inventory]);
  return (
    <>
      {hint && !stale && <p className={styles.hint}>{hint}</p>}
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
      <ActionSections member={member} preview={preview} />
    </>
  );
}

/** The selected member's card and what they can do. */
export function TurnPanel({ member }: { member: MemberView }) {
  const view = useTacticalView();
  const { state, fresh } = useTacticalSlice();
  const mine = useMyCombatants();
  const people = useCombatPeople();
  const ctx = useTextContext();
  const refusal = useTacticalUi((s) => s.refusal);
  const setRefusal = useTacticalUi((s) => s.setRefusal);
  const pick = usePickState((s) => s.pick);
  if (view === null || state === null) return null;

  const status = memberStatus(view, member.id);
  const owner = people.ownerOf(member.id);
  const yours = mine.includes(member.id);
  const preview = state.turns[member.id];
  const badges = declaredBadges(state.previous[member.id], ctx);
  const disrupted = view.disrupted.includes(member.id);
  const dead = member.conditions.includes('dead');
  const conditions = member.conditions.filter((condition) => condition !== 'dead');
  const acting = view.acting.includes(member.id);

  let body: React.ReactNode = null;
  if (status === 'entering') {
    body = (
      <p className={styles.hint}>{describeRejection({ code: 'tactical.actor.waiting', params: {} }, ctx)}</p>
    );
  } else if (status === 'left') {
    body = null;
  } else if (yours && acting) {
    if (state.unavailable || !preview) {
      body = <p className={styles.hint}>This turn&apos;s choices didn&apos;t load. Trying again.</p>;
    } else {
      body =
        pick?.memberId === member.id ? (
          <PickPanel pick={pick} />
        ) : (
          <Choices member={member} preview={preview} stale={!fresh} />
        );
    }
  }

  return (
    <section className={styles.section} aria-label={`${member.name}'s turn`}>
      {refusal && (
        <Banner key={refusal.id} tone="danger" onDismiss={() => setRefusal(null)} dismissLabel="Close">
          {refusal.text}
        </Banner>
      )}
      <div className={styles.card}>
        <div className={styles.cardHead}>
          <h3 className={styles.name}>{member.name}</h3>
          {owner && !yours && <Avatar name={owner.name} color={owner.color} size="xs" />}
        </div>
        <span className={styles.meta}>
          Level {member.level} {memberClassName(member)}
        </span>
        <HpBar
          current={member.current_hp}
          max={member.max_hp}
          size="sm"
          label={`${member.name}'s hit points`}
        />
        <div className={styles.chips}>
          {dead && <ConditionChip label="Dead" tone="harm" icon="skull" />}
          {conditions.map((condition) => (
            <ConditionChip
              key={condition}
              label={conditionLabel(condition)}
              tone={conditionTone(condition)}
            />
          ))}
          {!disrupted && badges.map((badge) => <Badge key={badge}>{badge}</Badge>)}
        </div>
      </div>
      {body}
    </section>
  );
}
