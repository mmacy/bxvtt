import type { AwayView } from '@bxvtt/shared/bxapi';
import type { CampaignState, TableDetail } from '@bxvtt/shared/protocol';
import {
  classInSentence,
  conditionLabel,
  contextFromPlayerView,
  formatClockReading,
  spellName,
} from '@bxvtt/shared/text';
import { lazy, Suspense, useState } from 'react';
import {
  companyOf,
  useIsReferee,
  useNoReferee,
  getApi,
  memberClassName,
  tokenClass,
  useApiAction,
  useGiveOrder,
  useMembers,
  useTableId,
  useTableUi,
  useTableUser,
  useTableStoreApi,
} from '@/app';
import { InviteDialog } from '@/features/friends';
import { TableSettingsDialog, useTableMenu } from '@/features/lobby';
import { CompanionSheet } from '@/features/sheet/CompanionSheet';
import { effectName, effectRemaining } from '@/features/sheet/actions';
import { deprivationText } from '@/features/sheet/deprivation';
import {
  effectParts,
  effectsBesideConditions,
  sheetFromMember,
  uniqueConditions,
} from '@/features/sheet/model';
import {
  AbilityScores,
  Conditions,
  Languages,
  SavingThrows,
  ScoreModifiers,
  SheetHeader,
  ThiefSkills,
  VitalsRow,
  XpProgress,
} from '@/features/sheet/SheetSections';
import { ReadOnlyInventory } from '@/features/sheet/StoredSheet';
import { WaitingPerson } from '@/features/sheet/WaitingToJoin';
import {
  Badge,
  Button,
  Card,
  ConditionChip,
  Dialog,
  DropdownMenu,
  Icon,
  IconButton,
  Parchment,
  SectionLabel,
  TokenPortrait,
} from '@/ui';
import sheet from '@/features/sheet/sheet.module.css';
import styles from './campaign.module.css';

const MapView = lazy(() => import('@/hexmap').then((m) => ({ default: m.HexMap })));
const Compendium = lazy(() => import('@/features/compendium').then((m) => ({ default: m.Compendium })));

type Party = NonNullable<CampaignState['party']>;
type Member = Party['members'][number];

export function BetweenMenu() {
  const menu = useTableMenu('play', { save: () => {} });
  const { compendiumOpen, compendiumEntry, setCompendiumOpen } = useTableUi();
  return (
    <>
      <DropdownMenu
        align="end"
        trigger={<IconButton icon="menu" label="Game menu" />}
        items={menu.items.slice(1)}
      />
      {menu.dialogs}
      <InviteDialog />
      <TableSettingsDialog />
      {compendiumOpen && (
        <Suspense fallback={null}>
          <Compendium open onOpenChange={setCompendiumOpen} entry={compendiumEntry} />
        </Suspense>
      )}
    </>
  );
}

export function PartyUnavailable({ lost }: { lost?: boolean }) {
  const store = useTableStoreApi();
  const setSaves = useTableUi((s) => s.setSavesOpen);
  const id = useTableId();
  const { run, pending } = useApiAction();
  const retry = async () => {
    const result = await run(() => getApi().getTable(id));
    if (result.ok) store.getState().receiveTable(result.value);
  };
  return (
    <section>
      <p>
        {lost
          ? "The party's record is gone."
          : "The game service can't read this party. Ask the server host to recover it."}
      </p>
      <div className={styles.links}>
        <Button onClick={() => setSaves(true)}>Saves</Button>
        {!lost && (
          <Button loading={pending} onClick={() => void retry()}>
            Try again
          </Button>
        )}
      </div>
    </section>
  );
}

export function BetweenSummary({ state }: { state: CampaignState }) {
  const { last, map, clock_rounds, start_hour } = state;
  return (
    <>
      {last?.outcome === 'fallen' && <strong>The party fell in {last.adventure_name}.</strong>}
      {last?.outcome === 'abandoned' && <strong>The party undid its visit to {last.adventure_name}.</strong>}
      <div className={styles.title}>
        {clock_rounds !== undefined && (
          <>
            <Icon name="clock" size={14} />
            {formatClockReading(clock_rounds, { startHour: start_hour })}
          </>
        )}
        {map && <span>{map.town_id ? map.town_name : map.at && `Wilderness, hex ${map.at}`}</span>}
      </div>
    </>
  );
}

function PartySheet({ party, member, close }: { party: Party; member: Member; close: () => void }) {
  const ctx = contextFromPlayerView({ ...party, party: party.members });
  const model = sheetFromMember(member, ctx);
  const effects = effectsBesideConditions(
    party.effects.filter((e) => e.character_id === member.id),
    model.conditions,
  );
  const hunger = deprivationText(party.deprivation[member.id] ?? {});
  return (
    <Dialog
      open
      size="lg"
      title={member.name}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <Parchment variant="plain" className={sheet.sheetPaper}>
        <SheetHeader model={model} />
        <VitalsRow model={model} />
        <XpProgress model={model} />
        <Conditions conditions={model.conditions} compact />
        {hunger && <p>{hunger}</p>}
        {effects.map((effect, i) => (
          <div key={i}>
            <ConditionChip
              label={effectName(effect, ctx)}
              duration={effectRemaining(effect.remaining_rounds)}
              tone="magic"
            />
            {effectParts(effect.modifiers).join(', ')}
          </div>
        ))}
        <AbilityScores model={model} />
        <div className={sheet.columns}>
          <div className={sheet.column}>
            <ScoreModifiers model={model} />
            <ThiefSkills skills={model.thiefSkills} />
            <ReadOnlyInventory model={model} />
          </div>
          <div className={sheet.column}>
            <SavingThrows model={model} />
            <Languages languages={model.languages} />
            {model.spellBook.length > 0 && (
              <section>
                <SectionLabel>Spell book</SectionLabel>
                {model.spellBook.map((id) => spellName(id, ctx)).join(', ')}
              </section>
            )}
            {model.memorized.length > 0 && (
              <section>
                <SectionLabel>Memorized</SectionLabel>
                {model.memorized
                  .map(
                    ({ spellId, reversed }) =>
                      (reversed && party.reversed_spell_names[spellId]) || spellName(spellId, ctx),
                  )
                  .join(', ')}
              </section>
            )}
          </div>
        </div>
      </Parchment>
    </Dialog>
  );
}

export function waitingClass(person: AwayView) {
  const name = memberClassName(person);
  return person.kind === 'player_character'
    ? name
    : `${person.kind === 'retainer' ? 'Retainer' : 'Companion'}, ${classInSentence(name)}`;
}

export function WaitingConditions({ person }: { person: AwayView }) {
  return (
    <>
      {(person.dead ? ['dead'] : uniqueConditions(person.conditions)).map((c) => (
        <Badge key={c} tone={c === 'dead' ? 'danger' : 'warning'}>
          {conditionLabel(c)}
        </Badge>
      ))}
    </>
  );
}

export function WaitingRow({
  person,
  owner,
  town,
}: {
  person: AwayView;
  owner: string | null;
  town?: string | null;
}) {
  return (
    <div className={styles.person}>
      <WaitingPerson name={person.name} classId={person.class_id} userId={owner} line={waitingClass(person)}>
        <WaitingConditions person={person} />
      </WaitingPerson>
      {town}
    </div>
  );
}

export function BetweenParty({ state }: { state: CampaignState }) {
  const { party, waiting, map } = state;
  const me = useTableUser()?.id;
  const referee = useIsReferee();
  const noReferee = useNoReferee();
  const members = useMembers();
  const id = useTableId();
  const order = useGiveOrder();
  const { run } = useApiAction();
  const [chosen, choose] = useState<string>();
  if (!party) return null;
  const selected = party.members.find((m) => m.id === chosen);
  const companion =
    chosen &&
    !selected &&
    companyOf({ view: { ...party, party: party.members }, seats: [] }, members, me ?? null).find(
      (person) => person.id === chosen,
    );
  const plays = party.members.some((m) => m.user_id === me && !m.conditions.includes('dead'));
  const assign = (memberId: string, user_id: string | null, name: string) =>
    run(
      () =>
        order(() =>
          getApi().request<TableDetail>(
            'PUT',
            `/api/tables/${encodeURIComponent(id)}/campaign/seats/${encodeURIComponent(memberId)}`,
            { body: { game_number: state.game_number, user_id } },
          ),
        ),
      { errorTitle: `Couldn't change who plays ${name}` },
    );
  const seat = (m: Member | AwayView) =>
    referee &&
    m.kind === 'player_character' && (
      <DropdownMenu
        align="end"
        trigger={<IconButton icon="more" label={`Who plays ${m.name}`} />}
        items={[
          ...members
            .filter((p) => p.role === 'player')
            .map((p) => ({ label: p.name, onSelect: () => void assign(m.id, p.user_id, m.name) })),
          { label: 'Empty seat (referee controls)', onSelect: () => void assign(m.id, null, m.name) },
        ]}
      />
    );
  return (
    <div className={styles.page}>
      <section className={styles.list}>
        {noReferee ? <SectionLabel level={2}>Party</SectionLabel> : <BetweenSummary state={state} />}
        <ol className={styles.rows} aria-label="Party in marching order">
          {party.marching_order.map((key) => {
            const m = party.members.find((p) => p.id === key);
            if (!m) {
              const person = party.companions.find((p) => p.id === key);
              return (
                person && (
                  <li key={key}>
                    <Button variant="ghost" onClick={() => choose(key)}>
                      {person.name}
                    </Button>
                  </li>
                )
              );
            }
            const owner = members.find((p) => p.user_id === m.user_id);
            const dead = m.conditions.includes('dead');
            return (
              <li key={key}>
                <Card padding="none" className={styles.row}>
                  <Button
                    variant="ghost"
                    className={styles.person}
                    aria-label={m.name}
                    aria-describedby={`party-${key} hp-${key}`}
                    onClick={() => choose(m.id)}
                  >
                    <TokenPortrait
                      name={m.name}
                      characterClass={tokenClass(m.class_id)}
                      color={owner?.color}
                      size={32}
                      state={dead ? 'dead' : 'normal'}
                      decorative
                    />
                    <span id={`party-${key}`} className={styles.character}>
                      <strong>{m.name}</strong>
                      <span>
                        {memberClassName(m)} {m.level}
                      </span>
                      {uniqueConditions(m.conditions).map((c) => (
                        <Badge key={c} tone={c === 'dead' ? 'danger' : 'warning'}>
                          {conditionLabel(c)}
                        </Badge>
                      ))}
                    </span>
                    {!dead && (
                      <span>
                        <span aria-hidden>
                          {m.current_hp}/{m.max_hp}
                        </span>
                        <span id={`hp-${key}`} className="visually-hidden">
                          {m.current_hp} of {m.max_hp} hit points
                        </span>
                      </span>
                    )}
                    {m.kind === 'player_character' && (
                      <Badge>{owner ? (owner.user_id === me ? 'You' : owner.name) : 'No player'}</Badge>
                    )}
                  </Button>
                  {seat(m)}
                  {noReferee && !plays && !owner && !dead && m.kind === 'player_character' && (
                    <DropdownMenu
                      align="end"
                      trigger={<IconButton icon="more" label={`Actions for ${m.name}`} />}
                      items={[
                        {
                          label: 'Play this character',
                          onSelect: () => void assign(m.id, me ?? null, m.name),
                        },
                      ]}
                    />
                  )}
                </Card>
              </li>
            );
          })}
        </ol>
      </section>
      {!!waiting?.length && (
        <section className={styles.list}>
          <SectionLabel level={2}>Waiting in town</SectionLabel>
          {waiting.some((m) => !m.dead && m.conditions.length > 0) && <span>Conditions at departure</span>}
          {waiting.map((m) => (
            <Card key={m.id} padding="none" className={styles.row}>
              <WaitingRow person={m} owner={m.user_id} town={m.town} />
              {seat(m)}
            </Card>
          ))}
        </section>
      )}
      {map && (
        <Suspense fallback={null}>
          <div className={styles.map}>
            <MapView chart={map.chart} at={map.at ?? ''} bare={!map.at} />
          </div>
        </Suspense>
      )}
      {companion && companion.member === null && (
        <Dialog
          open
          size="lg"
          title={companion.name}
          onOpenChange={(open) => {
            if (!open) choose(undefined);
          }}
        >
          <CompanionSheet person={companion} />
        </Dialog>
      )}
      {selected && <PartySheet party={party} member={selected} close={() => choose(undefined)} />}
    </div>
  );
}
