import { isProblem } from '@bxvtt/shared/client';
import type { PlayableAdventure } from '@bxvtt/shared/protocol';
import { useEffect, useState } from 'react';
import { Link as RouterLink, useNavigate, useParams } from 'react-router-dom';
import { describeProblem, getApi, reportError, SiteInfo, underTitle, useIdentity } from '@/app';
import { dateText, GameRows, useTables } from '@/features/games';
import { ProfileMenu } from '@/features/home/ProfileMenu';
import { RulesReference } from '@/features/home/RulesReference';
import { partyRecommendation } from '@/features/lobby/partyLine';
import {
  Banner,
  Button,
  ConfirmDialog,
  Cover,
  DropdownMenu,
  EmptyState,
  Icon,
  IconButton,
  PageLayout,
  Skeleton,
} from '@/ui';
import { About, sizeLine } from './About';
import { Check } from './Check';
import { ProblemBanner } from './ProblemBanner';
import { useHostKey } from './useHostKey';
import type { AdventureProblem } from './addProblems';
import styles from './adventures.module.css';

/** An adventure as its page knows it: on its way, here, not among the person's adventures, or not loaded. */
type Loaded =
  | { kind: 'loading' }
  | { kind: 'here'; adventure: PlayableAdventure }
  | { kind: 'gone' }
  | { kind: 'failed'; text: string };

function useAdventure(id: string): { loaded: Loaded; retry: () => void } {
  const unknown = useIdentity((s) => s.status === 'unknown');
  const token = useIdentity((s) => s.token);
  const [state, setState] = useState<{ id: string; loaded: Loaded } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (unknown) return;
    let cancelled = false;
    getApi()
      .getPlayableAdventure(id)
      .then(
        (adventure) => !cancelled && setState({ id, loaded: { kind: 'here', adventure } }),
        (error: unknown) => {
          if (cancelled) return;
          const loaded: Loaded = isProblem(error, 'not_found')
            ? { kind: 'gone' }
            : { kind: 'failed', text: underTitle(describeProblem(error)) };
          setState({ id, loaded });
        },
      );
    return () => {
      cancelled = true;
    };
  }, [id, unknown, token, attempt]);
  return {
    loaded: state?.id === id ? state.loaded : { kind: 'loading' },
    retry: () => {
      setState(null);
      setAttempt((n) => n + 1);
    },
  };
}

/** When the person added or rolled the adventure, or `null` for one that comes with bxvtt. */
function sourceLine({ source, added_at: at }: PlayableAdventure): string | null {
  if (source === 'included' || at === null) return null;
  return source === 'added' ? `Added ${dateText(at)}` : `Rolled ${dateText(at)}`;
}

/** What a person reads when an adventure isn't in their list anymore, such as one they removed in another tab. */
const GONE = 'Adventure not found';

/** The menu of an adventure that the person added or rolled. */
function AdventureMenu({ adventure }: { adventure: PlayableAdventure }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const remove = async () => {
    try {
      await getApi().removePlayableAdventure(adventure.id);
    } catch (error) {
      if (!isProblem(error, 'not_found')) {
        // strings-ui.md has no title for a removal that fails, so the problem's own title stands.
        reportError(error);
        return;
      }
    }
    navigate('/');
  };
  return (
    <>
      <DropdownMenu
        align="end"
        trigger={<IconButton icon="more" label={`More actions for ${adventure.name}`} variant="ghost" />}
        items={[{ label: 'Remove adventure', icon: 'trash', danger: true, onSelect: () => setOpen(true) }]}
      />
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={`Remove ${adventure.name}?`}
        description="Games you started from it go on."
        confirmLabel="Remove"
        tone="danger"
        onConfirm={remove}
      />
    </>
  );
}

function AdventureView({ adventure }: { adventure: PlayableAdventure }) {
  const navigate = useNavigate();
  const ensure = useIdentity((s) => s.ensure);
  const { tables, reload } = useTables();
  const { withHostKey, hostKeyDialog } = useHostKey();
  const [starting, setStarting] = useState(false);
  const [problem, setProblem] = useState<AdventureProblem | null>(null);
  const games = (tables?.games ?? []).filter((game) => game.card.adventure_id === adventure.id);
  const newest = games[0];
  const { ignored_fields: ignored, town } = adventure;
  const source = sourceLine(adventure);

  const play = async () => {
    setProblem(null);
    setStarting(true);
    try {
      const table = await withHostKey('start_game', async (key) => {
        await ensure();
        return getApi().createTable({
          kind: 'no_referee',
          adventure_id: adventure.id,
          ...(key === undefined ? {} : { host_key: key }),
        });
      });
      if (table !== null) navigate(`/tables/${table.id}`);
    } catch (error) {
      if (isProblem(error, 'not_found')) {
        setProblem({ title: GONE, text: '' });
        return;
      }
      const { title, detail } = describeProblem(error);
      // The server's sentence names the limit, so it stands without a general title.
      setProblem(isProblem(error, 'forbidden') ? { text: detail } : { title, text: detail });
    } finally {
      setStarting(false);
    }
  };

  return (
    <div className={styles.page}>
      <aside className={styles.side} aria-label={adventure.name}>
        <Cover
          name={adventure.name}
          line={partyRecommendation(adventure) ?? undefined}
          sizeLine={sizeLine(adventure)}
          credit={adventure.author.trim() || undefined}
          size="lg"
          headingLevel={1}
        />
        {problem !== null && <ProblemBanner problem={problem} onDismiss={() => setProblem(null)} />}
        <div className={styles.actions}>
          {newest === undefined ? (
            <Button
              variant="primary"
              size="lg"
              icon="play"
              block
              loading={starting}
              onClick={() => void play()}
            >
              Play
            </Button>
          ) : (
            <>
              <Button asChild variant="primary" size="lg" block>
                <RouterLink to={`/tables/${newest.id}`}>
                  <Icon name="play" size={18} />
                  Continue
                </RouterLink>
              </Button>
              <Button variant="secondary" size="lg" block loading={starting} onClick={() => void play()}>
                New game
              </Button>
            </>
          )}
        </div>
        {(source !== null || ignored > 0) && (
          <div className={styles.source}>
            <div>
              {source !== null && <p>{source}</p>}
              {ignored > 0 && (
                <p>{`The game ignores ${ignored} ${ignored === 1 ? 'field' : 'fields'} in this file.`}</p>
              )}
            </div>
            {adventure.source !== 'included' && <AdventureMenu adventure={adventure} />}
          </div>
        )}
      </aside>
      <div className={styles.text}>
        <RouterLink to="/" className={styles.back}>
          <Icon name="arrow-left" size={14} />
          Adventures
        </RouterLink>
        {adventure.description.trim() !== '' && <p className={styles.lede}>{adventure.description}</p>}
        {adventure.check !== null && <Check check={adventure.check} mapped={adventure.map_name != null} />}
        {adventure.wins_on_return && (
          <p>
            This adventure has a quest that ends the game only when the party is home with no expedition under
            way. Send the party home in the quest&apos;s closing words. Players get no other prompt.
          </p>
        )}
        {adventure.hooks.length > 0 && (
          <section className={styles.block} aria-labelledby="why-title">
            <h2 id="why-title" className={styles.shelfTitle}>
              Why go
            </h2>
            <ul className={styles.hooks}>
              {adventure.hooks.map((hook, index) => (
                <li key={index}>{hook}</li>
              ))}
            </ul>
          </section>
        )}
        {town.name.trim() !== '' && (
          <section className={styles.block} aria-labelledby="town-title">
            <h2 id="town-title" className={styles.shelfTitle}>
              {town.name}
            </h2>
            {town.description.trim() !== '' && <p>{town.description}</p>}
          </section>
        )}
        {games.length > 0 && (
          <section className={styles.block} aria-labelledby="games-title">
            <h2 id="games-title" className={styles.shelfTitle}>
              Your games
            </h2>
            <GameRows games={games} onGone={reload} />
          </section>
        )}
        <About adventure={adventure} mapName={adventure.map_name} />
      </div>
      {hostKeyDialog}
    </div>
  );
}

/** `/adventures/:adventureId`: what a player may read about an adventure before play, and the button that starts it. */
export function AdventurePage() {
  const { adventureId = '' } = useParams();
  const { loaded, retry } = useAdventure(adventureId);
  return (
    <PageLayout
      headerActions={
        <>
          <RulesReference away />
          <ProfileMenu />
        </>
      }
      footer={<SiteInfo />}
    >
      {loaded.kind === 'loading' && (
        <div className={styles.page}>
          <Skeleton shape="block" width={300} height={400} />
          <Skeleton shape="block" height={240} />
        </div>
      )}
      {loaded.kind === 'gone' && (
        <EmptyState
          icon="adventure"
          title={GONE}
          titleAs="h1"
          action={
            <Button asChild variant="primary">
              <RouterLink to="/">Home</RouterLink>
            </Button>
          }
        />
      )}
      {loaded.kind === 'failed' && (
        <Banner
          tone="warning"
          title="Couldn't load this adventure"
          actions={
            <Button size="sm" variant="secondary" onClick={retry}>
              Try again
            </Button>
          }
        >
          {loaded.text}
        </Banner>
      )}
      {loaded.kind === 'here' && <AdventureView key={loaded.adventure.id} adventure={loaded.adventure} />}
    </PageLayout>
  );
}
