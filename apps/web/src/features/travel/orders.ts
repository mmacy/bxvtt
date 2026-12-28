/** Whether the party can take an order on the map of the country, and why not. */
import type { Rejection } from '@bxvtt/shared/bxapi';
import { describeRejectionsText } from '@bxvtt/shared/text';
import { useCallback } from 'react';
import { canSendCommand, usePermissionContext, useTextContext } from '@/app';

/**
 * Says why an order can't be given: the first reason in the player view's own list for it, which holds for everyone, and
 * then whether this person may give it.
 *
 * @returns A function of the command and its rejections from the view. It returns `null` for an order that can go.
 */
export function useOrderRefusal(): (command: string, rejections?: readonly Rejection[]) => string | null {
  const permissions = usePermissionContext();
  const ctx = useTextContext();
  return useCallback(
    (command, rejections = []) =>
      rejections.length > 0
        ? describeRejectionsText(rejections.slice(0, 1), ctx, { command })
        : canSendCommand(permissions, command).reason,
    [permissions, ctx],
  );
}
