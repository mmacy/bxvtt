/** The chain that rests the party for a night and then prepares each caster's spells. */
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useParty, useSendCommand } from '@/app';
import { PrepareSpellsDialog } from '@/features/sheet';
import { useRest, type StepResult } from './RestAndPrepare';
import type { SpellPlan } from './spellPlans';

const DONE: StepResult = { ok: true, lines: [] };

/** A caster whose spells the reader is choosing. */
interface Choosing {
  memberId: string;
  answer: (prepared: boolean) => void;
}

/**
 * Rests the party for a night when a caster has to sleep first, and then prepares each caster's spells. It stops at the
 * first refusal, and when the reader closes the dialog that chooses a caster's spells.
 *
 * @param returnFocus - The control that focus returns to when that dialog closes.
 * @returns `prepare(plans)`, whether the chain is running, and the dialog to render while a caster has a choice.
 */
export function usePreparation(returnFocus: RefObject<HTMLElement | null>): {
  prepare: (plans: readonly SpellPlan[]) => Promise<StepResult>;
  preparing: boolean;
  dialog: ReactNode;
} {
  const { rest } = useRest();
  const { send } = useSendCommand();
  const party = useParty();
  const [preparing, setPreparing] = useState(false);
  const [choosing, setChoosing] = useState<Choosing | null>(null);
  // A chain that is still waiting for a choice ends when its screen goes.
  const open = useRef<Choosing | null>(null);
  useEffect(() => () => open.current?.answer(false), []);

  const choose = useCallback(
    (memberId: string) =>
      new Promise<boolean>((resolve) => {
        const next: Choosing = {
          memberId,
          answer: (prepared) => {
            open.current = null;
            setChoosing(null);
            resolve(prepared);
          },
        };
        open.current = next;
        setChoosing(next);
      }),
    [],
  );

  const prepare = useCallback(
    async (plans: readonly SpellPlan[]): Promise<StepResult> => {
      setPreparing(true);
      try {
        if (plans.some(({ member }) => member.needs_sleep_to_prepare)) {
          const rested = await rest('night');
          if (!rested.ok) return rested;
        }
        for (const { member, spells } of plans) {
          if (spells === null) {
            if (!(await choose(member.id))) return { ok: false, message: null };
            continue;
          }
          const result = await send(
            {
              command_type: 'prepare_spells',
              character_id: member.id,
              selections: spells.map((id) => ({ spell_id: id })),
            },
            { display: 'inline' },
          );
          if (result.status === 'accepted') continue;
          return { ok: false, message: result.status === 'conflict' ? null : result.message };
        }
        return DONE;
      } finally {
        setPreparing(false);
      }
    },
    [rest, send, choose],
  );

  const chooser = choosing === null ? undefined : party.find((member) => member.id === choosing.memberId);
  return {
    prepare,
    preparing,
    dialog:
      choosing !== null && chooser !== undefined ? (
        <PrepareSpellsDialog
          key={chooser.id}
          member={chooser}
          returnFocus={returnFocus}
          onClose={choosing.answer}
        />
      ) : null,
  };
}
