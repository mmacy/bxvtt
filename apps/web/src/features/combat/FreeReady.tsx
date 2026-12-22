/**
 * Readying a weapon or shield for free, at a table whose game has `readying_takes_action` off. The battle composer
 * and the grid's turn panel each show {@link FreeReadyButton} beside the member's own header, so a readying never
 * sits among the member's actions. The game's setting comes from the encounter view alone, never from the table's
 * settings, because a game keeps the ruleset it started with.
 */
import type { EncounterView, ReadyItemOption } from '@bxvtt/shared/bxapi';
import { describeEvents, describeRejection, type TextContext } from '@bxvtt/shared/text';
import { useEffect, useRef, useState } from 'react';
import {
  canSendCommand,
  toParamMap,
  usePermissionContext,
  useSendCommand,
  useTextContext,
  type SendResult,
} from '@/app';
import { Button, DropdownMenu, type MenuEntry } from '@/ui';
import { memberGear, putAwayNote, readyOptions, readyTitle, type ActingMember } from './model';

/**
 * Whether readying is free in the game: the encounter view's `readying_takes_action` is `false`. A view without the
 * field, from a bxapi before 0.22.0, reads as readying that takes the action.
 *
 * @param encounter - The encounter view, if any.
 */
export function readyingIsFree(encounter: EncounterView | null | undefined): boolean {
  return encounter?.readying_takes_action === false;
}

/** One entry of the free ready menu. */
export interface FreeReadyEntry {
  itemId: string;
  label: string;
  /** What readying puts back in the pack, such as "Puts away the sword.", or `null`. */
  description: string | null;
  /** bxapi's first reason for refusing the readying, or `null` when it accepts it. */
  reason: string | null;
}

/** The free ready menu of one member: an entry for each item, and the reason that refuses them all, if one does. */
export interface FreeReadyMenu {
  entries: FreeReadyEntry[];
  /** The first rejection every entry shares, such as "Wren is confused.", or `null`. */
  sharedReason: string | null;
}

/**
 * Builds a member's free ready menu from bxapi's `ready_items`, in pack order. When every entry has the same first
 * rejection, with the same code and params, that rejection's text is the menu's shared reason.
 *
 * @param options - The member's entries in `encounter.ready_items`.
 * @param member - The member.
 * @param ctx - The text context.
 */
export function freeReadyMenu(
  options: readonly ReadyItemOption[],
  member: ActingMember,
  ctx: TextContext,
): FreeReadyMenu {
  const gear = memberGear(member, ctx);
  const entries = options.map((option) => {
    const [first] = option.rejections;
    return {
      itemId: option.item_id,
      label: readyTitle(option.item_id, gear, ctx),
      description: putAwayNote(option.puts_away, ctx, first?.code ?? null),
      reason: first ? describeRejection({ code: first.code, params: toParamMap(first.params) }, ctx) : null,
    };
  });
  const firsts = options.map((option) => option.rejections[0]);
  const [head] = firsts;
  const key = (rejection: (typeof firsts)[number]) =>
    rejection === undefined ? null : JSON.stringify([rejection.code, rejection.params]);
  const shared =
    head !== undefined &&
    firsts.every((rejection) => rejection !== undefined && key(rejection) === key(head));
  return { entries, sharedReason: shared ? (entries[0]?.reason ?? null) : null };
}

/**
 * The sentence the feed gives an accepted readying, such as "Wren readies a short bow and puts away the shield.", or
 * `null` when the answer has no `item_readied` event.
 *
 * @param result - The accepted command's answer.
 * @param ctx - The text context.
 */
export function readiedSentence(result: SendResult, ctx: TextContext): string | null {
  if (result.status !== 'accepted') return null;
  const readied = result.result.events.filter((event) => event.event_type === 'item_readied');
  const lines = describeEvents(readied, ctx, { only: 'player' });
  return lines.length === 0 ? null : lines.map((line) => line.text).join(' ');
}

export interface FreeReadyButtonProps {
  member: ActingMember;
  encounter: EncounterView;
  /** Whether the surface waits, such as for a command or for choices older than the game. The trigger waits too. */
  waiting?: boolean;
  /** Shows bxapi's refusal, or clears it with `null` as a readying goes out. */
  onRefusal: (message: string | null) => void;
  /** Announces the feed's sentence for an accepted readying, once, politely. */
  onAnnounce: (sentence: string) => void;
  /**
   * Moves focus somewhere useful when an accepted readying leaves nothing to ready, so the trigger goes away. It runs
   * once the surface stops waiting, so the controls it can focus are enabled.
   */
  onTriggerGone: () => void;
}

/**
 * The **Ready an item** trigger and its menu, for a member at a table where readying is free. It shows only while
 * readying is free, bxapi lists at least one item for the member, and the viewer can send `ready_item` for the
 * member. Choosing an entry sends the command at once. When every entry has the same first rejection, the trigger is
 * unavailable with that reason instead.
 */
export function FreeReadyButton({
  member,
  encounter,
  waiting = false,
  onRefusal,
  onAnnounce,
  onTriggerGone,
}: FreeReadyButtonProps) {
  const ctx = useTextContext();
  const permissions = usePermissionContext();
  const { send } = useSendCommand();
  const [sending, setSending] = useState(false);
  // Set by an accepted readying until focus is back, because a trigger that waits is disabled and loses focus.
  const refocus = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const options = readyOptions(encounter, member.id);
  const shown =
    readyingIsFree(encounter) &&
    options.length > 0 &&
    canSendCommand(permissions, 'ready_item', member.id).allowed;
  // Once the surface settles after an accepted readying, focus goes back to the trigger, or elsewhere when it's gone.
  useEffect(() => {
    if (!refocus.current || waiting || sending) return;
    refocus.current = false;
    if (shown && trigger.current !== null) trigger.current.focus();
    else onTriggerGone();
  }, [waiting, sending, shown, onTriggerGone]);
  if (!shown) return null;
  const menu = freeReadyMenu(options, member, ctx);

  const ready = async (itemId: string) => {
    if (sending || waiting) return;
    onRefusal(null);
    setSending(true);
    const result = await send(
      { command_type: 'ready_item', character_id: member.id, item_id: itemId },
      { display: 'inline' },
    );
    // Set before the render that ends the wait, so the effect after it sees the readying.
    if (result.status === 'accepted') refocus.current = true;
    setSending(false);
    if (result.status === 'accepted') {
      const sentence = readiedSentence(result, ctx);
      if (sentence !== null) onAnnounce(sentence);
    } else if (result.status === 'refused' || result.status === 'error') onRefusal(result.message);
  };

  const items: MenuEntry[] = menu.entries.map((entry) => ({
    label: entry.label,
    description: entry.description,
    disabled: entry.reason !== null,
    disabledReason: entry.reason,
    onSelect: () => void ready(entry.itemId),
  }));
  const refused = menu.sharedReason !== null;
  return (
    <DropdownMenu
      items={items}
      trigger={
        <Button
          ref={trigger}
          size="sm"
          variant="ghost"
          icon="weapon-dagger"
          iconEnd="chevron-down"
          loading={sending}
          disabled={refused || waiting}
          disabledReason={refused ? menu.sharedReason : null}
          tooltip={refused || waiting ? undefined : 'Readying takes no time.'}
        >
          Ready an item
        </Button>
      }
    />
  );
}
