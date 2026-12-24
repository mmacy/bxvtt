import {
  LIMITS,
  type RollPartyRequest,
  type StoredCharacter,
  type TableDetail,
} from '@bxvtt/shared/protocol';
import { joinList } from '@bxvtt/shared/text';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  SiteInfo,
  getApi,
  useCurrentUser,
  useFocusRescue,
  useMyCharacters,
  useTableDetail,
  useTableUser,
  type ProblemMessage,
} from '@/app';
import { adventurePath } from '@/features/adventures/paths';
import { ProfileMenu, RulesReference } from '@/features/home';
import { TableSettingsDialog, partyRecommendation, sizeWarnings, useTableRequest } from '@/features/lobby';
import { CharacterWizard, hasDraft } from '@/features/wizard';
import {
  Banner,
  Button,
  Field,
  Icon,
  NumberInput,
  PageLayout,
  Panel,
  SectionLabel,
  breakpoints,
  useMediaQuery,
  type ButtonProps,
} from '@/ui';
import { BeginButton, BeginPanel, useBegin } from './BeginPanel';
import { FriendsPanel } from './FriendsPanel';
import { PartyRows, type Rolling } from './PartyRows';
import { StoredCharacters } from './StoredCharacters';
import { mayRollAgain, refusalOf } from './party';
import { useAdventure } from './useAdventure';
import styles from './party.module.css';

/** Where the button that begins the adventure moves to a bar at the bottom of the screen. */
const PHONE_QUERY = `(max-width: ${breakpoints.phone - 1}px)`;

/** A roll that failed. A party that was partly rolled keeps its characters, and the same request makes the rest. */
interface RollFailure {
  problem: ProblemMessage;
  /** The size that the party was to have, when rolling a party failed. */
  size: number | null;
}

/** The rolls of ready-made characters: the one that runs, and why the last one failed. */
function useRolls(tableId: string) {
  const request = useTableRequest();
  const [rolling, setRolling] = useState<Rolling | null>(null);
  const [failure, setFailure] = useState<RollFailure | null>(null);
  const [partiesRolled, setPartiesRolled] = useState(0);

  const roll = async (what: Rolling, work: () => Promise<TableDetail>, size: number | null = null) => {
    setRolling(what);
    setFailure(null);
    const result = await request(work, { display: 'inline' });
    if (!result.ok) setFailure({ problem: refusalOf(result.problem), size });
    else if (what === 'party') setPartiesRolled((count) => count + 1);
    setRolling(null);
  };
  const fill = (what: 'party' | 'one', body: RollPartyRequest) =>
    void roll(what, () => getApi().rollParty(tableId, body), body.size ?? null);

  return {
    rolling,
    failure,
    /** How many times a whole party came of a roll here. */
    partiesRolled,
    dismiss: () => setFailure(null),
    /** Rolls until the party has this many characters. */
    rollParty: (size: number) => fill('party', { size }),
    rollOne: () => fill('one', { count: 1 }),
    /** Rolls one character again, or every one that the person may change. */
    rollAgain: (entry?: string) =>
      void roll(entry === undefined ? 'again' : { entry }, () =>
        getApi().rollPartyAgain(tableId, entry === undefined ? {} : { entry_id: entry }),
      ),
  };
}

/** What a screen reader hears when characters join the party, because a change of a list isn't announced. */
function useJoined(table: TableDetail): { text: string; count: number } {
  const [seen, setSeen] = useState({
    ids: table.roster.map((entry) => entry.character_id),
    text: '',
    count: 0,
  });
  const ids = table.roster.map((entry) => entry.character_id);
  if (ids.join() !== seen.ids.join()) {
    const names = table.roster
      .filter((entry) => !seen.ids.includes(entry.character_id))
      .map((entry) => entry.name);
    setSeen(
      names.length === 0
        ? { ...seen, ids }
        : { ids, text: `${joinList(names)} joined the party.`, count: seen.count + 1 },
    );
  }
  return seen;
}

function Party({ table, banner }: { table: TableDetail; banner?: ReactNode }) {
  const me = useTableUser()?.id ?? null;
  const userId = useCurrentUser()?.id ?? null;
  const adventure = useAdventure(table.adventure_id ?? null);
  const { items: stored, refresh } = useMyCharacters();
  const request = useTableRequest();
  const rolls = useRolls(table.id);
  const begin = useBegin(table);
  const joined = useJoined(table);
  const phone = useMediaQuery(PHONE_QUERY);
  const rescue = useFocusRescue();
  const beginButton = useRef<HTMLButtonElement>(null);
  // The button that rolled the party has gone, and the party is ready, so the next press begins.
  const { partiesRolled } = rolls;
  useEffect(() => {
    if (partiesRolled > 0) beginButton.current?.focus();
  }, [partiesRolled]);
  const usual = table.ready_made_party ?? null;
  const [size, setSize] = useState<number | null>(usual?.size ?? null);
  const [choosing, setChoosing] = useState(false);
  const [making, setMaking] = useState(false);
  const [unfinished, setUnfinished] = useState(() => hasDraft(userId, table.id));

  const { roster } = table;
  const inParty = new Set(roster.map((entry) => entry.character_id));
  const available = (stored ?? []).filter((character) => !inParty.has(character.id));
  const empty = roster.length === 0;
  const full = roster.length >= LIMITS.rosterPlaces;
  const mine = roster.some((entry) => entry.owner_user_id === me);
  const { rolling, failure } = rolls;
  const buttonInBar = phone && begin.block === null;
  const line = adventure === null ? null : partyRecommendation(adventure);
  // While the game rolls the party, its size says nothing.
  const outside = adventure !== null && rolling !== 'party' && sizeWarnings(adventure, roster).length > 0;
  const spec = adventure?.party ?? null;
  const makeLabel = unfinished ? 'Resume character' : 'Make a character';

  const addStored = async ({ id, name }: Pick<StoredCharacter, 'id' | 'name'>) =>
    (
      await request(() => getApi().addToRoster(table.id, id), {
        errorTitle: `Couldn't add ${name} to the party`,
      })
    ).ok;

  const onCreated = async (character: StoredCharacter) => {
    setUnfinished(hasDraft(userId, table.id));
    void refresh();
    await addStored(character);
  };

  /** The three ways to add one character, as buttons in a row. */
  const addButtons = (first: ButtonProps['variant'], fullReason?: string) => (
    <>
      <Button
        size={first === 'primary' ? 'md' : 'sm'}
        variant={first}
        icon="dice"
        loading={rolling === 'one'}
        // The button that rolls is loading and not disabled, because the browser takes focus from a disabled one.
        disabled={(rolling !== null && rolling !== 'one') || full}
        disabledReason={fullReason}
        onClick={rolls.rollOne}
      >
        Roll a character
      </Button>
      {available.length > 0 && (
        <Button
          size={first === 'primary' ? 'md' : 'sm'}
          variant="secondary"
          icon="users"
          disabled={full}
          disabledReason={fullReason}
          onClick={() => setChoosing(true)}
        >
          Use your characters
        </Button>
      )}
      <Button
        size={first === 'primary' ? 'md' : 'sm'}
        variant="secondary"
        icon="edit"
        disabled={full}
        disabledReason={fullReason}
        onClick={() => setMaking(true)}
      >
        {makeLabel}
      </Button>
    </>
  );

  return (
    <div className={styles.page}>
      {banner && <div className={styles.stickyBanner}>{banner}</div>}
      <header>
        {adventure === null ? (
          <p className={styles.kicker}>{table.name}</p>
        ) : (
          <RouterLink to={adventurePath(adventure.id)} className={styles.back}>
            <Icon name="chevron-left" size={14} />
            {adventure.name}
          </RouterLink>
        )}
        <h1 className={styles.title}>The party</h1>
        {line !== null && (
          <p className={outside ? styles.outside : styles.muted}>
            {outside && <Icon name="warning" size={16} className={styles.warningIcon} />}
            {line}
          </p>
        )}
      </header>
      <p role="status" className="visually-hidden">
        {joined.text !== '' && <span key={joined.count}>{joined.text}</span>}
      </p>

      <div className={styles.columns}>
        <div ref={rescue} className={styles.main}>
          {!empty && !mine && (
            <Panel title="Add your character">
              {full ? (
                <p className={styles.muted}>The party is full.</p>
              ) : (
                <div className={styles.add}>{addButtons('primary')}</div>
              )}
            </Panel>
          )}
          <Panel
            title={empty ? 'Party' : 'Marching order'}
            actions={
              !empty && mayRollAgain(table, me) && rolling !== 'party' ? (
                <Button
                  size="sm"
                  variant="ghost"
                  icon="refresh"
                  loading={rolling === 'again'}
                  disabled={rolling !== null && rolling !== 'again'}
                  onClick={() => rolls.rollAgain()}
                >
                  Roll the party again
                </Button>
              ) : undefined
            }
          >
            <div className={styles.party}>
              {failure !== null && (
                <Banner
                  tone="danger"
                  title={failure.problem.title}
                  onDismiss={rolls.dismiss}
                  actions={
                    // With nobody rolled, the panel under the banner has the same button.
                    failure.size !== null && !empty && roster.length < failure.size ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => rolls.rollParty(failure.size ?? 1)}
                      >
                        Roll a party
                      </Button>
                    ) : undefined
                  }
                >
                  {failure.problem.detail === '' ? undefined : failure.problem.detail}
                </Banner>
              )}
              {empty ? (
                // A section of its own, so focus goes to the party's heading when the first character takes its place.
                <section className={styles.choices}>
                  {spec !== null && usual !== null && spec.min_level > usual.level && (
                    <p className={styles.muted}>{`The game rolls level ${usual.level} characters.`}</p>
                  )}
                  <div className={styles.fill}>
                    <Field label="Characters">
                      <NumberInput
                        value={size}
                        min={1}
                        max={LIMITS.rosterPlaces}
                        onChange={(next) => setSize(next ?? usual?.size ?? null)}
                      />
                    </Field>
                    <Button
                      variant="primary"
                      icon="dice"
                      loading={rolling === 'party'}
                      onClick={() => rolls.rollParty(size ?? usual?.size ?? 1)}
                    >
                      Roll a party
                    </Button>
                    <Button variant="secondary" icon="edit" onClick={() => setMaking(true)}>
                      {makeLabel}
                    </Button>
                    {available.length > 0 && (
                      <Button variant="secondary" icon="users" onClick={() => setChoosing(true)}>
                        Use your characters
                      </Button>
                    )}
                  </div>
                </section>
              ) : (
                <PartyRows rolling={rolling} onRollAnother={rolls.rollAgain} />
              )}
              {!empty && mine && (
                <div className={styles.addRow}>
                  <SectionLabel>Add</SectionLabel>
                  <div className={styles.add}>
                    {addButtons('secondary', full ? 'The party is full.' : undefined)}
                  </div>
                </div>
              )}
            </div>
          </Panel>
        </div>
        <div className={styles.side}>
          <BeginPanel
            table={table}
            begin={begin}
            rolling={rolling !== null}
            buttonElsewhere={buttonInBar}
            buttonRef={beginButton}
          />
          <FriendsPanel table={table} />
        </div>
      </div>
      {buttonInBar && (
        <div className={styles.bar}>
          <BeginButton begin={begin} rolling={rolling !== null} buttonRef={beginButton} />
        </div>
      )}

      {choosing && (
        <StoredCharacters characters={available} onAdd={addStored} onClose={() => setChoosing(false)} />
      )}
      <CharacterWizard
        open={making}
        onClose={() => {
          setMaking(false);
          setUnfinished(hasDraft(userId, table.id));
        }}
        onCreated={(character) => void onCreated(character)}
      />
      <TableSettingsDialog />
    </div>
  );
}

/**
 * A game with no referee before it starts: the ways to fill its party, the party in marching order, the start, the game's
 * rules, and the friends in the game with their invite link. It takes the place of the lobby, which a table with a referee
 * has.
 *
 * @param props.banner - What the table page shows above any of its screens, such as a lost connection.
 */
export function PartyPage({ banner }: { banner?: ReactNode }) {
  const table = useTableDetail();
  if (table === null) return null;
  return (
    <PageLayout
      headerActions={
        <>
          <RulesReference />
          <ProfileMenu />
        </>
      }
      footer={<SiteInfo />}
    >
      <Party table={table} banner={banner} />
    </PageLayout>
  );
}
