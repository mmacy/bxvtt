import { joinList, sessionModeWhen } from '@bxvtt/shared/text';
import { useRef, useState } from 'react';
import {
  mayDecideFor,
  useGameMode,
  useIsReferee,
  useNoReferee,
  useParty,
  usePermissionContext,
  usePlayerView,
  useTableDetail,
  useTableUi,
  type CompanyEntry,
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

/** What a removal says will happen: who leaves, which retainers go with them, and whether they can come back. */
function leavingText(name: string, dead: boolean, retainers: readonly string[], onRoster: boolean): string {
  const sentences = [dead ? `${name} leaves the party for good.` : `${name} leaves the party.`];
  if (!dead)
    sentences.push(
      onRoster
        ? `If ${name} joins again later, they return as you first created them.`
        : `${name} can't join again later.`,
    );
  // The retainers come last, or "they" in the sentence before would read as them.
  if (retainers.length > 0)
    sentences.push(`${joinList(retainers)} ${retainers.length === 1 ? 'leaves' : 'leave'} too.`);
  return sentences.join(' ');
}

/**
 * The sheet header's **Retire** button for a living player character, or **Remove from party** for anyone who is dead,
 * and the dialog that confirms it and says who takes the belongings. It shows to the person who gives the orders and to
 * a referee. After the member leaves, the sheet closes and focus moves to the party panel's **Marching order** heading.
 *
 * @param person - The person the sheet shows.
 */
export function RetireMember({ person }: { person: CompanyEntry }) {
  const referee = useIsReferee();
  const noReferee = useNoReferee();
  const permission = usePermissionContext();
  const mode = useGameMode();
  const party = useParty();
  const view = usePlayerView();
  const roster = useTableDetail()?.roster ?? [];
  const closeSheet = useTableUi((s) => s.closeCharacterSheet);
  const { removeMember } = useJoinGame();
  const [open, setOpen] = useState(false);
  const [giveTo, setGiveTo] = useState(NO_ONE);
  const [refusal, setRefusal] = useState<string | null>(null);
  const keepOpen = useRef(false);

  // In a game with no referee, anyone takes out a member whom nobody plays.
  const mayRemove = person.yours || (noReferee && mayDecideFor(permission, person.id).allowed);
  if (mode === null || (!referee && !mayRemove)) return null;

  const { name, dead } = person;
  // bxapi takes a member's retainers out with them, the dead ones too, so none of them can take the belongings.
  const retainers = party.filter((other) => other.retainer?.employer_id === person.id);
  const living = party.filter(
    (other) => other.id !== person.id && !retainers.includes(other) && !other.conditions.includes('dead'),
  );
  // Only a character with a roster entry can come back. An entry with no `member_id` field comes from an old fixture.
  const onRoster = roster.some((entry) => entry.member_id === undefined || entry.member_id === person.id);
  const reason = removalUnavailable(referee, dead, mode);
  const raisable =
    dead && mode === 'town' && view?.town_healing_rejections[person.id]?.raise_dead?.length === 0;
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
    const outcome = await removeMember(person.id, taker?.id ?? null, () => {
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
        description={leavingText(
          name,
          dead,
          retainers.map((retainer) => retainer.name),
          onRoster,
        )}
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
            value={taker?.id ?? NO_ONE}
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
