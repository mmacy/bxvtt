import type { AdventureListing } from '@bxvtt/shared/protocol';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  describeProblem,
  getApi,
  SiteInfo,
  useCaller,
  useAdventureBook,
  useIsReferee,
  useMembers,
  useTableDetail,
  useTableStoreApi,
  useTableUi,
} from '@/app';
import {
  Badge,
  Banner,
  breakpoints,
  Button,
  DropdownMenu,
  IconButton,
  Panel,
  PageLayout,
  useMediaQuery,
  Wordmark,
} from '@/ui';
import { lobbyBookRoom, useWindowSize } from '@/ui/layout/bookRoom';
import { ProfileMenu, RulesReference } from '@/features/home';
import { SavesDialog } from '@/features/referee';
import { LoadAdventures } from '@/features/campaign/LoadAdventures';
import { BetweenParty, PartyUnavailable } from '@/features/campaign/Between';
import { NewParty, PlayerAdventures } from './CampaignLobby';
import { AdventurePicker } from './AdventurePicker';
import { InvitePanel } from './InvitePanel';
import { MembersPanel } from './MembersPanel';
import { RosterPanel } from './RosterPanel';
import { LobbySaves } from './LobbySaves';
import { StartGamePanel } from './StartGamePanel';
import { TableSettingsDialog, useIsTableDefault } from './TableSettingsDialog';
import { TableSettingsSummary } from './TableSettingsSummary';
import { useTableMenu } from './TableMenu';
import styles from './lobby.module.css';

/** Below the phone breakpoint the party comes right after the start button. */
const PHONE_QUERY = `(max-width: ${breakpoints.phone - 1}px)`;
/** The width where the lobby becomes one column, the same as in `lobby.module.css`. */
const ONE_COLUMN_WIDTH = 860;
const ONE_COLUMN_QUERY = `(max-width: ${ONE_COLUMN_WIDTH}px)`;

/** The default adventure to suggest: the first sample, or else the first adventure. */
function suggested(adventures: AdventureListing[]): string | null {
  return adventures.find((a) => a.source === 'sample')?.id ?? adventures[0]?.id ?? null;
}

/**
 * The table's settings for everyone: a read-only summary. A referee also sees whether the settings are their default
 * and a button that opens the settings dialog at "Creating characters", which the players need first.
 */
function TableSettingsPanel() {
  const referee = useIsReferee();
  const isDefault = useIsTableDefault();
  const openSettings = useTableUi((s) => s.setSettingsOpen);
  return (
    <Panel
      title="Table settings"
      meta={referee && isDefault ? <Badge tone="neutral">Your default</Badge> : undefined}
      actions={
        referee ? (
          <Button
            size="sm"
            variant="secondary"
            icon="settings"
            onClick={() => openSettings(true, 'characters')}
          >
            Change settings
          </Button>
        ) : undefined
      }
    >
      <TableSettingsSummary />
    </Panel>
  );
}

/**
 * The lobby before the game starts: the people at the table, the party in marching order, the table's settings,
 * and for the referee, the invite link, the adventure, and the start button. A player reads the settings and has
 * none of the referee's controls.
 */
export function LobbyPage({ banner }: { banner?: ReactNode }) {
  const table = useTableDetail();
  const referee = useIsReferee();
  const members = useMembers();
  const caller = useCaller();
  const [adventures, setAdventures] = useState<AdventureListing[] | null>(null);
  const [adventureError, setAdventureError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const tableId = table?.id ?? null;
  const menu = useTableMenu('lobby');
  const campaign = table?.phase === 'between' ? table.campaign : undefined;
  const [newParty, setNewParty] = useState(false);
  const store = useTableStoreApi();
  const savesOpen = useTableUi((s) => s.savesOpen);
  const setSavesOpen = useTableUi((s) => s.setSavesOpen);
  const phone = useMediaQuery(PHONE_QUERY);
  const windowOneColumn = useMediaQuery(ONE_COLUMN_QUERY);
  // `PageLayout` reports the width of the column that the container queries in `lobby.module.css` measure. Each
  // report records whether the pane was open when it was taken, so a report from before the pane opened or closed is
  // known to be out of date.
  const [measured, setMeasured] = useState<{ width: number; paneOpen: boolean } | null>(null);
  const paneNow = useRef(false);
  const reportColumn = useCallback((width: number) => setMeasured({ width, paneOpen: paneNow.current }), []);
  const bookOpen = useAdventureBook((s) => s.open && s.screen === 'lobby');
  const paneFits = useWindowSize((w) => lobbyBookRoom(w).fits);
  const paneOpen = bookOpen && paneFits;
  useLayoutEffect(() => {
    paneNow.current = paneOpen;
  });
  const fresh = measured !== null && measured.paneOpen === paneOpen;
  const oneColumn = fresh ? measured.width <= ONE_COLUMN_WIDTH : windowOneColumn;
  // How the blocks were last laid out. When the pane opens or closes, the column's width changes a moment later, and a
  // block that moves in the page loses focus, so the blocks keep their layout until the new width is in.
  const [held, setHeld] = useState<'one' | 'two' | null>(null);
  const wantedLayout = oneColumn && !paneOpen ? 'one' : 'two';
  if ((fresh || held === null) && held !== wantedLayout) setHeld(wantedLayout);
  const layoutNow = fresh || held === null ? wantedLayout : held;

  const [reload, setReload] = useState(0);
  const loadAdventures = useCallback(async () => {
    if (campaign && tableId) {
      const detail = await getApi().getTable(tableId, { campaign: 'adventures' });
      store.getState().receiveTable(detail);
    }
    setReload((n) => n + 1);
  }, [campaign, store, tableId]);

  useEffect(() => {
    if (!referee || tableId === null) return;
    let cancelled = false;
    getApi()
      .listAdventures(tableId)
      .then(
        (list) => {
          if (cancelled) return;
          setAdventures(list.items);
          setAdventureError(null);
          setSelected((current) =>
            current !== null && list.items.some((a) => a.id === current) ? current : suggested(list.items),
          );
        },
        (error: unknown) => {
          if (cancelled) return;
          const message = describeProblem(error);
          setAdventureError(`${message.title}. ${message.detail}`);
        },
      );
    return () => {
      cancelled = true;
    };
  }, [referee, tableId, reload]);

  if (table === null) return null;
  const available = campaign
    ? adventures?.filter((item) =>
        campaign.adventures.some((a) => a.listing.id === item.id && a.fits !== false),
      )
    : adventures;
  const adventure =
    available?.find((a) => a.id === selected) ??
    (campaign && available ? available.find((a) => a.id === suggested(available)) : null) ??
    null;
  const online = members.filter((m) => m.online).length;

  const picker = referee && (
    <Panel title="Adventure" meta="Referees only">
      <AdventurePicker
        tableId={table.id}
        campaign={campaign}
        adventures={adventures}
        error={adventureError}
        selectedId={adventure?.id ?? null}
        onSelect={setSelected}
        onChanged={loadAdventures}
      />
    </Panel>
  );
  const newPartyItem = {
    label: 'New party',
    danger: true,
    icon: 'users' as const,
    onSelect: () => setNewParty(true),
  };
  const blocks = {
    main: (
      <div key="main" className={styles.main}>
        <Panel title="Party">
          <RosterPanel />
        </Panel>
        {/* Every member reads the settings early, and a referee sets them before the players create characters. */}
        <TableSettingsPanel />
        {picker}
      </div>
    ),
    start: (
      <div key="start" className={styles.start}>
        {referee ? (
          <Panel title="Start game">
            <StartGamePanel table={table} adventure={adventure} />
            <LobbySaves />
          </Panel>
        ) : (
          <>
            <Banner tone="neutral" icon="hourglass" title="Waiting for the referee to start" />
            <LobbySaves />
          </>
        )}
      </div>
    ),
    rest: (
      <aside key="rest" className={styles.side}>
        <Panel title="People at the table" meta={`${members.length}`} bodyPadding="sm">
          <MembersPanel />
        </Panel>
        {referee && (
          <Panel title="Invite players">
            <InvitePanel />
          </Panel>
        )}
      </aside>
    ),
  };
  // Two columns put the party on the left. One column puts the start button first, and then on a phone the party,
  // so the referee doesn't scroll past the settings to reach it.
  const order: (keyof typeof blocks)[] = phone
    ? ['start', 'main', 'rest']
    : layoutNow === 'one'
      ? ['start', 'rest', 'main']
      : ['main', 'start', 'rest'];

  return (
    <PageLayout
      width="default"
      onColumnWidth={reportColumn}
      brand={
        <RouterLink to="/" aria-label="bxvtt home" className={styles.brand}>
          <Wordmark size="sm" />
        </RouterLink>
      }
      nav={
        <RouterLink to="/" className={styles.navLink}>
          Home
        </RouterLink>
      }
      headerActions={
        <>
          <RulesReference />
          <DropdownMenu
            align="end"
            trigger={<IconButton icon="menu" label="Table menu" size="sm" />}
            items={campaign && referee ? [...menu.items, newPartyItem] : menu.items}
          />
          <ProfileMenu />
        </>
      }
      footer={<SiteInfo />}
    >
      <div className={styles.page}>
        {banner && <div className={styles.stickyBanner}>{banner}</div>}
        <header className={styles.header}>
          <div>
            <p className={styles.kicker}>Lobby</p>
            <h1 className={styles.title}>{table.name}</h1>
          </div>
          <div className={styles.headerMeta}>
            <Badge tone="success" icon="users">
              {online} of {members.length} online
            </Badge>
            {caller.member && (
              <Badge tone="neutral" icon="flag">
                Caller: {caller.isMe ? 'you' : caller.member.name}
              </Badge>
            )}
          </div>
        </header>

        {/* The blocks keep one parent and a key each, so changing their order on a resize moves them and keeps
            their state. Their order in the page is the order on screen, so the tab order follows it. */}
        {campaign ? (
          campaign.unavailable ? (
            <Panel title="Party unavailable">
              <PartyUnavailable lost={campaign.lost} />
              {referee && (
                <Button variant="danger" onClick={newPartyItem.onSelect}>
                  New party
                </Button>
              )}
            </Panel>
          ) : (
            <div className={styles.campaignColumns}>
              <Panel title="Party">
                <BetweenParty state={campaign} />
              </Panel>
              <div className={styles.campaignStack}>
                {campaign.adventures_pending ? (
                  <Panel title="Adventures">
                    <LoadAdventures gameNumber={campaign.game_number} />
                  </Panel>
                ) : referee ? (
                  <>
                    {picker}
                    <Panel title="Start game">
                      <StartGamePanel key={adventure?.id} table={table} adventure={adventure} />
                    </Panel>
                  </>
                ) : (
                  <>
                    <PlayerAdventures state={campaign} />
                    <Banner tone="neutral" icon="hourglass" title="Waiting for the referee to start" />
                  </>
                )}
              </div>
              <div className={styles.campaignStack}>
                <TableSettingsPanel />
                {blocks.rest}
              </div>
            </div>
          )
        ) : (
          <div className={styles.columns}>{order.map((block) => blocks[block])}</div>
        )}
      </div>
      {newParty && campaign && <NewParty state={campaign} close={() => setNewParty(false)} />}
      {menu.dialogs}
      <TableSettingsDialog />
      <SavesDialog open={savesOpen} onOpenChange={setSavesOpen} />
    </PageLayout>
  );
}
