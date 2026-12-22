/**
 * The sheet of a companion the referee controls. The players see what their characters can see of the companion, and a
 * referee with the lens on sees the whole character.
 */
import type { CompanionView } from '@bxvtt/shared/bxapi';
import { classInSentence, joinList, withArticle } from '@bxvtt/shared/text';
import { useMemo } from 'react';
import {
  PersonToken,
  kindPhrase,
  memberClassName,
  useDisguise,
  useRefereePerson,
  useRefereeState,
  useTableUi,
  useTextContext,
  type ObservedCompanion,
} from '@/app';
import { Badge, Button, Parchment } from '@/ui';
import { useClassDetail } from './catalogs';
import { readEntry, sheetFromTruth, uniqueConditions, type ItemSlot, type SheetModel } from './model';
import { PersonActions } from './PersonActions';
import { RefereeNotes } from './RefereeNotes';
import { RuleLink } from './RuleLink';
import {
  AbilityScores,
  Conditions,
  SavingThrows,
  SheetHeader,
  SheetName,
  ThiefSkills,
  VitalsRow,
  XpProgress,
} from './SheetSections';
import { ReadOnlyInventory, ReadOnlySpells } from './StoredSheet';
import peopleStyles from './people.module.css';
import styles from './sheet.module.css';

/** The sheet of a companion the referee controls, inside the character sheet's drawer. */
export function CompanionSheet({ person }: { person: ObservedCompanion }) {
  const truth = useRefereeState()?.party.members.find((member) => member.id === person.id) ?? null;
  return (
    <div className={styles.sheetScroll}>
      <Parchment variant="plain" className={styles.sheetPaper}>
        {truth === null ? <ObservedSheet person={person} /> : <TrueSheet person={person} truth={truth} />}
      </Parchment>
    </div>
  );
}

function ObservedSheet({ person }: { person: ObservedCompanion }) {
  const { companion, name } = person;
  const ctx = useTextContext();
  const itemName = (value: unknown, slot: ItemSlot) => readEntry(value, slot, 0, ctx)?.name ?? null;
  const inHand = companion.wielded
    .map((item) => itemName(item, 'wielded'))
    .filter((item): item is string => item !== null);
  const rows: Array<[label: string, value: string]> = [
    ['In hand', inHand.length === 0 ? 'Nothing' : joinList(inHand)],
    ['Armour', itemName(companion.worn_armour, 'armour') ?? 'None'],
    ['Shield', itemName(companion.shield, 'shield') ?? 'None'],
  ];
  const conditions = uniqueConditions([...companion.conditions, ...(companion.dead ? ['dead'] : [])]);
  return (
    <>
      <header className={styles.header}>
        <PersonToken id={person.id} person={person} size={64} />
        <div className={styles.headerText}>
          <SheetName name={name} />
          <p className={styles.classLine}>
            <RuleLink entry={{ kind: 'classes', id: companion.class_id }}>
              {memberClassName(companion)}
            </RuleLink>
            , {kindPhrase(person)}
          </p>
          <OrdersSentence name={name} />
        </div>
        <div className={styles.headerActions}>
          <PersonActions person={person} />
        </div>
      </header>
      <section className={styles.section} aria-labelledby="sheet-observed">
        <h3 id="sheet-observed" className={styles.sectionTitle}>
          What you can see
        </h3>
        <dl className={styles.modifierList}>
          {rows.map(([label, value]) => (
            <div key={label} className={styles.modifierRow}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <Conditions conditions={conditions} compact />
      </section>
    </>
  );
}

/** The orders line, which is also why the players see no more of the companion. */
function OrdersSentence({ name }: { name: string }) {
  return <p className={styles.note}>The referee controls {name}.</p>;
}

type Truth = Parameters<typeof sheetFromTruth>[0];

function TrueSheet({ person, truth }: { person: ObservedCompanion; truth: Truth }) {
  const ctx = useTextContext();
  const disguise = useDisguise(person.id);
  // An adventure's own class has its table in the character, because the rules catalog doesn't list it.
  const detail = useClassDetail(truth.custom_class ? null : truth.class_id).data;
  const progression = truth.custom_class?.progression ?? detail?.progression;
  const model = useMemo((): SheetModel => {
    const sheet = sheetFromTruth(truth, progression, ctx);
    const skills = (truth.custom_class ?? detail)?.thief_skills.find((row) => row.level === truth.level);
    if (skills) {
      const { level: _level, ...rest } = skills;
      sheet.thiefSkills = Object.fromEntries(
        Object.entries(rest).filter((entry): entry is [string, number] => typeof entry[1] === 'number'),
      );
    }
    return sheet;
  }, [truth, progression, detail, ctx]);
  return (
    <>
      <SheetHeader
        model={model}
        token={<PersonToken id={person.id} person={person} size={64} />}
        controller={
          <div>
            {disguise !== null && (
              <p className={peopleStyles.disguise}>
                The players see {person.name} as {withArticle(classInSentence(disguise.shown))}.
                <Badge tone="referee" appearance="outline">
                  Referee lens
                </Badge>
              </p>
            )}
            <OrdersSentence name={person.name} />
          </div>
        }
        actions={
          <>
            <RefereePanelButton companion={person.companion} />
            <PersonActions person={person} />
          </>
        }
      />
      <VitalsRow model={model} />
      <XpProgress model={model} />
      <Conditions conditions={model.conditions} compact />
      <AbilityScores model={model} />
      <div className={styles.columns}>
        <div className={styles.column}>
          <ReadOnlyInventory model={model} empty="No equipment." />
        </div>
        <div className={styles.column}>
          <SavingThrows model={model} />
          <ThiefSkills skills={model.thiefSkills} />
          <ReadOnlySpells model={model} />
        </div>
      </div>
      <RefereeNotes memberId={person.id} />
    </>
  );
}

/** Opens the companion in the referee panel, which the sheet covers, so the sheet closes first. */
function RefereePanelButton({ companion }: { companion: CompanionView }) {
  const show = useRefereePerson((s) => s.show);
  const closeSheet = useTableUi((s) => s.closeCharacterSheet);
  return (
    <Button
      size="sm"
      variant="secondary"
      aria-label={`Referee panel for ${companion.name}`}
      onClick={() => {
        closeSheet();
        show(companion.id);
      }}
    >
      Referee panel
    </Button>
  );
}
