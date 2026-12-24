/**
 * The adventure module's pages. Each prints what the author wrote, in the author's order: the text the players read
 * on parchment, the referee's notes beside the referee's rule, and nothing for a field the author left empty.
 */
import type { AdventureBookPlace, AdventureKeyTarget } from '@/app';
import { useId, useRef } from 'react';
import { Badge, Icon, LinkButton, Prose } from '@/ui';
import { partyRecommendation } from '@/features/lobby';
import { PlayerTextSlip, RefereeNotesBlock, type FindTerms, type NotesMarker } from '../sections/TextMarks';
import { HookActions } from '../sections/Hooks';
import { WanderingBlock } from '../sections/Wandering';
import type { RefereeData } from '../useReferee';
import { namedPlaces, townPeople, type Adventure, type AreaSpec } from '../model/adventure';
import { list, text, written } from './offered';
import { roomName, roomNameAfterKey } from '@bxvtt/shared/text';
import { entryId, featureLabel, headingId, neighbours, type Book, type BookPage } from './model';
import { areaKeyLabel } from '@/map/model';
import { MatchOwner, useCurrentMatch } from './matches';
import { OwnedText } from './Owned';
import { Companions, PeopleForHire } from './People';
import styles from './book.module.css';

/** The author's notes in the interface face, such as a section's text or an NPC's notes. */
function OwnedProse({ owner, text: value, terms }: { owner: string; text: string; terms: FindTerms }) {
  const current = useCurrentMatch(owner);
  return (
    <MatchOwner id={owner}>
      <Prose text={value} variant="book" voice="notes" highlight={terms} currentMatch={current} />
    </MatchOwner>
  );
}

/** The text the players read, on parchment. */
function OwnedSlip({ owner, text: value, terms }: { owner: string; text: string; terms: FindTerms }) {
  const current = useCurrentMatch(owner);
  return (
    <MatchOwner id={owner}>
      <PlayerTextSlip
        text={value}
        variant="book"
        highlight={terms}
        currentMatch={current}
        className={styles.slip}
      />
    </MatchOwner>
  );
}

/** The referee's notes, marked as the place's notes. */
function OwnedNotes({
  owner,
  text: value,
  terms,
  marker,
}: {
  owner: string;
  text: string;
  terms: FindTerms;
  marker: NotesMarker;
}) {
  const current = useCurrentMatch(owner);
  return (
    <MatchOwner id={owner}>
      <RefereeNotesBlock
        text={value}
        marker={marker}
        variant="book"
        highlight={terms}
        currentMatch={current}
      />
    </MatchOwner>
  );
}

interface PageProps {
  book: Book;
  page: BookPage;
  /** The find's terms while a result is open, which every match on the page shows marked. */
  terms: FindTerms;
  /** What the wandering block reads: the adventure, and no game state, so it shows no counter. */
  data: RefereeData;
  /** Opens a page from a link at the foot of the page. */
  onGo: (place: AdventureBookPlace) => void;
  /** Moves to a room on this page, from the row of room links. */
  onJump: (entry: string) => void;
  /** Shows a room in the referee panel's adventure key. Only play offers it. */
  onShowInKey?: (target: AdventureKeyTarget) => void;
}

/** The page's title, which focus moves to when the page opens. */
function PageTitle({ page, terms }: { page: BookPage; terms: FindTerms }) {
  return (
    <>
      {page.eyebrow !== null && <p className={styles.eyebrow}>{page.eyebrow}</p>}
      <h2 id={headingId(page.id)} className={styles.title} tabIndex={-1} data-page-title="">
        <OwnedText owner="title" text={page.title} terms={terms} />
      </h2>
    </>
  );
}

/** The links to the pages before and after this one. */
function PageLinks({ book, page, onGo }: { book: Book; page: BookPage; onGo: PageProps['onGo'] }) {
  const { previous, next } = neighbours(book, page.id);
  if (previous === null && next === null) return null;
  const link = (target: BookPage, direction: 'Previous' | 'Next') => (
    <a
      href={`#${target.id}`}
      className={direction === 'Next' ? styles.next : undefined}
      onClick={(event) => {
        event.preventDefault();
        onGo({ page: target.id });
      }}
    >
      <span className={styles.pagerLabel}>{direction}</span> {target.label}
      {target.secondary !== null && (
        <>
          {' '}
          <span className={styles.pagerSecondary}>{target.secondary}</span>
        </>
      )}
    </a>
  );
  return (
    <nav className={styles.pager} aria-label="Previous and next page">
      {previous !== null && link(previous, 'Previous')}
      {next !== null && link(next, 'Next')}
    </nav>
  );
}

function Overview({
  book,
  terms,
  inJournal,
}: {
  book: Book;
  terms: FindTerms;
  inJournal: readonly number[] | null;
}) {
  const { adventure } = book;
  const party = partyRecommendation({ party: adventure.party ?? null });
  const hooks = list(adventure.hooks).flatMap((hook, index) => (written(hook) ? [{ hook, index }] : []));
  return (
    <>
      {party !== null && <p className={styles.lede}>{party}</p>}
      <div className={styles.blocks}>
        <OwnedSlip owner="description" text={text(adventure.description)} terms={terms} />
      </div>
      {hooks.length > 0 && (
        <section aria-labelledby="book-hooks">
          <h3 id="book-hooks" className={styles.blockTitle}>
            Hooks
          </h3>
          <ul className={styles.hooks}>
            {hooks.map(({ hook, index }, shown) => (
              <Hook
                key={index}
                text={hook}
                index={index}
                owner={`hook:${shown}`}
                terms={terms}
                inJournal={inJournal}
              />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

/**
 * A hook, with "Add to journal" while a game is running. `inJournal` is `null` in the lobby, where no game has a
 * journal, so the hook has no button there.
 */
function Hook({
  text: hook,
  index,
  owner,
  terms,
  inJournal,
}: {
  text: string;
  index: number;
  owner: string;
  terms: FindTerms;
  inJournal: readonly number[] | null;
}) {
  const textId = useId();
  const item = useRef<HTMLLIElement>(null);
  return (
    // Focus lands on the item when the button leaves for the badge, so the item takes focus from script only.
    <li ref={item} tabIndex={inJournal === null ? undefined : -1} className={styles.hook}>
      <div id={textId}>
        <OwnedProse owner={owner} text={hook} terms={terms} />
      </div>
      {inJournal !== null && (
        <HookActions
          text={hook}
          index={index}
          inJournal={inJournal.includes(index)}
          textId={textId}
          returnFocus={item}
        />
      )}
    </li>
  );
}

function Roster({ page, terms }: { page: Extract<BookPage, { kind: 'roster' }>; terms: FindTerms }) {
  return (
    <>
      {page.roster.map((person, index) => {
        const id = headingId(page.id, entryId.roster(person));
        return (
          <section
            key={`${person.id}-${index}`}
            aria-labelledby={id}
            className={styles.entry}
            data-entry={entryId.roster(person)}
          >
            <div className={styles.entryHead}>
              <h3 id={id} className={styles.entryTitle} tabIndex={-1}>
                <OwnedText owner={`${entryId.roster(person)}:name`} text={text(person.name)} terms={terms} />
              </h3>
              {text(person.kind) === 'faction' ? (
                <Badge tone="magic">Faction</Badge>
              ) : (
                <Badge tone="neutral">NPC</Badge>
              )}
            </div>
            <OwnedProse
              owner={`${entryId.roster(person)}:notes`}
              text={text(person.referee_notes)}
              terms={terms}
            />
          </section>
        );
      })}
    </>
  );
}

/** A place's text for the players and its referee notes, the notes under a heading one level below the title. */
function PlaceText({
  description,
  notes,
  terms,
}: {
  description: unknown;
  notes: unknown;
  terms: FindTerms;
}) {
  if (!written(description) && !written(notes)) return null;
  return (
    <div className={styles.blocks}>
      <OwnedSlip owner="description" text={text(description)} terms={terms} />
      <OwnedNotes owner="notes" text={text(notes)} terms={terms} marker={{ heading: 3 }} />
    </div>
  );
}

function Room({
  pageId,
  area,
  index,
  terms,
  onShow,
}: {
  pageId: string;
  area: AreaSpec;
  index: number;
  terms: FindTerms;
  onShow?: () => void;
}) {
  const entry = entryId.room(area);
  const id = headingId(pageId, entry);
  // A rolled room named only by its key label shows the label alone (165).
  const name = roomNameAfterKey(areaKeyLabel(index), text(area.name));
  const features = list(area.features).filter(
    (feature) => written(feature.description) || written(feature.referee_notes),
  );
  return (
    <section aria-labelledby={id} className={styles.entry} data-entry={entry}>
      <div className={styles.entryHead}>
        <h4 id={id} className={styles.entryTitle} tabIndex={-1}>
          {/* A no-break space keeps the key label with the name's first word. */}
          <span className={styles.key}>
            <OwnedText owner={`${entry}:key`} text={areaKeyLabel(index)} terms={terms} />
          </span>
          {name !== null && (
            <>
              {'\u00a0'}
              <OwnedText owner={`${entry}:name`} text={name} terms={terms} />
            </>
          )}
        </h4>
        {onShow !== undefined && (
          <LinkButton
            tone="inline"
            className={styles.showInKey}
            aria-label={`Show ${roomName(text(area.name))} in the adventure key`}
            onClick={onShow}
          >
            Show in adventure key
          </LinkButton>
        )}
      </div>
      <OwnedSlip owner={`${entry}:description`} text={text(area.description)} terms={terms} />
      <OwnedNotes
        owner={`${entry}:notes`}
        text={text(area.referee_notes)}
        terms={terms}
        marker={{ heading: 5 }}
      />
      {features.map((feature) => (
        <div key={feature.id} className={styles.feature}>
          <h5 className={styles.subTitle}>{featureLabel(feature.kind)}</h5>
          <OwnedSlip
            owner={`${entry}:${feature.id}:description`}
            text={text(feature.description)}
            terms={terms}
          />
          <OwnedNotes
            owner={`${entry}:${feature.id}:notes`}
            text={text(feature.referee_notes)}
            terms={terms}
            marker="label"
          />
        </div>
      ))}
    </section>
  );
}

function Level({
  page,
  terms,
  data,
  onJump,
  onShowInKey,
}: {
  page: Extract<BookPage, { kind: 'level' }>;
  terms: FindTerms;
  data: RefereeData;
  onJump: PageProps['onJump'];
  onShowInKey: PageProps['onShowInKey'];
}) {
  const { dungeon, level } = page;
  const areas = list(level.areas);
  return (
    <>
      <div className={styles.blocks}>
        <PlaceText description={level.description} notes={level.referee_notes} terms={terms} />
        <WanderingBlock
          level={level}
          dungeon={dungeon}
          data={data}
          showCounter={false}
          headingLevel={3}
          headingClassName={styles.blockTitle}
          renderEncounter={(encounter, index) => (
            <OwnedText owner={`wandering:${index}`} text={encounter} terms={terms} />
          )}
        />
        {written(level.guidance) && (
          <details className={styles.collapse}>
            <summary>
              <Icon name="chevron-right" size={16} className={styles.chevron} />
              Narration notes
            </summary>
            <OwnedProse owner="guidance" text={text(level.guidance)} terms={terms} />
          </details>
        )}
      </div>
      {areas.length > 0 && (
        <section aria-labelledby={`${headingId(page.id)}-rooms`}>
          <h3 id={`${headingId(page.id)}-rooms`} className={styles.blockTitle}>
            Rooms
          </h3>
          <ul className={styles.jump} aria-label={`Rooms: ${page.label}`}>
            {areas.map((area, index) => (
              <li key={area.id}>
                <LinkButton tone="inline" onClick={() => onJump(entryId.room(area))}>
                  {[areaKeyLabel(index), roomNameAfterKey(areaKeyLabel(index), text(area.name))]
                    .filter((part) => part !== null)
                    .join('\u00a0')}
                </LinkButton>
              </li>
            ))}
          </ul>
          {areas.map((area, index) => (
            <Room
              key={area.id}
              pageId={page.id}
              area={area}
              index={index}
              terms={terms}
              onShow={
                onShowInKey === undefined
                  ? undefined
                  : () => onShowInKey({ dungeonId: dungeon.id, levelNumber: level.number, areaId: area.id })
              }
            />
          ))}
        </section>
      )}
    </>
  );
}

/** The people and things in town, each with what the players read and the referee's notes. */
function TownPeople({ town, terms }: { town: Adventure['town']; terms: FindTerms }) {
  const people = townPeople(town);
  if (people.length === 0) return null;
  return (
    <section aria-labelledby="book-town-people">
      <h3 id="book-town-people" className={styles.blockTitle}>
        People and places
      </h3>
      <div className={styles.blocks}>
        {people.map((feature) => (
          <div key={feature.id} className={styles.feature}>
            <OwnedSlip
              owner={`person:${feature.id}:description`}
              text={text(feature.description)}
              terms={terms}
            />
            <OwnedNotes
              owner={`person:${feature.id}:notes`}
              text={text(feature.referee_notes)}
              terms={terms}
              marker="label"
            />
          </div>
        ))}
      </div>
    </section>
  );
}

/** The places in town that the adventure names, each with its kind, and then the author's own lines about services. */
function TownServices({ town, terms }: { town: Adventure['town']; terms: FindTerms }) {
  const places = namedPlaces(town);
  const lines = list(town.services).filter(written);
  if (places.length === 0 && lines.length === 0) return null;
  return (
    <section aria-labelledby="book-services">
      <h3 id="book-services" className={styles.blockTitle}>
        Services
      </h3>
      {places.length > 0 && (
        <div className={styles.blocks}>
          {places.map((place, index) => (
            // Two places can share a name, so the list is keyed by position.
            <div key={index} className={styles.feature}>
              <div className={styles.placeHead}>
                <h4 className={styles.subTitle}>
                  <OwnedText owner={`place:${index}:name`} text={place.name} terms={terms} />
                </h4>
                <Badge tone="neutral">
                  <OwnedText owner={`place:${index}:kind`} text={place.title} terms={terms} />
                </Badge>
              </div>
              <OwnedSlip owner={`place:${index}:description`} text={place.description} terms={terms} />
            </div>
          ))}
        </div>
      )}
      {lines.length > 0 && (
        <ul className={styles.list}>
          {lines.map((line, index) => (
            <li key={index}>
              <OwnedText owner={`service:${index}`} text={line} terms={terms} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** One page of the module, with its title, its content, and the links to its neighbours. */
export function BookPageView({ book, page, terms, data, onGo, onJump, onShowInKey }: PageProps) {
  const { adventure } = book;
  let content;
  switch (page.kind) {
    case 'overview':
      content = <Overview book={book} terms={terms} inJournal={data.state?.hooks_in_journal ?? null} />;
      break;
    case 'section':
      content = <OwnedProse owner="section" text={text(page.section.text)} terms={terms} />;
      break;
    case 'roster':
      content = <Roster page={page} terms={terms} />;
      break;
    case 'companions':
      content = (
        <Companions
          page={page}
          roster={book.pages.find((other) => other.kind === 'roster') ?? null}
          terms={terms}
          ctx={data.ctx}
          onGo={onGo}
        />
      );
      break;
    case 'town': {
      const retainers = adventure.town.retainers ?? null;
      content = (
        <>
          <PlaceText
            description={adventure.town.description}
            notes={adventure.town.referee_notes}
            terms={terms}
          />
          <TownPeople town={adventure.town} terms={terms} />
          <TownServices town={adventure.town} terms={terms} />
          {retainers !== null && (
            <PeopleForHire pageId={page.id} retainers={retainers} terms={terms} ctx={data.ctx} />
          )}
        </>
      );
      break;
    }
    case 'dungeon':
      content = (
        <PlaceText description={page.dungeon.description} notes={page.dungeon.referee_notes} terms={terms} />
      );
      break;
    case 'level':
      content = <Level page={page} terms={terms} data={data} onJump={onJump} onShowInKey={onShowInKey} />;
      break;
  }
  return (
    <article className={styles.page} aria-labelledby={headingId(page.id)} data-page={page.id}>
      <PageTitle page={page} terms={terms} />
      {content}
      <PageLinks book={book} page={page} onGo={onGo} />
    </article>
  );
}
