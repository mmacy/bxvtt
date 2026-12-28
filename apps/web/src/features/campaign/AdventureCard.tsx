import type { CampaignAdventure, PlayerView } from '@bxvtt/shared/protocol';
import { count } from '@bxvtt/shared/text';
import { useEffect, useId, useState } from 'react';
import { getApi, useTableId } from '@/app';
import { Badge, Button, Card, Dialog, LinkButton, Prose, Spinner } from '@/ui';
import { sizeLine } from '@/features/adventures/About';
import { CheckBadge } from '@/features/adventures/Check';
import { partyRecommendation } from '@/features/lobby/partyLine';
import styles from './campaign.module.css';

function Journal({ choice, close }: { choice: CampaignAdventure; close: () => void }) {
  const table = useTableId();
  const { id, name } = choice.listing;
  const [entries, setEntries] = useState<PlayerView['journal'] | 'error'>();
  useEffect(() => {
    let active = true;
    void getApi()
      .request<Pick<PlayerView, 'journal'>>(
        'GET',
        `/api/tables/${encodeURIComponent(table)}/campaign/adventures/${encodeURIComponent(id)}/journal`,
      )
      .then(
        (result) => {
          if (active) setEntries(result.journal);
        },
        () => {
          if (active) setEntries('error');
        },
      );
    return () => {
      active = false;
    };
  }, [table, id]);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
      title="Journal"
      description={name}
      footer={<Button onClick={close}>Back</Button>}
    >
      {entries === undefined ? (
        <Spinner label="Loading" />
      ) : entries === 'error' ? (
        <p role="alert">Journal unavailable</p>
      ) : (
        <>
          <p>{entries.length ? count(entries.length, 'entry', 'entries') : 'No entries'}</p>
          {entries.map((entry, i) => (
            <div key={i}>
              {entry.speaker && <strong>{entry.speaker}</strong>}
              <Prose text={entry.text} variant="journal" />
            </div>
          ))}
        </>
      )}
    </Dialog>
  );
}

export function AdventureCard({
  choice,
  date,
  reason,
  problem,
  choose,
}: {
  choice: CampaignAdventure;
  date: string;
  reason: string | null;
  problem?: string;
  choose?: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [journal, setJournal] = useState(false);
  const id = useId();
  const { listing, starts_over, status, added_by } = choice;
  const { name, map_name, description, hooks, check } = listing;
  const label = name + (date ? ', ' + date : '');
  const action = starts_over || status === 'new' ? 'Begin' : 'Resume';
  const more = expanded ? 'Show less' : 'Show more';
  return (
    <Card className={styles.adventure} padding="none" role="article" aria-labelledby={id}>
      <div className={styles.info}>
        <div className={styles.title}>
          <h3 className={styles.name} id={id}>
            {name}
          </h3>
          {starts_over ? (
            <Badge>Starts over</Badge>
          ) : status === 'won' ? (
            <Badge tone="success">Won</Badge>
          ) : (
            status === 'unfinished' && <Badge>Unfinished</Badge>
          )}
          {check && <CheckBadge verdict={check} />}
        </div>
        {listing.party && <span>{partyRecommendation(listing)}</span>}
        {listing.size && <span>{sizeLine(listing)}</span>}
        {map_name && <span>Map · {map_name}</span>}
        {added_by?.name && <span>Added by {added_by.name}</span>}
        {date && <span>{date}</span>}
        {choice.private && <span>Only on your list.</span>}
        <div className={styles.links}>
          {(description.trim() || hooks.length > 0) && (
            <LinkButton
              tone="quiet"
              aria-expanded={expanded}
              aria-label={`${more} about ${label}`}
              onClick={() => setExpanded(!expanded)}
            >
              {more}
            </LinkButton>
          )}
          {choice.journal && (
            <LinkButton aria-label={`Read the journal of ${label}`} onClick={() => setJournal(true)}>
              Read the journal
            </LinkButton>
          )}
        </div>
        {expanded && (
          <div className={styles.more}>
            {description && <p>{description}</p>}
            {hooks.map((hook, i) => (
              <p key={i}>{hook}</p>
            ))}
          </div>
        )}
        {journal && <Journal choice={choice} close={() => setJournal(false)} />}
      </div>
      {choose && !choice.proposed && (
        <div className={styles.actions}>
          <Button
            disabled={!!reason}
            disabledReason={reason}
            aria-label={`${action} ${label}`}
            onClick={choose}
          >
            {action}
          </Button>
          {problem && (
            <p role="alert" className={styles.problem}>
              {problem}
            </p>
          )}
        </div>
      )}
    </Card>
  );
}
