import { encounterAudience, capitalizeFirst } from '@bxvtt/shared/text';
import { useId } from 'react';
import {
  useAction,
  useCanSend,
  useCombatStage,
  useLegalCommand,
  usePlayerTextContext,
  usePlayerView,
  useShortcut,
  useShownGame,
  useShownMode,
  useTableUi,
  formatShortcut,
} from '@/app';
import { PileRow, Row } from '@/features/explore/SceneThings';
import { useFocusFallsToMap } from '@/features/explore/mapFocus';
import { useExploreSend } from '@/features/explore/useExploreSend';
import { Button, SectionLabel, useDialogOpen } from '@/ui';
import { useOrderRefusal } from './orders';
import { hexEyebrow, hexPlace, type HexPlace } from './place';
import styles from './travel.module.css';

/**
 * Why nothing on the hex can be done now: the creatures the party has met. It reads the encounter on screen, and it's
 * `null` while the party travels.
 */
function useBlocked(): string | null {
  const mode = useShownMode();
  const met = encounterAudience(usePlayerTextContext());
  if (mode !== 'encounter' && mode !== 'battle' && mode !== 'tactical') return null;
  return `${capitalizeFirst(met.text)} ${met.plural ? 'are' : 'is'} here.`;
}

/** The terrain's name as a button that opens its rules. */
export function TerrainButton({ terrain }: { terrain: NonNullable<HexPlace['terrain']> }) {
  const open = useTableUi((s) => s.openCompendium);
  return (
    <button
      type="button"
      className={styles.terrain}
      aria-label={`${terrain.label}, rules`}
      onClick={() => open({ kind: 'rules', id: terrain.id })}
    >
      {terrain.label}
    </button>
  );
}

/** The line over the heading: the hex's address, after the terrain's name where the heading isn't the terrain. */
export function HexEyebrow({ place }: { place: HexPlace }) {
  if (!place.named || place.terrain === null) return <p className={styles.eyebrow}>{hexEyebrow(place)}</p>;
  return (
    <p className={styles.eyebrow}>
      <TerrainButton terrain={place.terrain} />
      <span>{` · Hex ${place.at}`}</span>
    </p>
  );
}

/** The heading's text: a name, or the terrain as a button that opens its rules. */
export function HexHeading({ place }: { place: HexPlace }) {
  return place.named || place.terrain === null ? place.heading : <TerrainButton terrain={place.terrain} />;
}

/**
 * What is on the party's hex, each with its act, and the landmarks in sight. Every act comes from what the view says is
 * here. A town or an entrance that the map has at the same address offers none.
 */
export function HexThings({ place }: { place: HexPlace }) {
  const { view } = useShownGame();
  const { send, pendingType } = useExploreSend();
  const refusal = useOrderRefusal();
  const blocked = useBlocked();
  const onFocus = useFocusFallsToMap();
  const takeLegal = useLegalCommand('take_treasure') !== null;
  const takePermission = useCanSend('take_treasure');
  // The summary of a fight offers the goods on the ground too, at every table.
  const offered = useCombatStage((s) => s.aftermath !== null);
  const hereId = useId();
  const sightId = useId();
  const travel = view?.travel;
  if (travel == null) return null;
  const townReason = blocked ?? refusal('enter_town', travel.enter_town_rejections);
  const { entrances, pile, landmarks } = place;
  return (
    <div className={styles.things} onFocus={onFocus}>
      {place.town && (
        <Button
          size="sm"
          variant="secondary"
          icon="town"
          className={styles.town}
          shortcut={formatShortcut('shift+r')}
          loading={pendingType === 'enter_town'}
          disabled={townReason !== null}
          disabledReason={townReason}
          onClick={() => void send({ command_type: 'enter_town' })}
        >
          Enter town
        </Button>
      )}
      {(entrances.length > 0 || pile !== null) && (
        <div>
          <SectionLabel id={hereId}>Here</SectionLabel>
          <ul className={styles.list} aria-labelledby={hereId}>
            {entrances.map((entrance) => {
              const reason = blocked ?? refusal('enter_dungeon', entrance.rejections);
              return (
                <Row
                  key={entrance.dungeon_id}
                  icon="door"
                  action={
                    <Button
                      size="sm"
                      variant="secondary"
                      aria-label={`Enter ${entrance.name}`}
                      loading={pendingType === 'enter_dungeon'}
                      disabled={reason !== null}
                      disabledReason={reason}
                      onClick={() =>
                        void send({ command_type: 'enter_dungeon', dungeon_id: entrance.dungeon_id })
                      }
                    >
                      Enter
                    </Button>
                  }
                >
                  {entrance.name}
                </Row>
              );
            })}
            {pile !== null && (
              <PileRow
                pile={pile}
                take={{ legal: takeLegal && blocked === null && !offered, permission: takePermission }}
                run={(command, options) => void send(command, options)}
              />
            )}
          </ul>
        </div>
      )}
      {landmarks.length > 0 && (
        <div>
          <SectionLabel id={sightId}>In sight</SectionLabel>
          <ul className={styles.list} aria-labelledby={sightId}>
            {landmarks.map((landmark) => (
              <li key={landmark.name} className={styles.landmark}>
                <span>{landmark.name}</span>
                <span className={styles.directions}>{landmark.directions}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** A key and the palette's entry for one act on the hex. */
function HexKey({
  id,
  label,
  icon,
  keys,
  run,
}: {
  id: string;
  label: string;
  icon: 'town' | 'door' | 'coins';
  keys?: string;
  run: () => void;
}) {
  const definition = { id: `travel.${id}`, label, group: 'Travel' };
  const dialogOpen = useDialogOpen();
  useShortcut({
    ...definition,
    keys: keys ?? '',
    enabled: keys !== undefined,
    // The list of keys is a dialog too and shows only the shortcuts that are enabled, so this one stays enabled.
    run: () => {
      if (!dialogOpen) run();
    },
  });
  useAction({ ...definition, icon, ...(keys !== undefined && { shortcut: keys }), run });
  return null;
}

/**
 * The keys for what is on the hex, which work also while the page column is folded and the bar on a phone is closed:
 * `Shift` `R` enters the town, and `U` the one entrance here. The palette lists every act. A held key does nothing, so
 * the key that enters a town doesn't go on to open the town's rest card.
 */
export function HexKeys() {
  const view = usePlayerView();
  const mode = useShownMode();
  const refusal = useOrderRefusal();
  const { send } = useExploreSend();
  const canTake = useCanSend('take_treasure').allowed;
  const offered = useCombatStage((s) => s.aftermath !== null);
  const place = hexPlace(view);
  const travel = view?.travel;
  if (place === null || travel == null || mode !== 'traveling' || view?.mode !== 'traveling') return null;
  const open = place.entrances.filter((entrance) => refusal('enter_dungeon', entrance.rejections) === null);
  return (
    <>
      {place.town && refusal('enter_town', travel.enter_town_rejections) === null && (
        <HexKey
          id="town"
          label="Enter town"
          icon="town"
          keys="shift+r"
          run={() => void send({ command_type: 'enter_town' })}
        />
      )}
      {open.map((entrance) => (
        <HexKey
          key={entrance.dungeon_id}
          id={`enter.${entrance.dungeon_id}`}
          label={`Enter ${entrance.name}`}
          icon="door"
          keys={place.entrances.length === 1 ? 'u' : undefined}
          run={() => void send({ command_type: 'enter_dungeon', dungeon_id: entrance.dungeon_id })}
        />
      ))}
      {place.pile !== null && canTake && !offered && (
        <HexKey
          id="pile"
          label="Pick up dropped goods"
          icon="coins"
          run={() => void send({ command_type: 'take_treasure', feature_id: 'pile' })}
        />
      )}
    </>
  );
}
