import { useEffect, useMemo, useState } from 'react';
import { Button, Select, SegmentedControl, Switch } from '@/ui';
import type { Board } from '../board';
import { TacticalBoard } from '../TacticalBoard';
import type { BoardClick, BoardCursor, BoardEffect, BoardHighlights, BoardHit, Square } from '../types';
import { scenes, type SceneId } from './fixtures';
import styles from './Harness.module.css';

const SPEEDS = [
  { value: '0', label: 'Instant' },
  { value: '0.5', label: 'Fast' },
  { value: '1', label: 'Normal' },
  { value: '1.8', label: 'Slow' },
];

const SCENES = scenes();

const sceneFromAddress = (): SceneId => {
  const wanted = new URLSearchParams(window.location.search).get('scene');
  return SCENES.find((scene) => scene.id === wanted)?.id ?? 'map';
};

const square = (value: Square | null): string => (value ? `${value[0]}, ${value[1]}` : 'none');

/** The page at `/board-harness.html`, which shows every scene and animation of the board in isolation. */
export function Harness() {
  const [sceneId, setSceneId] = useState<SceneId>(sceneFromAddress);
  const [reset, setReset] = useState(0);
  const [board, setBoard] = useState<Board | null>(null);
  const [speed, setSpeed] = useState('1');
  const [lens, setLens] = useState(false);
  const [hazards, setHazards] = useState(false);
  const [marks, setMarks] = useState(false);
  const [hover, setHover] = useState<Square | null>(null);
  const [click, setClick] = useState<BoardClick | null>(null);
  const [cursor, setCursor] = useState<BoardCursor | null>(null);
  const [follow, setFollow] = useState(true);

  const scene = SCENES.find((candidate) => candidate.id === sceneId) ?? SCENES[0];
  if (!scene) throw new Error('The harness has no scenes.');

  // A referee with the lens on sees monsters' hit points. A player never does.
  const tokens = useMemo(
    () => scene.tokens.map((token) => (token.side === 'monsters' && !lens ? { ...token, hp: null } : token)),
    [scene, lens],
  );
  const party = scene.tokens.find((token) => token.side === 'party');
  const foe = scene.tokens.find((token) => token.side === 'monsters');

  const effects = useMemo<BoardEffect[]>(() => {
    if (!hazards || !foe) return scene.effects;
    const [fx, fy] = foe.square;
    return [
      {
        kind: 'web',
        squares: [
          [fx - 1, fy],
          [fx - 1, fy - 1],
        ],
      },
      {
        kind: 'burning_oil_pool',
        squares: [
          [fx + 1, fy],
          [fx + 1, fy + 1],
        ],
      },
    ];
  }, [hazards, foe, scene]);

  const highlights = useMemo<BoardHighlights>(() => {
    const base: BoardHighlights = { hover };
    if (!marks || !party || !foe) return base;
    const [px, py] = party.square;
    const moves = new Map<string, { endsMove: boolean }>();
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        if (dx !== 0 || dy !== 0)
          moves.set(`${px + dx},${py + dy}`, { endsMove: Math.max(Math.abs(dx), Math.abs(dy)) > 2 });
      }
    }
    const [fx, fy] = foe.square;
    const area: Square[] = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) area.push([fx + dx, fy + dy]);
    return {
      ...base,
      moves,
      path: [
        [px, py],
        [px + 1, py],
        [px + 2, py + 1],
      ],
      area,
      aim: [fx, fy],
    };
  }, [marks, party, foe, hover]);

  // Frame the figures when a scene opens.
  useEffect(() => {
    if (board) board.frameOn(scene.tokens.map((token) => token.square));
  }, [board, scene]);

  const ready = board !== null;
  const run = (action: (board: Board) => unknown): void => {
    if (board) void action(board);
  };

  return (
    <div className={styles.page}>
      <div className={styles.bar}>
        <SegmentedControl
          aria-label="Scene"
          size="sm"
          value={sceneId}
          onValueChange={(value) => {
            setSceneId(value as SceneId);
            setFollow(true);
          }}
          options={SCENES.map((candidate) => ({ value: candidate.id, label: candidate.label }))}
        />
        <div className={styles.group}>
          <Button
            size="sm"
            disabled={!ready || !party}
            onClick={() =>
              run(
                (b) =>
                  party &&
                  b.walk(party.id, [
                    [party.square[0] + 1, party.square[1]],
                    [party.square[0] + 2, party.square[1]],
                    [party.square[0] + 2, party.square[1] + 1],
                  ]),
              )
            }
          >
            Walk
          </Button>
          <Button
            size="sm"
            disabled={!ready || !party || !foe}
            onClick={() => run((b) => party && foe && b.strike(party.id, foe.id, false))}
          >
            Melee
          </Button>
          <Button
            size="sm"
            disabled={!ready || !party || !foe}
            onClick={() => run((b) => party && foe && b.strike(party.id, foe.id, true))}
          >
            Missile
          </Button>
          <Button
            size="sm"
            disabled={!ready || !foe}
            onClick={() =>
              run(async (b) => {
                if (!foe) return;
                b.floater(foe.id, '-3', '#ff6b61');
                await b.flinch(foe.id);
              })
            }
          >
            Hit
          </Button>
          <Button
            size="sm"
            disabled={!ready || !party}
            onClick={() =>
              run((b) => party && (b.flare(party.id, '#b9a4ff'), b.floater(party.id, 'sleep', '#b9a4ff')))
            }
          >
            Cast
          </Button>
          <Button
            size="sm"
            disabled={!ready || !foe}
            onClick={() => run((b) => foe && b.floater(foe.id, 'miss', '#c9c5b8'))}
          >
            Text
          </Button>
          <Button
            size="sm"
            disabled={!ready || !foe}
            onClick={() =>
              run(async (b) => {
                if (!foe) return;
                await b.remove(foe.id);
                b.addBody(foe.square);
              })
            }
          >
            Fall
          </Button>
          <Button size="sm" variant="ghost" disabled={!ready} onClick={() => setReset((n) => n + 1)}>
            Reset
          </Button>
        </div>
        <div className={styles.group}>
          <Button size="sm" disabled={!ready} onClick={() => run((b) => b.zoom(1.25))}>
            Zoom in
          </Button>
          <Button size="sm" disabled={!ready} onClick={() => run((b) => b.zoom(0.8))}>
            Zoom out
          </Button>
          <Button size="sm" disabled={!ready} onClick={() => run((b) => b.fit())}>
            Show all
          </Button>
          <Button
            size="sm"
            disabled={!ready || follow}
            onClick={() => {
              setFollow(true);
              run((b) => b.frameOn(scene.tokens.map((token) => token.square)));
            }}
          >
            Follow the fight
          </Button>
        </div>
        <div className={styles.group}>
          <Switch label="Referee lens" checked={lens} onCheckedChange={setLens} />
          <Switch label="Webs and oil" checked={hazards} onCheckedChange={setHazards} />
          <Switch label="Sample marks" checked={marks} onCheckedChange={setMarks} />
          <div className={styles.select}>
            <Select
              aria-label="Animation speed"
              size="sm"
              value={speed}
              onValueChange={setSpeed}
              options={SPEEDS}
            />
          </div>
        </div>
      </div>
      <div className={styles.stage}>
        <TacticalBoard
          // A new key makes a new board, so a figure an animation moved or removed comes back.
          key={`${scene.id}:${reset}`}
          ref={setBoard}
          field={scene.field}
          tokens={tokens}
          bodies={scene.bodies}
          effects={effects}
          highlights={highlights}
          speed={Number(speed)}
          ariaLabel={`Battlefield: ${scene.label}`}
          describeCursor={(at) => (at.tokenId ? 'Enter chooses this figure.' : undefined)}
          onHover={(hit: BoardHit) => setHover(hit.square)}
          onClick={setClick}
          onCursor={setCursor}
          onCamera={() => setFollow(false)}
        />
      </div>
      <div className={styles.status} aria-live="off">
        <span>
          <strong>Pointer</strong> {square(hover)}
          {' · '}
          <strong>Last choice</strong>{' '}
          {click
            ? `${square(click.cell)}${click.keyboard ? ' (keyboard)' : click.touch ? ' (touch)' : ''}${click.tokenId ? `, ${click.tokenId}` : ''}`
            : 'none'}
        </span>
        <span>
          <strong>Cursor</strong>{' '}
          {cursor ? cursor.text : 'not showing. Tab to the board, or press an arrow key on it.'}
        </span>
      </div>
    </div>
  );
}
