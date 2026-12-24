import type { ListedAdventure } from '@bxvtt/shared/protocol';
import { useEffect, useRef, useState } from 'react';
import { Link as RouterLink, useLocation, useNavigate } from 'react-router-dom';
import { getApi, useIdentity } from '@/app';
import { partyRecommendation } from '@/features/lobby/partyLine';
import { AdventureCard, Badge, Banner, Button, EmptyState, Skeleton, cx, toast } from '@/ui';
import { sizeLine } from './About';
import { CheckBadge } from './Check';
import { addProblem, readAdventureFile, type AdventureProblem } from './addProblems';
import { adventurePath } from './paths';
import { ProblemBanner } from './ProblemBanner';
import { RollDialog } from './RollDialog';
import { useAdventures } from './useAdventures';
import { useHostKey } from './useHostKey';
import styles from './adventures.module.css';

const SOURCE_BADGE = { included: null, added: 'Added', rolled: 'Rolled' } as const;

export interface ShelfProps {
  /** The IDs of the adventures that the person has an unfinished game of. */
  playing: ReadonlySet<string>;
  /** Whether **Adventures** is the page's title, for a person whose page has no games above it. */
  titlesPage?: boolean;
}

/** The adventures that a person can play, with the buttons that add one from a file and roll a dungeon. */
export function Shelf({ playing, titlesPage = false }: ShelfProps) {
  const Title = titlesPage ? 'h1' : 'h2';
  const navigate = useNavigate();
  const ensure = useIdentity((s) => s.ensure);
  const { adventures, error, reload } = useAdventures();
  const { withHostKey, hostKeyDialog } = useHostKey();
  const [problem, setProblem] = useState<AdventureProblem | null>(null);
  const [adding, setAdding] = useState(false);
  const [rolling, setRolling] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);

  // A finished game leads here with `/#adventures`. The list comes after the page, and the person's games over it do too.
  const asked = useLocation().hash === '#adventures';
  const title = useRef<HTMLHeadingElement>(null);
  const loaded = adventures !== null;
  useEffect(() => {
    if (asked && loaded) title.current?.focus();
  }, [asked, loaded, titlesPage]);

  const add = async (file: File) => {
    setProblem(null);
    setAdding(true);
    try {
      const read = await readAdventureFile(file);
      if (!read.ok) {
        setProblem(read.problem);
        return;
      }
      const result = await withHostKey('add_adventure', async (key) => {
        await ensure();
        return getApi().addPlayableAdventure(read.document, key);
      });
      if (result === null) return;
      const { adventure, added } = result;
      navigate(adventurePath(adventure.id));
      if (!added) toast.info('You already have this adventure.');
    } catch (failure) {
      setProblem(addProblem(failure, file.name));
    } finally {
      setAdding(false);
    }
  };

  return (
    <section className={styles.shelf} aria-labelledby="adventures-title">
      <div className={styles.shelfHead}>
        <Title
          ref={title}
          id="adventures-title"
          tabIndex={-1}
          className={cx(styles.shelfTitle, titlesPage && styles.shelfPageTitle)}
        >
          Adventures
        </Title>
        <Button
          ref={addButton}
          variant="secondary"
          size="sm"
          icon="upload"
          loading={adding}
          onClick={() => input.current?.click()}
        >
          Add an adventure
        </Button>
        <Button variant="secondary" size="sm" icon="dice" onClick={() => setRolling(true)}>
          Roll a dungeon
        </Button>
        <input
          ref={input}
          type="file"
          accept=".json,application/json"
          hidden
          aria-label="Add an adventure"
          onChange={(event) => {
            const file = event.target.files?.[0];
            // The same file can be chosen again after a fix.
            event.target.value = '';
            if (file !== undefined) void add(file);
          }}
        />
      </div>
      {problem !== null && (
        <ProblemBanner
          problem={problem}
          onDismiss={() => {
            setProblem(null);
            addButton.current?.focus();
          }}
        />
      )}
      {error !== null && (
        <Banner
          tone="warning"
          title="Couldn't load the adventures"
          actions={
            <Button size="sm" variant="secondary" onClick={reload}>
              Try again
            </Button>
          }
        >
          {error}
        </Banner>
      )}
      {adventures === null ? (
        error === null && (
          <div className={styles.cards}>
            <Skeleton shape="block" height={240} />
            <Skeleton shape="block" height={240} />
          </div>
        )
      ) : adventures.length === 0 ? (
        <EmptyState icon="adventure" title="No adventures" />
      ) : (
        <ul className={styles.cards}>
          {adventures.map((adventure) => (
            <li key={adventure.id}>
              <ShelfCard
                adventure={adventure}
                playing={playing.has(adventure.id)}
                headingLevel={titlesPage ? 2 : 3}
              />
            </li>
          ))}
        </ul>
      )}
      <RollDialog
        open={rolling}
        onOpenChange={setRolling}
        onRolled={(adventure) => navigate(adventurePath(adventure.id))}
      />
      {hostKeyDialog}
    </section>
  );
}

interface ShelfCardProps {
  adventure: ListedAdventure;
  playing: boolean;
  headingLevel: 2 | 3;
}

function ShelfCard({ adventure, playing, headingLevel }: ShelfCardProps) {
  const source = SOURCE_BADGE[adventure.source];
  const { check } = adventure;
  return (
    <AdventureCard
      name={adventure.name}
      line={partyRecommendation(adventure) ?? undefined}
      sizeLine={sizeLine(adventure)}
      credit={adventure.author.trim() || undefined}
      description={adventure.description}
      link={<RouterLink to={adventurePath(adventure.id)} />}
      headingLevel={headingLevel}
      badges={
        playing || source !== null || check !== null ? (
          <>
            {playing && <Badge tone="success">Playing</Badge>}
            {source !== null && <Badge>{source}</Badge>}
            {check !== null && <CheckBadge verdict={check} />}
          </>
        ) : undefined
      }
    />
  );
}
