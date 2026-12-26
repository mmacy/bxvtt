---
title: Web client, UI kit, and map
sidebar_label: Web client, UI kit, and map
description: Architecture of apps/web and @bxvtt/shared/text, including the /kit component gallery, @/app hooks, canvas dungeon renderer, and event prose.
sidebar_position: 2
---

# Web client, UI kit, and map

`apps/web` is split into four layers with one-way dependencies, paired with `@bxvtt/shared/text` for human-readable game prose:

- **`src/ui` (`@/ui`):** Design tokens, self-hosted variable fonts, icons, and accessible React + Radix primitives.
- **`src/map` (`@/map`):** Standalone HTML canvas dungeon renderer, minimap, themes, and keyboard cursor.
- **`src/app` (`@/app`):** Router, `BxvttClient` + `TableConnection` wiring, Zustand table stores, permission helpers, command queue, and shortcut/palette registries.
- **`src/features` (`@/features/*`):** Screen modules (`home`, `games`, `adventures`, `party`, `friends`, `saves`, `lobby`, `table`, `wizard`, `sheet`, `town`, `explore`, `combat`, `feed`, `journal`, `compendium`, and `referee`).

## Design system and UI kit (`apps/web/src/ui`)

While `npm run dev` is running, inspect every design token, surface, and component specimen live in the browser:

- **Component gallery:** [http://localhost:5180/kit](http://localhost:5180/kit)
- **Full-screen table layout mock:** [http://localhost:5180/kit/table](http://localhost:5180/kit/table)

Both routes load lazily (`lazyPart`) so gallery code stays out of the main bundle.

### Visual language and token rules

- **Candlelight chrome and vellum paper:** Chrome uses warm lampblack and umber (`--color-surface-*`) with brass accents (`--color-accent`) so the dungeon map remains the brightest surface on screen. `Parchment` (`data-surface="paper"`) applies vellum and iron-gall ink strictly to character sheets, handouts, and the journal.
- **Author text:** Render text that an adventure's author or the referee wrote, such as descriptions, journal entries, and notes, with `Prose`. It starts a paragraph at each blank line, keeps a single line break, sets off a run of lines that start with `- `, marks search matches, and clamps a long text to `clampLines` lines with a faded last line and a **Show more** toggle. `variant` picks the type scale for the surface, and `voice` picks Fraunces for text the players read (`read-aloud`) or the interface face for referee notes (`notes`). Every variant is at most `--measure-reading` (33em) wide. `ArrivalSheet` draws a first arrival's dungeon and level texts on one sheet of parchment, each under its place's name. The find matcher that `Prose` marks with (`findTerms`, `matchesEveryTerm`, and `foldForMatch` in `ui/lib/match.ts`) ignores case and accents, and features import it from `@/ui`. The compendium's catalog text uses its own `CatalogProse` in `features/compendium/Parts.tsx`.
- **Three typefaces:** **Fraunces** for display headings and wordmark, **Atkinson Hyperlegible Next** for UI copy and stat blocks, and **Rokkitt** (`--font-numeric`) for dice, ability scores, hit points, armour class, coins, and the game clock.
- **Three token tiers:** Raw `--palette-*` values are referenced only inside `tokens.css`; components and features consume semantic role tokens (`--color-*`) and scale tokens (`--space-*`, `--text-*`, `--radius-*`, `--duration-*`, `--z-*`).
- **Single portal layer:** Dialogs, drawers, menus, selects, comboboxes, and popovers all share `--z-layer` (`1200`) and render in portals so nested popups stack naturally in open order without custom `z-index` overrides.
- **WCAG label-in-name key hints:** Pass keyboard hints via `<Button shortcut="G">Set out</Button>` (or `ActionBarMenu` / `ToolRailButton`), which renders visual keycaps outside the accessible label and sets `aria-keyshortcuts`.
- **Hover help:** Pass `tooltip` only where a control shows its icon alone, with the control's label as the text, and `disabledReason` with `disabled` so an unavailable control stays focusable and says why. Never use the native `title` attribute on a control, because `npm run lint` rejects it. See "Hover help" in the kit README for the props and the writing rules.

See [`apps/web/src/ui/README.md`](https://github.com/mmacy/bxvtt/blob/main/apps/web/src/ui/README.md) for the complete export catalog.

## App hooks, command pacing, and feature testing (`apps/web/src/app`)

Feature components never call `fetch` or open sockets directly; they import hooks from `@/app`:

- **What the party perceives:** The player view states everything the party perceives: the entered areas with their known room traps (`trap_state`), the visible features with their trap states and whether an authored cache is `emptied`, the known transitions, the entrance, the caches in reach (`features_here`), and item names (`item_names` and `item_names_plural`). `partyHere(view)` and `useHere()` pick out what is at the party's cell (the area, caches, features, transitions, the known room trap, a dropped pile, and whether the party stands on the entrance), so a screen lists them without deriving them. Name a monster in a command by the ID in `view.encounter.groups[].members`, and show its name from `creatureNames` in `@bxvtt/shared/text`.
- **State and permissions:** Narrow selectors (`useParty()`, `useHere()`, `useGameMode()`, `useShownMode()`, `useRefereeLens()`, `useMySeats()`, `useCaller()`) subscribe to slices of `TableProvider`, while `useCanSend(commandType, memberId?)`, `useCanControlMember`, `useCanActForParty`, and `useCanDeclare` return `{ allowed, reason }` matching server rules for disabled button tooltips.
- **Deliberate vs. repeatable command queueing (`useSendCommand`):**
  - Default calls (`send(cmd)`) represent deliberate clicks or form submissions: up to 3 commands queue in order while a request is in flight, paced to 4 commands per second, deduplicating double-clicks and dropping stale queued moves with a toast if the mode or party square changed.
  - The exploring arrow keys (`features/explore/partyKeys.ts`) send one command at a time: the up arrow steps forward, and the other arrows turn the party. Each press works out its direction from the party's facing when it sends, so a forward press right after a turn steps the new way. Fresh presses wait in order, up to three. A held up arrow's repeats pass `{ repeatable: true }` and are dropped silently while a command is in flight, so holding the key never stacks up steps. A held turn key turns once.
- **Map interaction bus (`useMapBus`):** Decouples `features/referee` and `features/table` from `features/explore` for active rail tools, camera focus requests, and interactive cell/edge picking (`requestPick({ kind: 'cell' | 'edge', prompt })`).
- **Documentation link and versions (`SiteInfo`):** Every screen shows a link to the published documentation, a link to the Open Game License, and the versions in its bottom left corner. Pass `<SiteInfo />` as the `footer` of a `PageLayout`, or `layout="stack"` under the play screen's tool rail, where each name sits over its version. The bxvtt version is the root `package.json` version, which `apps/web/vite.config.ts` writes into the build as `__BXVTT_VERSION__` (declared in `src/build-info.d.ts`), so the client shows its own build's version without asking the server. The bxapi and osrlib versions come from `bxapi.meta` in `GET /api/health`, which the server sends only to a request with a user's token. `useServerVersions` (`src/app/serverVersions.ts`) reads the route once the stored identity is known and again when the token changes, so the line shows the bxvtt version alone before sign-in and while the game service is down. A screen reader gets one hidden sentence that names each version, and the visible text is `aria-hidden`.
- **Component tests (`renderWithTable`):** Mount any feature inside a populated table store, `KitProvider`, router, and spy-backed `createFakeApi()` using snapshots captured from a real server (`fixtureSnapshot(stage, role)` for `lobby`, `town`, `exploring`, `encounter`, `battle`, `tactical-declare`, and `tactical-round`). See [`apps/web/src/features/README.md`](https://github.com/mmacy/bxvtt/blob/main/apps/web/src/features/README.md).

## The play screen's frame (`apps/web/src/features/table`)

`PlayShell` puts the parts of the play screen into the kit's `TableLayout`:

- **Page column (`PlayPage` in `PlayShell.tsx`):** `RoomBlock` from `features/explore`, then `FeedPanel` from `features/feed`. In an encounter, `EncounterPanel` from `features/combat` is the last block, so its choices stay at the foot and the story's newest lines are right above them. `holdPageOpen` in `src/app/pageFold.ts` keeps the column open while it needs the reader, and leaves the stored preference alone.
- **Stage (`Stage.tsx`):** The scene for the game's mode, with the cards that show over it.
- **Line beside the actions (`ActionLine` in `ShellActionBar.tsx`):** One sentence at a time, from `useActionLine` in `@/app`. The kit's `StatusLine` stays mounted and keeps its height while it's empty, so the buttons never move.

`StoryProvider` wraps the whole shell and holds the story's filter, search, scroll position, and count of unread entries, because the story's own components unmount below 640 pixels. Pass it `visible` so that it knows whether anyone can read the story. Anything that announces an entry or shows a card for it reads `visible` from `useStory()` first.

`useNoReferee()` says whether the table is a game with no referee, and `useAlone()` whether one person is in it. Alone, no part of the screen names the person. `useWatchPlace` compares the text of the place with what the browser showed there last, and `usePlaceNews` gives the marks. The browser stores a short print of each text, never the text.

## Battle on the grid (`apps/web/src/features/combat/tactical`)

A battle with `combat_mode: "tactical"` draws a board of squares, an order strip above it, and the Battle tab beside it. The screen shows what bxapi's `encounter.tactical` view states and never works out a rule. A player's browser receives no invisible monster and no monster hit points. On the grid the party sees every monster on the field that isn't invisible, in the light or not, so the view lists them all.

- **Board (`board/`):** `TacticalBoard` mounts a `Board`, which owns a canvas and draws the battlefield as pixel art in an oblique view: the floor, the walls and columns that stand up from it, and the figures. The board reports clicks, hovers, and the keyboard cursor through callbacks and decides nothing about the rules. A figure's hit point bar stands against its feet, and its name goes under it when another figure stands in the square above (`board/labels.ts`), so neither covers a neighbour. To see every scene and animation in isolation, start `@bxvtt/web` (`npm run dev -w @bxvtt/web`) and open `/board-harness.html` on the dev server, such as <http://localhost:5180/board-harness.html> (`?scene=` picks a scene).
- **Order strip (`order.ts`, `OrderStrip.tsx`):** Between rounds, `buildStrip` shows only the next round, such as "Before round 2". With individual initiative, it lists combatants in `view.order`. With side initiative, it lists **Party** then **Enemy**. The view identifies the acting side in `side_acting` but doesn't say which side goes first. The **Party** entry lists four phases when `tactical_side_turns` is `phases`. During playback, `viewSoFar` updates the strip as each turn starts or ends. Each item in the `ol` has an accessible name. The strip scrolls to the current entry, sideways on narrow screens. It scrolls smoothly unless you use reduced motion. A faded edge marks more entries beyond it (`clipOf`).
- **Turn changes (`usePlayback.ts`, `turnHold.ts`, `frame.ts`, `earlyInput.ts`):** When a command passes the turn, `useFrame.before` stores the previous game and its tactical state. The panel and action bar show that state until the board plays the turn change or you skip it. During that time, `useTacticalSlice` in `hooks.ts` returns `fresh: false` to disable orders. If playback fails, the client moves on to the next entry. If the game arrives without a feed entry, the wait ends after `HOLD_GRACE_MS`. The controls skip this wait with reduced motion or when the same turn continues. When one game brings several turns, `gameSoFar` adds each turn that has played to the stored game. A press belongs to the turn in which it began: `pressIsOver` in `earlyInput.ts` drops one that lifts in a later turn.
- **Target square and focus (`board/board.ts`, `turnFocus.ts`):** Moving the pointer or pressing an arrow key changes the target square. Panning leaves it in place. A click acts only when the press and the release are on the same square, and it finds the figure from the square, as `Enter` does. During keyboard play, `useTurnFocusOnBoard` moves focus to the board when you start a round or the control in focus disappears. It leaves focus in the story or a text field.
- **Monsters' account (`account.ts`, `useAccount.ts`, `AccountPanel.tsx`):** After the monsters act, `monstersAccount` writes what happened to the party from the feed's events. The account appears when the playback of the monsters' turns ends, announces itself once, and stays at the top of the Battle tab until the person closes it or the next round starts.
- **Referee lens (`board/lens.ts`, `field.ts`, `tokens.ts`):** The lens data comes only from the referee state (`useRefereeState()`), which is `null` for a player and for a referee with the lens off. With the lens on, the board shows the whole battlefield, darkens the squares the party hasn't seen, shows a hit point bar over each monster, and marks the monsters the party can't see, which are the invisible ones, with an eye icon, on the board and in the strip. With the lens off, a referee's screen matches a player's.
- **Layout under 1100 px (`BattleSheet.tsx`, `frame.module.css`):** A sheet replaces the **Battle** tab. You can still use the board above it. The collapsed sheet is about 120 px tall. During your turn, it shows the selected member, their status, and one line of text. It expands to at most 70% of the stage height. `useBoardRoom` (`boardRoom.ts`) measures the space above the sheet for the camera and the view controls. If the controls don't fit in one or two columns, the browser hides them and skips them when you press `Tab`. Under 640 px, the battle fills the screen and the tool rail disappears.
- **Key list (`BattleKeys.tsx`):** Entries marked `listOnly` in `useShortcut` appear in the shortcuts dialog under "Battle" but never run. They list board keys that the board handles itself, such as the arrow keys and Space, and stand in for same-labelled shortcuts that other components register. Pass `display` to show a key as another set of keycaps, such as "1 to 9".
- **Battle end:** The summary after a battle on the grid has no range track and no replay, because both draw an abstract battle. `summarizeFight` sets `tactical` when the fight has a `tactical_round` event.
- **Stale choices:** The Battle tab compares the tactical state's `revision` with the game's. While the state is older, the controls stay on screen, disabled, and the tab's heading shows a spinner named "Updating choices".

Test the pure parts in `order.test.ts`, `account.test.ts`, and `lens.test.ts`, and the components with `renderWithTable` and the `tactical-declare` and `tactical-round` fixtures (see `frame.test.tsx` and `tactical.test.tsx`). The board has its own tests in `board/`. `apps/web/src/app/testing/fixtures/capture-tactical-fixtures.mjs` captures the two fixtures again against a running server, and its header gives the commands. To play a battle by hand, set the table's ruleset to `combat_mode: "tactical"` through the table ruleset API, with `tactical_side_turns` and `individual_initiative` for the other two modes.

## Canvas dungeon map (`apps/web/src/map`)

`DungeonMap` and `Minimap` render a `LevelMap` built via `fromPlayerView(playerView, levelKey, { extras, lightRadiusFeet })` or `fromReferee(refereeView, levelKey)`:

- **Tile-cached 60 fps rendering:** Static geometry (rock, floor, grid, merged wall runs, doors, transitions, and fog veil) paints into cached 512-pixel offscreen tiles at the active zoom level, while labels, flickering torchlight, tokens, strokes, pins, pings, remote pointers, and the ruler draw in screen space only when dirty or animating.
- **Accessible keyboard cursor:** In `pick-cell`, `pick-edge`, `pin`, `ping`, and `ruler` tools, focusing the canvas activates a keyboard cell/edge cursor (`Arrow` keys to step, `E` / `Shift+E` to rotate edges, `Enter` to confirm, `Esc` to cancel) paired with a polite ARIA live region announcing rooms, doors, and relative coordinates.
- **Standalone development harness:** Start `@bxvtt/web` (`npm run dev -w @bxvtt/web`) and open [http://localhost:5180/map-harness.html](http://localhost:5180/map-harness.html) (supports `?fixture=hills&layer=player&theme=parchment`) to test themes, tools, overlays, and frame timing in isolation. See [`apps/web/src/map/README.md`](https://github.com/mmacy/bxvtt/blob/main/apps/web/src/map/README.md).

## Game text humanization (`packages/shared/src/text`)

`@bxvtt/shared/text` converts `bxapi` events, rejection codes, and command schemas into natural B/X sentences so players never see raw IDs (`character-0001`), catalog lot names (`Torches (6)`), or dotted codes (`combat.attack.out_of_reach`):

- Build and carry forward a `TextContext` across revisions (`contextFromPlayerView`, which reads the view's item names and plurals, `extendContextWithCatalog`, `extendContextWithEntryNames` for a feed entry's name snapshot, and `extendContextWithReferee` when the referee lens is on) so names of consumed potions and defeated monster groups survive after leaving the live view. The context also names each creature of the open encounter from the player view, such as `Goblin 2`, so a combat line reads "Brenna hits Goblin 2" and not "a goblin". Item names are `osrlib`'s display names, such as "hand mirror" and "50’ coil of rope", and an item that no context names reads "something", never the words of its ID.
- Call `describeEvents` / `describeGameEntry` for feed and playback lines (emitting `line.refereeDetail` separately for referee coordinates) and `describeRejections` for refused commands.
- Unit tests in `packages/shared` verify 100% template coverage against `packages/shared/src/text/data/codes.json`, failing whenever `osrlib` introduces an unhandled event code, rejection code, command, or field. See [`packages/shared/src/text/README.md`](https://github.com/mmacy/bxvtt/blob/main/packages/shared/src/text/README.md).
