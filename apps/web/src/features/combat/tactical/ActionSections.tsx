/**
 * The turn panel's sections after the attacks: magic and items (spec 3.5), then the other actions: hide, doors,
 * exits, a blow at a body, handing an item over, waking a sleeper, and readying an item. A button exists only for an
 * option that the member's turn preview lists, and a magic option that the session can't take shows its reason.
 */
import type { TacticalTurnPreview } from '@bxvtt/shared/bxapi';
import { useEffect } from 'react';
import { capitalizeFirst, itemName, memberName } from '@bxvtt/shared/text';
import { catalogUsage } from '@bxvtt/shared/protocol';
import { useSpellDetail, useTextContext } from '@/app';
import { Button, DropdownMenu, type IconName, type MenuEntry } from '@/ui';
import {
  bodyAttackLabel,
  doorLabel,
  exitLabel,
  giveOptions,
  groupLabel,
  itemKindOf,
  magicGroups,
  modeLabel,
  readyItemOptions,
  startable,
  wakeTargets,
  why,
  type MagicGroup,
} from './actions';
import { readyingIsFree } from '../FreeReady';
import { memberGear, putAwayNote, readyTitle, type ActingMember } from '../model';
import { deadOf } from './pick';
import { useTacticalUi } from './state';
import { useShownEncounter, useShownGame, useTacticalView } from './hooks';
import { doorways, exitEnds } from './tactics';
import { useTurnActions, type TurnActions } from './useTurnActions';
import styles from './actions.module.css';

const MAGIC_ICONS: Record<MagicGroup['kind'], IconName> = {
  cast: 'spell',
  read: 'scroll',
  use: 'wand',
  drink: 'potion',
  give_drink: 'potion',
  throw: 'target',
  turn_undead: 'sun',
  wake: 'bell',
  give: 'hand',
  ready: 'weapon-dagger',
};

/**
 * One magic button, or a menu where the spell has several usages or the potion has several drinkers. The dead have no
 * figure on the board, so a menu names those whom an option such as *raise dead* offers.
 */
function MagicButton({ group, turn }: { group: MagicGroup; turn: TurnActions }) {
  const ctx = useTextContext();
  const view = useShownGame()?.view;
  const label = groupLabel(group, ctx);
  const icon = MAGIC_ICONS[group.kind];
  const spell = useSpellDetail(group.option.spell_id ?? null).data;
  const reasonOf = (option: MagicGroup['option']) =>
    !startable(option) && option.rejection ? capitalizeFirst(why(option.rejection, ctx)) : null;

  if (group.kind === 'give_drink') {
    const items: MenuEntry[] = group.option.targets.map((target) => ({
      label: memberName(target, ctx),
      onSelect: () => turn.giveToDrink(group.option, target),
    }));
    return (
      <>
        {group.option.accepted_untargeted && (
          <Button
            size="sm"
            variant="secondary"
            icon="potion"
            disabled={turn.pending}
            onClick={() => turn.chooseMagic(group.option)}
          >
            {groupLabel({ ...group, kind: 'drink' }, ctx)}
          </Button>
        )}
        <DropdownMenu
          items={items}
          trigger={
            <Button size="sm" variant="secondary" icon={icon} iconEnd="chevron-down" disabled={turn.pending}>
              {label}
            </Button>
          }
        />
      </>
    );
  }

  const dead = deadOf(view);
  const raised = group.options.flatMap((option) =>
    option.targets.filter((id) => dead.has(id)).map((target) => ({ option, target })),
  );
  // bxapi also lists the living for a usage that restores life, which does nothing for them.
  const others = group.options.filter((option) => {
    if (catalogUsage(spell, option.spell_mode, option.reversed)?.effect?.kind === 'restore_life')
      return false;
    return option.targets.length === 0 || option.targets.some((id) => !dead.has(id));
  });
  const choices = raised.length === 0 && others.length === 0 ? group.options : others;

  if (raised.length > 0 || choices.length > 1) {
    const items: MenuEntry[] = [
      ...raised.map(({ option, target }) => ({
        label: memberName(target, ctx),
        onSelect: () => turn.chooseMagic(option, target),
      })),
      ...choices.map((option) => {
        const reason = reasonOf(option);
        return {
          label: modeLabel(option, view, ctx),
          disabled: reason !== null,
          disabledReason: reason,
          onSelect: () => turn.chooseMagic(option),
        };
      }),
    ];
    return (
      <DropdownMenu
        items={items}
        trigger={
          <Button size="sm" variant="secondary" icon={icon} iconEnd="chevron-down" disabled={turn.pending}>
            {label}
          </Button>
        }
      />
    );
  }

  const option = choices[0] ?? group.option;
  const reason = reasonOf(option);
  return (
    <Button
      size="sm"
      variant="secondary"
      icon={icon}
      disabled={turn.pending || reason !== null}
      disabledReason={turn.pending ? null : reason}
      onClick={() => turn.chooseMagic(option)}
    >
      {label}
    </Button>
  );
}

/** One button for each magic option the preview lists, apart from handing an item over, waking, and readying. */
export function MagicSection({ member, preview }: { member: ActingMember; preview: TacticalTurnPreview }) {
  const ctx = useTextContext();
  const turn = useTurnActions(member.id, preview);
  const groups = magicGroups(preview.magic, (option) => itemKindOf(member, option.item_id, ctx));
  if (groups.length === 0) return null;
  return (
    <div className={styles.group}>
      {groups.map((group) => (
        <MagicButton
          key={[group.kind, group.option.item_id, group.option.spell_id, group.option.reversed].join(':')}
          group={group}
          turn={turn}
        />
      ))}
    </div>
  );
}

/** Hide, doors, exits, bodies, handing an item over, waking a sleeper, and readying an item. */
export function OtherActions({ member, preview }: { member: ActingMember; preview: TacticalTurnPreview }) {
  const ctx = useTextContext();
  const turn = useTurnActions(member.id, preview);
  const view = useTacticalView();
  const ways = doorways(preview.exits, view ? exitEnds(view, preview) : undefined);
  const showSquare = useTacticalUi((s) => s.setPreviewSquare);
  const hasWays = ways.length > 0;
  // A button that goes away while the person is on it takes its highlight with it.
  useEffect(() => {
    if (!hasWays) showSquare(null);
    return () => showSquare(null);
  }, [hasWays, showSquare]);
  const gifts: MenuEntry[] = giveOptions(preview).flatMap((option) =>
    option.targets.map((target) => ({
      label: `${capitalizeFirst(option.item_id ? itemName(option.item_id, ctx) : 'an item')} to ${memberName(target, ctx)}`,
      onSelect: () => turn.give(option, target),
    })),
  );
  const blows: MenuEntry[] = preview.body_attacks.map((attack) => ({
    label: bodyAttackLabel(attack, ctx),
    onSelect: () => turn.strikeBody(attack),
  }));
  const wakes = wakeTargets(preview);
  // One entry for each item the preview lists, named as the Item and Give tabs name it, with what goes back in the
  // pack. A refused one says why first. Where readying is free, the member's card offers it instead, although the
  // preview still lists the readyings that take the action.
  const gear = memberGear(member, ctx);
  const free = readyingIsFree(useShownEncounter());
  const readies: MenuEntry[] = (free ? [] : readyItemOptions(preview)).map((option) => {
    const reason =
      !startable(option) && option.rejection ? capitalizeFirst(why(option.rejection, ctx)) : null;
    return {
      label: option.item_id ? readyTitle(option.item_id, gear, ctx) : 'An item',
      description: putAwayNote(
        option.puts_away,
        ctx,
        reason === null ? null : (option.rejection?.code ?? null),
      ),
      disabled: reason !== null,
      disabledReason: reason,
      onSelect: () => turn.chooseMagic(option),
    };
  });
  if (
    !preview.can_hide &&
    preview.doors.length === 0 &&
    ways.length === 0 &&
    blows.length === 0 &&
    gifts.length === 0 &&
    wakes.length === 0 &&
    readies.length === 0
  )
    return null;
  return (
    <div className={styles.group}>
      {preview.can_hide && (
        <Button size="sm" variant="secondary" icon="eye-off" disabled={turn.pending} onClick={turn.hide}>
          Hide in shadows
        </Button>
      )}
      {preview.doors.map((door) => (
        <Button
          key={`${door.action}:${door.door_side}`}
          size="sm"
          variant="secondary"
          icon={door.action === 'open_door' ? 'door-open' : 'door'}
          disabled={turn.pending}
          onClick={() => turn.door(door)}
        >
          {doorLabel(door)}
        </Button>
      ))}
      {ways.map((way) => (
        <Button
          key={`${way.best.exit}:${way.best.square.join(',')}`}
          size="sm"
          variant="secondary"
          icon="log-out"
          disabled={turn.pending}
          onClick={() => turn.exit(way.best)}
          onFocus={() => showSquare(way.best.square)}
          onBlur={() => showSquare(null)}
          onPointerEnter={() => showSquare(way.best.square)}
          onPointerLeave={() => showSquare(null)}
        >
          {exitLabel(way.side, way.end)}
        </Button>
      ))}
      {wakes.map(({ option, target }) => (
        <Button
          key={`wake:${target}`}
          size="sm"
          variant="secondary"
          icon="bell"
          disabled={turn.pending}
          onClick={() => turn.wake(option, target)}
        >
          {`Wake ${memberName(target, ctx)}`}
        </Button>
      ))}
      {blows.length > 0 && (
        <DropdownMenu
          items={blows}
          trigger={
            <Button size="sm" variant="secondary" icon="skull" iconEnd="chevron-down" disabled={turn.pending}>
              Strike a body
            </Button>
          }
        />
      )}
      {gifts.length > 0 && (
        <DropdownMenu
          items={gifts}
          trigger={
            <Button size="sm" variant="secondary" icon="hand" iconEnd="chevron-down" disabled={turn.pending}>
              Give an item
            </Button>
          }
        />
      )}
      {readies.length > 0 && (
        <DropdownMenu
          items={readies}
          trigger={
            <Button
              size="sm"
              variant="secondary"
              icon="weapon-dagger"
              iconEnd="chevron-down"
              disabled={turn.pending}
            >
              Ready an item
            </Button>
          }
        />
      )}
    </div>
  );
}

/** Magic and items, then the other actions, as the turn preview lists them. */
export function ActionSections({ member, preview }: { member: ActingMember; preview: TacticalTurnPreview }) {
  return (
    <>
      <MagicSection member={member} preview={preview} />
      <OtherActions member={member} preview={preview} />
    </>
  );
}
