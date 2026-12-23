/**
 * A normal human who has gained experience takes a class. bxapi says which classes they can take in
 * `class_choice_rejections`, which is empty during a fight. The choice waits as long as the player likes.
 */
import { classInSentence, classLabel } from '@bxvtt/shared/text';
import { useCallback, useState } from 'react';
import {
  REFEREE_RING,
  canSendCommand,
  tokenClass,
  useCombatStage,
  useEquipmentCatalog,
  usePermissionContext,
  usePerson,
  usePlayerView,
  useSendCommand,
  useSpellCatalog,
  type ClassDetail,
} from '@/app';
import { Banner, Button, Dialog, Field, RadioGroup, Select, Skeleton, TokenPortrait } from '@/ui';
import { classMagic } from '@bxvtt/shared/creation';
import { spellSlotsAt } from '../wizard/tables';
import { useFullCatalog } from './catalogs';
import { armourText, weaponText } from './classFacts';
import { useCloseWhenGone, useReturnToPerson } from './sheetFocus';
import styles from './people.module.css';

const NO_CLASSES: readonly string[] = [];

/**
 * The classes a person can take now, for someone who may choose for them.
 *
 * @returns A function that takes a party member's ID and returns class IDs. The list is empty for someone who can't take
 *   a class now, for a viewer who doesn't give their orders and isn't a referee, and while a round plays back, so it
 *   never tells how the fight ends.
 */
export function useClassChoice(): (memberId: string) => readonly string[] {
  const rejections = usePlayerView()?.class_choice_rejections;
  const permissions = usePermissionContext();
  const playing = useCombatStage((s) => s.playing);
  return useCallback(
    (memberId: string) => {
      if (playing) return NO_CLASSES;
      const open = Object.entries(rejections?.[memberId] ?? {})
        .filter(([, reasons]) => reasons.length === 0)
        .map(([classId]) => classId);
      if (open.length === 0) return NO_CLASSES;
      return canSendCommand(permissions, 'choose_class', memberId).allowed ? open : NO_CLASSES;
    },
    [rejections, permissions, playing],
  );
}

/** The spell list a new member of the class picks a first spell from, or `null` for a class that starts without one. */
function firstSpellList(detail: ClassDetail | undefined): string | null {
  const magic = classMagic(detail);
  return magic?.kind === 'arcane' && (spellSlotsAt(detail, 1)[0] ?? 0) > 0 ? magic.spellList : null;
}

export interface ChooseClassDialogProps {
  /** The normal human. */
  memberId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** The classes a normal human can take, and a magic-user's first spell. It sends `choose_class`. */
export function ChooseClassDialog(props: ChooseClassDialogProps) {
  const live = useClassChoice()(props.memberId);
  // An accepted choice reaches the game before the dialog closes, so the dialog keeps the classes it offered.
  const [held, setHeld] = useState(live);
  if (live.length > 0 && live.join() !== held.join()) setHeld(live);
  // Someone who leaves the party keeps their name here until the dialog has closed and returned focus.
  const name = usePerson(props.memberId)?.name ?? null;
  const [heldName, setHeldName] = useState(name);
  if (name !== null && name !== heldName) setHeldName(name);
  if (heldName === null || held.length === 0) return null;
  // The catalogs load only for someone who can choose.
  return <ClassForm {...props} name={heldName} offered={held} gone={live.length === 0} />;
}

function ClassForm({
  memberId,
  open,
  onOpenChange,
  name,
  offered,
  gone,
}: ChooseClassDialogProps & {
  name: string;
  offered: readonly string[];
  /** Whether the person can't take a class any more, because they took one elsewhere or a fight began. */
  gone: boolean;
}) {
  const classes = useFullCatalog('classes');
  const equipment = useEquipmentCatalog().data;
  const spells = useSpellCatalog().data;
  const { send, pending } = useSendCommand();
  const [picked, setPicked] = useState<string | null>(null);
  const [spell, setSpell] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const returnFocus = useReturnToPerson(memberId);

  // Another player's change can close a class while the dialog is open.
  const classId = picked !== null && offered.includes(picked) ? picked : null;
  const detail = classId === null ? undefined : classes.byId.get(classId);
  const spellList = firstSpellList(detail);
  const reason =
    classId === null
      ? "You haven't chosen a class."
      : spellList !== null && spell === null
        ? "You haven't chosen a first spell."
        : undefined;

  const change = (next: boolean) => {
    if (!next) {
      setPicked(null);
      setSpell(null);
      setRefusal(null);
    }
    onOpenChange(next);
  };
  useCloseWhenGone(open && gone && !pending, () => change(false));
  const choose = async () => {
    if (classId === null) return;
    setRefusal(null);
    const result = await send(
      {
        command_type: 'choose_class',
        character_id: memberId,
        class_id: classId,
        spell_ids: spellList !== null && spell !== null ? [spell] : [],
      },
      { display: 'inline' },
    );
    if (result.status === 'accepted') change(false);
    else if ('message' in result) setRefusal(result.message);
  };

  const facts = (id: string) => {
    const entry = classes.byId.get(id);
    if (entry === undefined) return classes.loading ? <Skeleton width="16em" /> : null;
    return `Hit die d${entry.hit_die}. ${armourText(entry)}. ${weaponText(entry, equipment)}.`;
  };

  return (
    <Dialog
      open={open}
      onOpenChange={change}
      title={`Choose a class for ${name}`}
      size="md"
      initialFocus={{ selector: '[role="radio"]' }}
      returnFocus={returnFocus}
      footer={
        <>
          <Button variant="ghost" onClick={() => change(false)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={pending}
            disabled={reason !== undefined}
            disabledReason={reason}
            onClick={() => void choose()}
          >
            {classId === null ? 'Choose class' : `Choose ${classInSentence(classLabel(classId))}`}
          </Button>
        </>
      }
    >
      <RadioGroup
        aria-label="Classes"
        className={styles.classes}
        value={classId ?? ''}
        onValueChange={(id) => {
          setPicked(id);
          setSpell(null);
          setRefusal(null);
        }}
        options={offered.map((id) => ({
          value: id,
          label: (
            <span className={styles.classRow}>
              <TokenPortrait
                name={classLabel(id)}
                characterClass={tokenClass(id)}
                color={REFEREE_RING}
                size={40}
                showInitials={false}
                decorative
              />
              <span className={styles.classText}>
                <span className={styles.className}>{classLabel(id)}</span>
                <span className={styles.classFacts}>{facts(id)}</span>
              </span>
            </span>
          ),
          description:
            id === classId && spellList !== null ? (
              <Field label="First spell" className={styles.spell}>
                <Select
                  value={spell ?? ''}
                  onValueChange={setSpell}
                  placeholder="Choose a spell"
                  options={(spells ?? [])
                    .filter((entry) => entry.spell_list === spellList && entry.level === 1)
                    .map((entry) => ({ value: entry.id, label: entry.name }))}
                />
              </Field>
            ) : undefined,
        }))}
      />
      <p className={styles.gear}>
        They stop using any gear the class doesn&apos;t allow, but they still carry it.
      </p>
      {refusal !== null && (
        <Banner tone="danger" title="Couldn't choose the class" className={styles.refusal}>
          {refusal}
        </Banner>
      )}
    </Dialog>
  );
}

/**
 * The banner at the top of a normal human's sheet when they can take a class.
 *
 * @param name - The normal human's name.
 * @param onChoose - Opens the dialog.
 */
export function ClassBanner({ name, onChoose }: { name: string; onChoose: () => void }) {
  return (
    <Banner
      tone="info"
      icon="plus"
      announce="none"
      title={`${name} can take a class`}
      actions={
        <Button size="sm" variant="primary" onClick={onChoose}>
          Choose a class
        </Button>
      }
    >
      They&apos;ve gained experience, so they can start at level 1 in a class you choose.
    </Banner>
  );
}
