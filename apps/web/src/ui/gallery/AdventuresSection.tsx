import { useState } from 'react';
import { AdventureCard } from '../components/AdventureCard';
import { AskCard } from '../components/AskCard';
import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { ChoiceCard } from '../components/ChoiceCard';
import { CopyField } from '../components/CopyField';
import { Cover } from '../components/Cover';
import { Field } from '../components/Field';
import { NumberInput } from '../components/NumberInput';
import { PlayerChip } from '../components/PlayerChip';
import { toast } from '../components/toastStore';
import { ActionBar, ActionBarItem } from '../layout/ActionBar';
import { StatusLine } from '../layout/StatusLine';
import { cx } from '../lib/cx';
import { Caption, Grid, Row, Section, Specimen, Stack } from './parts';
import styles from './Gallery.module.css';

const bell = {
  name: 'The Drowned Bell',
  line: 'For 3 to 6 characters of level 1',
  description:
    "On still nights, the people of Hollin Ferry hear a bell tolling under the Grey Mere, from the sunken priory on Corvane's Holm. Since it began, the drowned dead have been seen walking on the causeway.",
};
const kiln = {
  name: 'The Kiln under Ashby Row',
  line: 'For 4 to 6 characters of levels 1 to 2',
  description:
    'The potters of Ashby Row fired their last kiln forty years ago, and the hill has smoked every winter since.',
};
const longName = 'The Long and Sorrowful Account of the Vaults below Greywater Abbey';
const link = 'https://bxvtt.example/join/G2Z48-57VX5';

/** An invented cover, drawn here so the gallery loads no file. */
const coverImage = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 400"><path fill="#13253a" d="M0 0h300v400H0z"/><path fill="#3a1610" d="M0 200h300v200H0z"/><path fill="#16120f" d="M0 300l60-50 50 26 40-126 40 126 50-26 60 50v100H0z"/><path fill="#e8a03c" d="M132 400v-82a18 18 0 0 1 36 0v82z"/></svg>',
)}`;

const ben = { id: 'ben', name: 'Ben', color: 'cerulean' };
const cy = { id: 'cy', name: 'Cy', color: 'weld' };

function Covers() {
  return (
    <Specimen
      title="Covers"
      note="A plate stands in for a missing image, and for one that doesn't load. On a window 720 px wide or narrower, every cover is a band."
      wide
    >
      <Row gap="lg" align="start">
        <Cover {...bell} size="lg" />
        <Cover name={bell.name} />
        <Cover {...kiln} image={coverImage} />
        <Cover name={longName} line={kiln.line} />
      </Row>
    </Specimen>
  );
}

function Shelf() {
  return (
    <Specimen
      title="Adventure cards"
      note="One link covers each card. A plate has the name and the party line on it, and an image has them as text under it."
      wide
    >
      <ul className={styles.shelf}>
        <li>
          <AdventureCard
            {...bell}
            headingLevel={4}
            link={<a href="#adventures" />}
            badges={<Badge tone="success">Playing</Badge>}
          />
        </li>
        <li>
          <AdventureCard
            {...kiln}
            headingLevel={4}
            image={coverImage}
            link={<a href="#adventures" />}
            badges={
              <>
                <Badge tone="success">Playing</Badge>
                <Badge appearance="outline">Added</Badge>
              </>
            }
          />
        </li>
        <li>
          <AdventureCard
            name={longName}
            line={kiln.line}
            description="A rolled dungeon of one level."
            headingLevel={4}
            link={<a href="#adventures" />}
            badges={<Badge appearance="outline">Rolled</Badge>}
          />
        </li>
        <li>
          <AdventureCard name="The Vaults below Greywater" headingLevel={4} link={<a href="#adventures" />} />
        </li>
      </ul>
    </Specimen>
  );
}

function Choices() {
  const [size, setSize] = useState<number | null>(3);
  const [rolling, setRolling] = useState(false);
  return (
    <Specimen
      title="Choice cards"
      note="The button is the choice's title. Press the first one to see it busy."
      wide
    >
      <div className={styles.choices}>
        <ChoiceCard
          title="Roll a party"
          icon="users"
          buttonIcon="dice"
          primary
          loading={rolling}
          onClick={() => {
            setRolling(true);
            setTimeout(() => setRolling(false), 2000);
          }}
          note="This adventure is written for levels 3 to 5."
          control={
            <Field label="Characters">
              <NumberInput value={size} onChange={setSize} min={1} max={8} />
            </Field>
          }
        >
          The game rolls a party of level 1 characters and outfits it.
        </ChoiceCard>
        <ChoiceCard
          title="Use your characters"
          icon="user"
          disabled
          disabledReason="The adventure has already begun."
          onClick={() => {}}
        >
          They join as you made them.
        </ChoiceCard>
        <ChoiceCard title="Make a character" icon="edit" onClick={() => {}}>
          You choose the class, the gear, and the name.
        </ChoiceCard>
      </div>
    </Specimen>
  );
}

function Asking() {
  const [sending, setSending] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const agree = () => {
    setSending(true);
    setTimeout(() => {
      setSending(false);
      setAgreed(true);
    }, 1200);
  };
  return (
    <Specimen
      title="Ask cards"
      note="The first is for a person who is asked. Agree, and it waits for the rest. The last is for the person who asked."
      wide
    >
      <Row gap="lg" align="start">
        <AskCard
          asker={{ name: 'Ana', color: 'madder' }}
          answers={
            agreed
              ? []
              : [
                  { label: 'Agree', onClick: agree },
                  { label: 'Keep playing', onClick: () => {} },
                ]
          }
          sending={sending ? 0 : null}
          progress={agreed ? 'Waiting for Cy to agree.' : undefined}
          people={[cy]}
          announce="none"
        >
          Ana wants to restore “The crypt”, saved at Day 1, 14:20.
        </AskCard>
        <AskCard
          icon="user"
          detail="Let them in only if you've heard from Ben that it's really them."
          answers={[
            { label: 'Let Ben in', onClick: () => {} },
            { label: 'Decline', onClick: () => {} },
          ]}
          announce="none"
        >
          Someone wants to come back as Ben from another browser.
        </AskCard>
        <AskCard
          asker={{ name: 'Ana', color: 'madder' }}
          progress="Waiting for Ben and Cy to agree."
          people={[ben, cy]}
          announce="none"
        >
          Ana wants to restore “Before we opened the iron door and the bell began to toll again”, saved at Day
          1, 14:20.
        </AskCard>
        <AskCard answers={[{ label: 'Cancel', onClick: () => {} }]} announce="none">
          Waiting for Ben and Cy to agree.
        </AskCard>
      </Row>
    </Specimen>
  );
}

function BarActions() {
  return (
    <>
      {(
        [
          ['Search', 'search'],
          ['Listen', 'ear'],
          ['Light', 'torch'],
          ['Rest', 'rest'],
        ] as const
      ).map(([label, icon]) => (
        <ActionBarItem key={label}>
          <Button size="sm" icon={icon}>
            {label}
          </Button>
        </ActionBarItem>
      ))}
    </>
  );
}

function StatusLines() {
  const [walking, setWalking] = useState(true);
  const lines = [
    {
      id: 'walk',
      status: walking ? (
        <StatusLine
          person={{ name: 'Cy', color: 'weld' }}
          action={{ label: 'Stop', onClick: () => setWalking(false) }}
        >
          Cy is walking the party to the guardroom.
        </StatusLine>
      ) : (
        <StatusLine />
      ),
    },
    { id: 'hint', status: <StatusLine icon="footprints">Walk to the guardroom.</StatusLine> },
    {
      id: 'message',
      status: (
        <StatusLine person={{ name: 'Ben', color: 'cerulean' }} label="Ben">
          I think the statue is hollow. Can somebody hold the lantern while I look under it, before the oil
          runs out and we have to walk back?
        </StatusLine>
      ),
    },
  ];
  return (
    <Specimen
      title="Status line"
      note="In an action bar as wide as the stage beside two columns, and as wide as a phone. Stop empties the first line."
      wide
    >
      <Stack>
        {lines.map((line) => (
          <Stack key={line.id} gap="sm">
            <div className={cx(styles.bar, styles.barStage)}>
              <ActionBar aria-label="Party actions" status={line.status}>
                <BarActions />
              </ActionBar>
            </div>
            <div className={cx(styles.bar, styles.barPhone)}>
              <ActionBar aria-label="Party actions on a phone" status={line.status}>
                <BarActions />
              </ActionBar>
            </div>
          </Stack>
        ))}
      </Stack>
    </Specimen>
  );
}

/** The parts of the shelf, the party step, friends, and the line beside the actions. */
export function AdventuresSection() {
  return (
    <Section
      id="adventures"
      title="Adventures and friends"
      description="The shelf and its covers, the ways to fill a party, and what friends see of each other."
    >
      <Covers />
      <Shelf />
      <Choices />
      <Asking />
      <Grid min={320}>
        <Specimen title="Player chips" note="Who plays a character, on the character's row.">
          <Row gap="lg">
            <PlayerChip name="Cy" color="weld" />
            <PlayerChip name="Ben" color="cerulean" away="Away" />
            <PlayerChip name="Ana" color="madder" label="You" />
            <PlayerChip name="Bartholomew of the Mere" color="slate" away="Away" />
          </Row>
        </Specimen>
        <Specimen title="Copy field" note="Focus selects the whole link.">
          <div className={styles.narrow}>
            <Stack>
              <CopyField
                value={link}
                label="Invite link"
                copyLabel="Copy link"
                onCopy={() => toast.success('Invite link copied')}
              />
              <CopyField
                value={`${link}/a-return-link-as-the-one-primary-button`}
                label="Return link"
                copyLabel="Copy link"
                variant="primary"
                onCopy={() => toast.success('Return link copied')}
              />
              <CopyField value="" label="Return link" copyLabel="Copy link" loading onCopy={() => {}} />
              <Caption>Secondary, primary, and waiting for its link</Caption>
            </Stack>
          </div>
        </Specimen>
      </Grid>
      <StatusLines />
    </Section>
  );
}
