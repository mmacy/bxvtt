# The hex map

`HexMap` draws a map of the country on a canvas: a sheet of vellum with a hexagon for each six-mile hex. It takes its chart, the party's place, and the moves as properties, and it reads no store, so any screen with a chart can show one.

```tsx
<HexMap
  chart={travel.chart}
  at={travel.at}
  crossedPercent={travel.crossed_percent}
  moves={travel.moves}
  chosen={direction}
  onChoose={setDirection}
/>
```

| File | Contents |
| --- | --- |
| `geometry.ts` | Where the hexes lie, which hex a point is in, and where an arrow key takes the cursor. |
| `view.ts` | Which part of the sheet the screen shows. |
| `text.ts` | The text of the cursor's sentences and the popover, and what a click or Enter does on a hex. |
| `theme.ts`, `signs.ts` | The colours, from the design system's tokens, and the ink drawings. |
| `labels.ts` | Which names fit, and where. |
| `marker.ts` | When a new chart corrects the last one. |
| `paint.ts` | Draws the whole sheet. |
| `hexCanvas.ts` | The camera, the gestures, and the frames. |
| `HexMap.tsx`, `HexDetails.tsx` | The canvas in the page: the keyboard, the live region, the menu, the popover, and the buttons. |

## Rules

- The map draws what the chart has. A hex that isn't in `chart.hexes` is bare paper, whatever is known about its neighbours.
- `moves[].to` says where a march leads. The neighbours in `geometry.ts` move the keyboard cursor and nothing else.
- Nothing on the map says that the party might be lost. The player view doesn't say so either.
- A screen that needs more on the map passes `layers`. A layer draws over the sheet, and adds rows to a hex's menu, parts to its popover, and sentences to its reading. Code that knows a layer's purpose, such as a referee's tool, stays with the screen that passes it.

## See it

`npm run dev -w @bxvtt/web` serves the harness at `/hexmap-harness.html`. It draws the charts in `fixtures/`, which are the `travel` objects of responses from bxapi, and a map of 30 by 20 hexes.
