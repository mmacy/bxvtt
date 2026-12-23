import type { PlayableAdventure } from '@bxvtt/shared/protocol';
import { useRef, useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import { getApi, useIdentity } from '@/app';
import { partyRecommendation } from '@/features/lobby/partyLine';
import { AdventureCard, Badge, Banner, Button, EmptyState, Skeleton, toast } from '@/ui';
import { addProblem, readAdventureFile, type AdventureProblem } from './addProblems';
import { adventurePath } from './paths';
import { ProblemBanner } from './ProblemBanner';
import { RollDialog } from './RollDialog';
import { useAdventures } from './useAdventures';
import { useHostKey } from './useHostKey';
import styles from './adventures.module.css';

const HINT = 'Adventure files are .json, up to 8 MB.';
const SOURCE_BADGE = { included: null, added: 'Added', rolled: 'Rolled' } as const;

export interface ShelfProps {
  /** The IDs of the adventures that the person has an unfinished game of. */
  playing: ReadonlySet<string>;
}

/** The adventures that a person can play, with the buttons that add one from a file and roll a dungeon. */
export function Shelf({ playing }: ShelfProps) {
  const navigate = useNavigate();
  const ensure = useIdentity((s) => s.ensure);
  const { adventures, error, reload } = useAdventures();
  const { withHostKey, hostKeyDialog } = useHostKey();
  const [problem, setProblem] = useState<AdventureProblem | null>(null);
  const [adding, setAdding] = useState(false);
  const [rolling, setRolling] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);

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
      if (added) toast.success(`${adventure.name} is in your adventures.`);
      else toast.info('You already have this adventure.');
    } catch (failure) {
      setProblem(addProblem(failure, file.name));
    } finally {
      setAdding(false);
    }
  };

  return (
    <section className={styles.shelf} aria-labelledby="adventures-title">
      <div className={styles.shelfHead}>
        <h2 id="adventures-title" className={styles.shelfTitle}>
          Adventures
        </h2>
        <Button
          ref={addButton}
          variant="secondary"
          size="sm"
          icon="upload"
          tooltip={HINT}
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
        <EmptyState
          icon="adventure"
          title="No adventures yet"
          description="Add one from a file, or roll a dungeon."
        />
      ) : (
        <ul className={styles.cards}>
          {adventures.map((adventure) => (
            <li key={adventure.id}>
              <ShelfCard adventure={adventure} playing={playing.has(adventure.id)} />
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

function ShelfCard({ adventure, playing }: { adventure: PlayableAdventure; playing: boolean }) {
  const source = SOURCE_BADGE[adventure.source];
  return (
    <AdventureCard
      name={adventure.name}
      line={partyRecommendation(adventure) ?? undefined}
      description={adventure.description}
      link={<RouterLink to={adventurePath(adventure.id)} />}
      badges={
        playing || source !== null ? (
          <>
            {playing && <Badge tone="success">Playing</Badge>}
            {source !== null && <Badge>{source}</Badge>}
          </>
        ) : undefined
      }
    />
  );
}
