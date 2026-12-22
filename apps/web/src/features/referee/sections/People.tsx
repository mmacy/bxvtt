/**
 * The Act tab's "Retainers and companions": one item for each person who isn't a player character, with what only the
 * referee knows about them. The referee works by person here, not by command.
 */
import { capitalizeFirst, classLevelLabel, formatCopper, termsPhrase } from '@bxvtt/shared/text';
import { useEffect } from 'react';
import { kindPhrase, PersonToken, useCompany, useDisguise, useRefereePerson, type CompanyEntry } from '@/app';
import { Accordion, Badge, SectionLabel, type AccordionItem } from '@/ui';
import { sheetClassName, type CharacterSheet, type RetainerRecord } from '../model/adventure';
import { NameComma } from '../UnavailableMark';
import type { RefereeData } from '../useReferee';
import people from './People.module.css';
import styles from './sections.module.css';

const PERSON = 'person:';

/** The value of a person's item in the Act tab's accordions. */
export function personItem(memberId: string): string {
  return `${PERSON}${memberId}`;
}

/** How many frames a request waits for the person's item, and how many the item must keep focus for. */
const WAIT_FRAMES = 300;
const HOLD_FRAMES = 4;

/** Whether an open dialog, such as the sheet that is still closing, sits between the reader and an element. */
function behindDialog(element: HTMLElement): boolean {
  return Array.from(document.querySelectorAll('[role="dialog"], [role="alertdialog"]')).some(
    (dialog) => !dialog.contains(element),
  );
}

/**
 * Moves focus to the item of the person whom another screen asked the panel to open. The item appears once the panel
 * shows the Act tab, and a dialog that closes gives focus back a moment later, so this looks on each frame until the
 * item has kept the focus.
 */
function useFocusRequestedPerson(): void {
  const request = useRefereePerson((s) => s.request);
  const done = useRefereePerson((s) => s.done);
  useEffect(() => {
    if (request === null) return;
    let frame = 0;
    let waited = 0;
    let held = 0;
    const attempt = () => {
      const trigger = Array.from(document.querySelectorAll<HTMLElement>('[data-person]'))
        .find((element) => element.dataset['person'] === request.memberId)
        ?.closest('button');
      const visible =
        trigger !== null &&
        trigger !== undefined &&
        (typeof trigger.checkVisibility !== 'function' || trigger.checkVisibility());
      if (trigger && visible && !behindDialog(trigger)) {
        if (document.activeElement === trigger) {
          held += 1;
        } else {
          held = 0;
          trigger.scrollIntoView({ block: 'start' });
          trigger.focus({ preventScroll: true });
        }
      }
      waited += 1;
      if (held >= HOLD_FRAMES || waited >= WAIT_FRAMES) done();
      else frame = requestAnimationFrame(attempt);
    };
    attempt();
    return () => cancelAnimationFrame(frame);
  }, [request, done]);
}

/** A retainer's or a companion's name as the title of their item, with their token. */
function PersonTitle({ person }: { person: CompanyEntry }) {
  return (
    <span className={styles.actionTitle} data-person={person.id}>
      <PersonToken id={person.id} person={person} size={24} />
      <span>
        {person.name}
        <NameComma />
      </span>
    </span>
  );
}

/** What stands at the end of a person's item: that they desert, their loyalty, or that they are a companion. */
function personMeta(person: CompanyEntry, retainer: RetainerRecord | undefined) {
  if (retainer === undefined) return capitalizeFirst(kindPhrase(person) ?? '');
  if (retainer.deserting)
    return (
      <Badge tone="danger" icon="footprints">
        Deserting
      </Badge>
    );
  return `Loyalty ${retainer.loyalty}`;
}

function xpShare(percent: number): string {
  return percent === 0 ? 'None' : `${percent}% of each award`;
}

/** What a retainer works for, and for whom. */
function RetainerFacts({ person, retainer }: { person: CompanyEntry; retainer: RetainerRecord }) {
  return (
    <dl className={people.facts}>
      <dt>Employer</dt>
      <dd>{person.employer}</dd>
      <dt>Pay</dt>
      <dd>{capitalizeFirst(termsPhrase(retainer.wage_cp_per_day, retainer.treasure_share_pct))}</dd>
      {(retainer.owed_cp ?? 0) > 0 && (
        <>
          <dt>Owed</dt>
          <dd>{formatCopper(retainer.owed_cp ?? 0)}</dd>
        </>
      )}
      <dt>Experience</dt>
      <dd>{xpShare(retainer.xp_share_pct)}</dd>
    </dl>
  );
}

/** What the players don't see of a companion. When a player gives the orders, the sheet has the class and hit points. */
function CompanionFacts({
  person,
  sheet,
  share,
}: {
  person: CompanyEntry;
  sheet: CharacterSheet | undefined;
  share: number | undefined;
}) {
  const disguise = useDisguise(person.id);
  return (
    <dl className={people.facts}>
      {person.member === null && sheet !== undefined && (
        <>
          <dt>Class</dt>
          <dd>{classLevelLabel(sheet.level, sheetClassName(sheet))}</dd>
          {disguise !== null && (
            <>
              <dt>Players see</dt>
              <dd>{disguise.shown}</dd>
            </>
          )}
          <dt>Hit points</dt>
          <dd>
            {sheet.current_hp} of {sheet.max_hp}
          </dd>
        </>
      )}
      {share !== undefined && (
        <>
          <dt>Experience</dt>
          <dd>{xpShare(share)}</dd>
        </>
      )}
    </dl>
  );
}

export interface PeopleGroupProps {
  data: RefereeData;
  /** The open item of the Act tab, which every group shares. */
  open: string;
  onOpenChange: (value: string) => void;
}

/** The group of the retainers and companions in the party, in marching order. */
export function PeopleGroup({ data, open, onOpenChange }: PeopleGroupProps) {
  const company = useCompany();
  useFocusRequestedPerson();
  const party = data.state?.party;
  const items = company
    .filter((person) => person.kind !== 'player_character')
    .map((person): AccordionItem => {
      const retainer = party?.retainers?.find((record) => record.member_id === person.id);
      const value = personItem(person.id);
      return {
        value,
        title: <PersonTitle person={person} />,
        meta: personMeta(person, retainer),
        content:
          open !== value ? null : retainer !== undefined ? (
            <RetainerFacts person={person} retainer={retainer} />
          ) : (
            <CompanionFacts
              person={person}
              sheet={party?.members.find((member) => member.id === person.id)}
              share={party?.companions?.find((record) => record.member_id === person.id)?.xp_share_pct}
            />
          ),
      };
    });
  if (items.length === 0) return null;
  return (
    <section aria-label="Retainers and companions">
      <SectionLabel level={3}>Retainers and companions</SectionLabel>
      <Accordion type="single" value={open} onValueChange={onOpenChange} items={items} />
    </section>
  );
}
