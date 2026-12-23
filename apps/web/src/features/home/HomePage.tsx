import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { SiteInfo, useIdentity, useMyCharacters } from '@/app';
import { Shelf } from '@/features/adventures/Shelf';
import { GameRows, NewestGame, useTables, type TablesState } from '@/features/games';
import { DeleteCharacterButton, StoredCharacterCard } from '@/features/sheet';
import { Banner, Button, Card, LinkButton, PageLayout, Skeleton } from '@/ui';
import type { TableSummary } from '@bxvtt/shared/protocol';
import { CreateTable } from './CreateTable';
import { HealthBanner } from './HealthBanner';
import { readHomeNotice } from './homeNotice';
import { MovedPlaceRow } from './MovedPlace';
import { OpenLink } from './OpenLink';
import { ProfileMenu } from './ProfileMenu';
import { useReturnHint, useReturnHintDone } from './returnHint';
import { CopyReturnLink } from './ReturnLinkDialog';
import { RulesReference } from './RulesReference';
import { SignedOutNotice } from './SignedOutNotice';
import { TableRow } from './TableRow';
import styles from './home.module.css';

/** What bxvtt is, for a person with no game to go on with. */
function Intro() {
  return (
    <section className={styles.intro} aria-labelledby="intro-title">
      <h1 id="intro-title" className={styles.introTitle}>
        Play a B/X adventure tonight.
      </h1>
      <p className={styles.introLead}>
        Play alone or with friends. The game rolls every die, runs every monster, and applies the 1981 Basic
        and Expert rules, so nobody has to referee.
      </p>
    </section>
  );
}

/** The person's games that go on, and the refereed tables where they play. */
function YourGames({ tables, moved, error, reload }: TablesState) {
  const [newest, ...others] = tables?.games ?? [];
  const playing = tables?.playing ?? [];
  return (
    <section className={styles.section} aria-labelledby="games-title">
      <h1 id="games-title" className={styles.pageTitle}>
        Your games
      </h1>
      {error !== null && (
        <Banner
          tone="warning"
          title="Couldn't load your games"
          actions={
            <Button size="sm" variant="secondary" onClick={reload}>
              Try again
            </Button>
          }
        >
          {error}
        </Banner>
      )}
      {moved.map((place) => (
        <MovedPlaceRow key={place.table_id} place={place} onAnswered={reload} />
      ))}
      {newest !== undefined && <NewestGame game={newest} onGone={reload} />}
      {others.length > 0 && <GameRows games={others} onGone={reload} />}
      {playing.length > 0 && <TableRows tables={playing} onGone={reload} />}
    </section>
  );
}

function TableRows({ tables, onGone }: { tables: readonly TableSummary[]; onGone: () => void }) {
  return (
    <ul className={styles.tableList}>
      {tables.map((table) => (
        <li key={table.id}>
          <TableRow table={table} onGone={onGone} />
        </li>
      ))}
    </ul>
  );
}

/** How many characters the first page shows before **Show all**. */
const FEW = 4;

/** The person's stored characters, each with its sheet and a delete button. Without any, nothing shows. */
function YourCharacters() {
  const { items, error, refresh } = useMyCharacters();
  const [all, setAll] = useState(false);
  if (error === null && (items === null || items.length === 0)) return null;
  const shown = all ? (items ?? []) : (items ?? []).slice(0, FEW);
  return (
    <section className={styles.section} aria-labelledby="characters-title">
      <h2 id="characters-title" className={styles.cardTitle}>
        Your characters
      </h2>
      {error !== null ? (
        <Banner
          tone="warning"
          title="Couldn't load your characters"
          actions={
            <Button size="sm" variant="secondary" onClick={() => void refresh()}>
              Try again
            </Button>
          }
        >
          {error.detail}
        </Banner>
      ) : (
        <ul className={styles.tableList}>
          {shown.map((character) => (
            <li key={character.id}>
              <StoredCharacterCard
                characterId={character.id}
                summary={character}
                actions={<DeleteCharacterButton characterId={character.id} name={character.name} />}
              />
            </li>
          ))}
        </ul>
      )}
      {!all && items !== null && items.length > FEW && (
        <LinkButton tone="quiet" className={styles.showAll} onClick={() => setAll(true)}>
          {`Show all ${items.length}`}
        </LinkButton>
      )}
    </section>
  );
}

/** The tables where the person is the referee, or what refereeing is for a person who has none, over **Create a table**. */
function Referee({ tables, onGone }: { tables: readonly TableSummary[]; onGone: () => void }) {
  const [creating, setCreating] = useState(false);
  const button = (
    <Button variant="secondary" icon="plus" onClick={() => setCreating(true)}>
      Create a table
    </Button>
  );
  if (tables.length === 0) {
    if (creating) return <CreateTable />;
    return (
      <Card padding="lg" className={styles.form}>
        <h2 className={styles.cardTitle}>Referee a table</h2>
        <p className={styles.cardLead}>You run the adventure, and your players join with a link.</p>
        {button}
      </Card>
    );
  }
  return (
    <section className={styles.section} aria-labelledby="tables-title">
      <h2 id="tables-title" className={styles.cardTitle}>
        Tables you referee
      </h2>
      <TableRows tables={tables} onGone={onGone} />
      {creating ? <CreateTable /> : button}
    </section>
  );
}

/** One line that tells a person how to play from another browser, until they copy a link or close it. */
function ReturnHint({ userId }: { userId: string }) {
  const done = useReturnHintDone(userId);
  if (done) return null;
  return (
    <Banner
      tone="info"
      icon="link"
      announce="none"
      actions={<CopyReturnLink />}
      onDismiss={() => useReturnHint.getState().finish(userId)}
    >
      To play from another browser, copy your return link.
    </Banner>
  );
}

/** News that another page sent here, such as a table that its referee deleted. */
function HomeNoticeBanner() {
  const location = useLocation();
  const navigate = useNavigate();
  const notice = readHomeNotice(location.state);
  if (notice === null) return null;
  return (
    <Banner
      tone="info"
      title={notice.title}
      onDismiss={() => navigate(location.pathname, { replace: true, state: null })}
    >
      {notice.detail}
    </Banner>
  );
}

/**
 * `/`: the first page, for a new visitor and for a person who comes back. The person's games come first, then the
 * adventures. A person with no game to go on with reads what bxvtt is in their place.
 */
export function HomePage() {
  const status = useIdentity((s) => s.status);
  const state = useTables();
  const userId = useIdentity((s) => s.user?.id);
  const { tables, moved, error, reload } = state;
  const returning =
    error !== null ||
    moved.length > 0 ||
    (tables !== null && (tables.games.length > 0 || tables.playing.length > 0));
  // The hint waits for the person's first game to begin.
  const begun = [...(tables?.games ?? []), ...(tables?.finished ?? [])].some(
    (game) => game.phase !== 'lobby',
  );
  const playing = new Set(tables?.games.map((game) => game.card.adventure_id));
  return (
    <PageLayout
      headerActions={
        <>
          {status === 'ready' && <RulesReference away />}
          <ProfileMenu />
        </>
      }
      footer={<SiteInfo />}
    >
      <div className={styles.stack}>
        <HealthBanner />
        <HomeNoticeBanner />
        <SignedOutNotice />
        <div className={styles.homeGrid}>
          <div className={styles.main}>
            {returning ? (
              <YourGames {...state} />
            ) : tables === null ? (
              <Skeleton shape="block" height={240} />
            ) : (
              <Intro />
            )}
            {userId !== undefined && begun && <ReturnHint key={userId} userId={userId} />}
            <Shelf playing={playing} />
            {tables !== null && tables.finished.length > 0 && (
              <section className={styles.section} aria-labelledby="finished-title">
                <h2 id="finished-title" className={styles.cardTitle}>
                  Finished games
                </h2>
                <GameRows games={tables.finished} onGone={reload} />
              </section>
            )}
          </div>
          <div className={styles.side}>
            {status === 'ready' && <YourCharacters />}
            <OpenLink />
            <Referee tables={tables?.refereed ?? []} onGone={reload} />
          </div>
        </div>
      </div>
    </PageLayout>
  );
}
