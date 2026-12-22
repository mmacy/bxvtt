/** The people the adventure gives the party: the characters who can join it, and those for hire in the town. */
import type { ReactNode } from 'react';
import type { AdventureBookPlace } from '@/app';
import {
  capitalizeFirst,
  classInSentence,
  classLevelLabel,
  formatInteger,
  itemList,
  joinList,
  sharePhrase,
  termsPhrase,
  wagePhrase,
  withArticle,
  type TextContext,
} from '@bxvtt/shared/text';
import { Badge, LinkButton } from '@/ui';
import {
  className,
  type CharacterSpec,
  type RetainerCandidate,
  type TownRetainers,
} from '../model/adventure';
import { scoresPhrase } from '../sections/PeopleNow';
import type { FindTerms } from '../sections/TextMarks';
import { entryId, headingId, type BookPage } from './model';
import { list, text } from './offered';
import { OwnedText } from './Owned';
import styles from './book.module.css';

/** What someone brings: the author's list, or the class's usual gear when the author left it out. */
function gearText(ids: readonly string[] | null | undefined, ctx: TextContext): string {
  if (ids === null || ids === undefined) return 'Usual for their class';
  // bxapi gives one lot of each item, so a torch in the list is six torches.
  return ids.length === 0 ? 'None' : capitalizeFirst(joinList(itemList(ids, ctx, { lots: true })));
}

/** What someone for hire asks. bxapi alone knows the usual wage and share, so the text says "usual" for those. */
export function asksText(
  candidate: Pick<RetainerCandidate, 'wage_cp_per_day' | 'treasure_share_pct'>,
): string {
  const wage = candidate.wage_cp_per_day ?? null;
  const share = candidate.treasure_share_pct ?? null;
  if (wage !== null && share !== null) return capitalizeFirst(termsPhrase(wage, share));
  if (share !== null) return `The usual wage and ${sharePhrase(share)}`;
  if (wage !== null) return `${capitalizeFirst(wagePhrase(wage))} and the usual share of treasure`;
  return 'Usual terms';
}

/** What a search costs, and how many people it finds besides the ones the adventure names. */
export function searchText(retainers: TownRetainers): string {
  const fee = retainers.search_fee_gp;
  const cost =
    fee === 0
      ? 'Looking for retainers takes a day.'
      : `Looking for retainers takes a day and costs ${formatInteger(fee)} gp.`;
  const dice = retainers.applicants_dice;
  // An author writes dice that can't roll above 0, such as 1d4-4, for a town where only the named people answer.
  const parts = /^(\d*)d(\d+)-(\d+)$/i.exec(dice);
  if (parts !== null && Number(parts[1] === '' ? 1 : parts[1]) * Number(parts[2]) <= Number(parts[3]))
    return cost;
  const shown = dice.replaceAll('-', '\u2212');
  return list(retainers.candidates).length > 0
    ? `${cost} It also finds ${shown} other people.`
    : `${cost} It finds ${shown} people.`;
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt> <dd>{children}</dd>
    </div>
  );
}

/** The characters who can join the party, in the order the adventure lists them. */
export function Companions({
  page,
  roster,
  terms,
  ctx,
  onGo,
}: {
  page: Extract<BookPage, { kind: 'companions' }>;
  roster: Extract<BookPage, { kind: 'roster' }> | null;
  terms: FindTerms;
  ctx: TextContext;
  onGo: (place: AdventureBookPlace) => void;
}) {
  return (
    <>
      {page.characters.map((character) => {
        const id = headingId(page.id, entryId.companion(character));
        const npc = roster?.roster.find((entry) => text(entry.name) === character.name);
        return (
          <section
            key={character.id}
            aria-labelledby={id}
            className={styles.entry}
            data-entry={entryId.companion(character)}
          >
            <div className={styles.entryHead}>
              <h3 id={id} className={styles.entryTitle} tabIndex={-1}>
                <OwnedText
                  owner={`${entryId.companion(character)}:name`}
                  text={character.name}
                  terms={terms}
                />
              </h3>
              <Disguise character={character} />
              {roster !== null && npc !== undefined && (
                <LinkButton
                  tone="inline"
                  className={styles.showInKey}
                  aria-label={`NPC entry for ${character.name}`}
                  onClick={() => onGo({ page: roster.id, entry: entryId.roster(npc) })}
                >
                  NPC entry
                </LinkButton>
              )}
            </div>
            <dl className={styles.facts}>
              <Fact label="Class">{classLevelLabel(character.level, className(character.class_id))}</Fact>
              <Fact label="Gear">{gearText(character.item_ids, ctx)}</Fact>
              <Fact label="Experience">
                {character.xp_share_pct === 0 ? 'None' : `${character.xp_share_pct}%`}
              </Fact>
              {character.scores != null && (
                <Fact label="Ability scores">{scoresPhrase(character.scores)}</Fact>
              )}
              {character.hit_points != null && <Fact label="Hit points">{character.hit_points}</Fact>}
              {character.alignment != null && (
                <Fact label="Alignment">{capitalizeFirst(character.alignment)}</Fact>
              )}
            </dl>
          </section>
        );
      })}
    </>
  );
}

/** The class the players see, while it isn't the true one. */
function Disguise({ character }: { character: CharacterSpec }) {
  const seen = character.appears_as ?? null;
  if (seen === null || seen === character.class_id) return null;
  return <Badge tone="neutral">Seen as {withArticle(classInSentence(className(seen)))}</Badge>;
}

/** The people for hire in the town, what each asks, and what looking for more costs. */
export function PeopleForHire({
  pageId,
  retainers,
  terms,
  ctx,
}: {
  pageId: string;
  retainers: TownRetainers;
  terms: FindTerms;
  ctx: TextContext;
}) {
  return (
    <section aria-labelledby="book-hire">
      <h3 id="book-hire" className={styles.blockTitle}>
        People for hire
      </h3>
      {list(retainers.candidates).map((candidate) => {
        const entry = entryId.candidate(candidate);
        const id = headingId(pageId, entry);
        return (
          <section key={candidate.id} aria-labelledby={id} className={styles.entry} data-entry={entry}>
            <div className={styles.entryHead}>
              <h4 id={id} className={styles.entryTitle} tabIndex={-1}>
                <OwnedText owner={`${entry}:name`} text={candidate.name} terms={terms} />
              </h4>
            </div>
            <dl className={styles.facts}>
              <Fact label="Class">{classLevelLabel(candidate.level, className(candidate.class_id))}</Fact>
              <Fact label="Gear">{gearText(candidate.item_ids, ctx)}</Fact>
              <Fact label="Asks">{asksText(candidate)}</Fact>
            </dl>
          </section>
        );
      })}
      <p className={styles.search}>{searchText(retainers)}</p>
    </section>
  );
}
