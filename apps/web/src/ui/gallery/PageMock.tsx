import { useState } from 'react';
import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { Prose } from '../components/Prose';
import { SectionLabel } from '../components/SectionLabel';
import { Parchment } from '../components/Surfaces';
import { StatusLine } from '../layout/StatusLine';
import {
  ActionBar,
  ActionBarItem,
  Dock,
  GameClock,
  PageFoldButton,
  TableLayout,
  TableTopBar,
} from '../layout/TableLayout';
import { MapPlaceholder, PartyTab } from './TableMock';
import styles from './TableMock.module.css';

function RoomAndStory() {
  return (
    <>
      <section className={styles.room}>
        <div className={styles.roomHead}>
          <h2>Gatehouse stair</h2>
          <PageFoldButton />
        </div>
        <Parchment variant="plain">
          <Prose text="A flight of worn steps runs down from the roofless gatehouse into the undercroft of the priory." />
        </Parchment>
      </section>
      <section className={styles.story}>
        <SectionLabel>Story</SectionLabel>
        <p>The party enters the gatehouse stair.</p>
        <p>The ferry grounds at the landing stage of Corvane&apos;s Holm.</p>
      </section>
    </>
  );
}

/** A TableLayout with the page column filled, no tool rail, and a StatusLine, for the kit gallery. */
export function KitPageMock() {
  const [walking, setWalking] = useState(true);
  return (
    <div className={styles.frame} data-page-mock="">
      <TableLayout
        topBar={
          <TableTopBar
            tableName="The Drowned Bell"
            mode="exploring"
            clock={<GameClock time="Day 1, 08:30" />}
          />
        }
        page={<RoomAndStory />}
        stage={<MapPlaceholder />}
        dock={
          <Dock
            tabs={[
              { value: 'party', label: 'Party', icon: 'users', content: <PartyTab /> },
              {
                value: 'journal',
                label: 'Journal',
                icon: 'journal',
                content: (
                  <div className={styles.tabBody}>
                    <Badge tone="info">Day 1, 08:30</Badge>
                  </div>
                ),
              },
            ]}
          />
        }
        actionBar={
          <ActionBar
            aria-label="Party actions"
            status={
              walking ? (
                <StatusLine
                  person={{ name: 'Cy', color: 'weld' }}
                  action={{ label: 'Stop', onClick: () => setWalking(false) }}
                >
                  Cy is walking the party to the guardroom.
                </StatusLine>
              ) : (
                <StatusLine icon="footprints">Walk to the guardroom.</StatusLine>
              )
            }
          >
            <ActionBarItem>
              <Button size="sm" icon="search">
                Search
              </Button>
            </ActionBarItem>
            <ActionBarItem>
              <Button size="sm" icon="ear">
                Listen
              </Button>
            </ActionBarItem>
            <ActionBarItem>
              <Button size="sm" icon="torch">
                Light
              </Button>
            </ActionBarItem>
            <ActionBarItem>
              <Button size="sm" icon="rest">
                Rest
              </Button>
            </ActionBarItem>
          </ActionBar>
        }
      />
    </div>
  );
}
