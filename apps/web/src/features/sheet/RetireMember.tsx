import type { MemberView } from '@bxvtt/shared/bxapi';
import { sessionModeWhen } from '@bxvtt/shared/text';
import { useRef, useState } from 'react';
import {
  useGameMode,
  useIsReferee,
  useParty,
  usePlayerView,
  useSeats,
  useTableUi,
  useTableUser,
} from '@/app';
import { Banner, Button, ConfirmDialog, Field, Select } from '@/ui';
import { focusWhenSettled, marchingOrderHeading } from './focusAfter';
import { useJoinGame } from './joinGame';

/** The select's value for "No one", which no member ID can be. */
const NO_ONE = '__no_one__';

/** The modes in which a member can leave the party. bxapi's `remove_member` names the same two. */
const REMOVE_MODES = ['town', 'exploring'];

/**
 * Why the viewer can't retire or remove a member now, or `undefined` when they can. A player retires a living
 * character in town and removes a dead one in town or while exploring. A referee does either in both.
 *
 * @param referee - Whether the viewer is a referee.
 * @param dead - Whether the member is dead.
 * @param mode - The game's mode.
 */
export function removalUnavailable(referee: boolean, dead: boolean, mode: string): string | undefined {
  if (!referee && !dead && mode !== 'town') return 'You can retire a character only in town.';
  if (!REMOVE_MODES.includes(mode)) return `You can't remove a party member ${sessionModeWhen(mode)}.`;
  return undefined;
}

/**
 * The sheet header's **Retire** button for a living member, or **Remove from party** for a dead one, and the dialog
 * that confirms it and says who takes the belongings. It shows to the member's player and to a referee. After the
 * member leaves, the sheet closes and focus moves to the party panel's **Marching order** heading.
 *
 * @param member - The member the sheet shows.
 */
export function RetireMember({ member }: { member: MemberView }) {
  const referee = useIsReferee();
  const me = useTableUser();
  const seats = useSeats();
  const mode = useGameMode();
  const party = useParty();
  const view = usePlayerView();
  const closeSheet = useTableUi((s) => s.closeCharacterSheet);
  const { removeMember } = useJoinGame();
  const [open, setOpen] = useState(false);
  const [giveTo, setGiveTo] = useState(NO_ONE);
  const [refusal, setRefusal] = useState<string | null>(null);
  const keepOpen = useRef(false);

  const yours = me !== null && seats.some((seat) => seat.member_id === member.id && seat.user_id === me.id);
  if (mode === null || (!referee && !yours)) return null;

  const name = member.name;
  const dead = member.conditions.includes('dead');
  const living = party.filter((other) => other.id !== member.id && !other.conditions.includes('dead'));
  const reason = removalUnavailable(referee, dead, mode);
  const raisable =
    dead && mode === 'town' && view?.town_healing_rejections[member.id]?.raise_dead?.length === 0;
  const taker = living.find((other) => other.id === giveTo) ?? null;
  const hint =
    taker !== null
      ? `${taker.name} takes everything ${name} carries.`
      : dead
        ? `Everything ${name} carries leaves the game.`
        : `${name} takes everything they carry.`;

  const start = () => {
    // A retirement keeps the belongings with the character, and a dead member's go to the first living member.
    setGiveTo(dead ? (living[0]?.id ?? NO_ONE) : NO_ONE);
    setRefusal(null);
    setOpen(true);
  };

  const confirm = async () => {
    setRefusal(null);
    const outcome = await removeMember(member.id, taker?.id ?? null, () => {
      closeSheet();
      focusWhenSettled(marchingOrderHeading);
    });
    if (outcome.status === 'refused') {
      setRefusal(outcome.sentence);
      // The dialog closes when its confirm settles, so the refusal keeps it open for another choice.
      keepOpen.current = true;
    }
  };

  return (
    <>
      <Button
        size="sm"
        variant="secondary"
        disabled={reason !== undefined}
        disabledReason={reason}
        onClick={start}
      >
        {dead ? 'Remove from party' : 'Retire'}
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={(next) => {
          if (!next && keepOpen.current) {
            keepOpen.current = false;
            return;
          }
          setOpen(next);
        }}
        tone="danger"
        title={dead ? `Remove ${name} from the party?` : `Retire ${name}?`}
        description={
          dead
            ? `${name} leaves the party for good.`
            : `${name} leaves the party. If ${name} joins again later, they return as you first created them.`
        }
        confirmLabel={dead ? `Remove ${name}` : `Retire ${name}`}
        onConfirm={confirm}
      >
        {refusal !== null && (
          <Banner tone="warning" title={`Couldn't remove ${name}`}>
            {refusal}
          </Banner>
        )}
        {raisable && <p>The temple can raise {name} from the dead.</p>}
        <Field label={`Give ${name}'s belongings to`} hint={hint}>
          <Select
            value={giveTo}
            onValueChange={setGiveTo}
            options={[
              ...living.map((other) => ({ value: other.id, label: other.name })),
              { value: NO_ONE, label: 'No one' },
            ]}
          />
        </Field>
      </ConfirmDialog>
    </>
  );
}
