import { useState } from 'react';
import { ArrivalSheet } from '../components/ArrivalSheet';
import { Button } from '../components/Button';
import { Prose } from '../components/Prose';
import { findTerms } from '../lib/match';
import { Parchment } from '../components/Surfaces';
import { Grid, Specimen } from './parts';

// Texts from the invented adventure that the design used, "The Old Saltworks", and one line with accents for the find.

const tally = `Scratched into the wall above the tubs, in rows of five:

IIII IIII IIII IIII IIII
IIII IIII IIII I

The last stroke is fresh.`;

const brack = `The kobolds of the warren call themselves the Brack. They trade with the village by night and fear the thing in the pans more than they fear the party.

If the party parleys, Mother Brack asks for salt, not gold.`;

const levelNotes = `What every room on this level shares:
- Walls and floor: cut rock, crusted with salt. The crust is slippery when wet, and a character who runs on it falls on a 1 in 6.
- Ceilings: 10 feet in the rooms, 12 feet in the main gallery, propped with salt-hardened timber that is still sound.
- Doors: heavy pine, swollen with damp. Every door on this level is stuck unless the key says otherwise.
- Light: none. The kobolds see in the dark and carry no lights.
The Saltlicker kobolds live in rooms B4, B6, and B7, and they keep a lookout in B2.`;

const wardensWatch = `The door opens on a long, low room that runs the width of the hall above the pans. A row of narrow windows looks down onto the boiling floor, their glass grey with soot, and a bench beneath them is worn pale where men once sat and watched. The air is warmer here than anywhere else in the works, and it smells of lamp oil and old tobacco.

At the far end, a cot stands against the wall under a blanket folded square. A pair of boots waits beside it, laced and ready, crusted with salt to the ankle. A rack holds six iron-shod staves, and one hook in the row is empty. A bell hangs from a bracket over the door, its rope tied up out of reach.

The east wall is covered from floor to ceiling in chalk. Someone has drawn the halls below as a map, each pan a neat square, each sluice an arrow, and beside each square a column of dates. The dates stop forty years ago, on the same night, in every column. Below the last row, in a different and shakier hand, someone has written the same three words over and over until the chalk ran out.

On the table by the cot lies a brass lantern with its shutters closed. It is still warm.`;

/** The lantern first, so a paragraph gap falls inside the first eight lines. */
const lantern = `On the table by the cot lies a brass lantern with its shutters closed. It is still warm.

At the far end, a cot stands against the wall under a blanket folded square. A pair of boots waits beside it, laced and ready, crusted with salt to the ankle. A rack holds six iron-shod staves, and one hook in the row is empty. A bell hangs from a bracket over the door, its rope tied up out of reach.

The east wall is covered from floor to ceiling in chalk. Someone has drawn the halls below as a map, each pan a neat square, each sluice an arrow, and beside each square a column of dates.`;

const brackLong = `${brack}

Mother Brack keeps the tribe's salt in B7, and her guards sleep across its door.`;

const accents = `Édouard the chandler sells chalk by the pound. The Café Brûlé above the quay buys his CHALK too.`;

const saltworks = {
  name: 'The Old Saltworks',
  text: 'A square adit is cut into the cliff above the tideline, its timber frame bleached white by salt. Iron rails run out of it and stop at the edge of the rock. Cold air breathes out of the dark, and it tastes of brine.',
};

const brineGalleries = {
  name: 'The Brine Galleries',
  text: 'The gallery runs straight back into the headland, wide enough for two carts to pass. White crust coats the walls and crunches underfoot. Somewhere ahead, water drips into water.',
};

const panHalls = {
  name: 'The Pan Halls',
  text: 'The stair opens into a long hall of black stone, its roof lost in the dark. Rusted iron pans as wide as a cottage floor stand in rows, each one crusted white to the brim. The air is warm, and it smells of old smoke and of something dead.',
};

/** Steps through the marks of a find, as the adventure module's counter does. */
function FindSpecimen() {
  const [current, setCurrent] = useState(0);
  const terms = ['chalk', 'cafe'];
  const count = findTerms(accents, terms).length;
  return (
    <Specimen
      title="Find marks"
      note="An array of terms marks each one anywhere in a word, ignoring case and accents. The current match is filled."
    >
      <Parchment variant="plain">
        <Prose
          text={accents}
          variant="dock"
          highlight={terms}
          currentMatch={current}
          paragraphIdPrefix="find"
        />
      </Parchment>
      <Button variant="secondary" size="sm" onClick={() => setCurrent((value) => (value + 1) % count)}>
        Next match
      </Button>
    </Specimen>
  );
}

/** A clamp that the caller controls, open from the start. */
function ControlledClamp() {
  const [open, setOpen] = useState(true);
  return (
    <Specimen title="Clamp open, on parchment" note="A controlled clamp: the caller keeps the open state.">
      <Parchment variant="plain">
        <Prose text={wardensWatch} variant="dock" clampLines={8} expanded={open} onExpandedChange={setOpen} />
      </Parchment>
    </Specimen>
  );
}

export function ProseSpecimens() {
  return (
    <>
      <Grid min={340}>
        <Specimen
          title="Prose, card"
          note="The scene panel. Blank lines make paragraphs, and a single line break stays."
        >
          <Parchment variant="note">
            <Prose text={tally} variant="card" />
          </Parchment>
        </Specimen>
        <Specimen
          title="Prose, feed"
          note="Handouts, arrival sheets, and room text in the feed. A search string marks each match."
        >
          <Parchment variant="plain">
            <Prose text={tally} variant="feed" highlight="the" />
          </Parchment>
        </Specimen>
        <Specimen title="Prose, journal" note="The journal's opening, entries, and quest offers.">
          <Parchment variant="plain">
            <Prose text={tally} variant="journal" />
          </Parchment>
        </Specimen>
        <Specimen title="Prose, dock, notes voice" note="Referee notes, in the interface face.">
          <Prose text={brack} variant="dock" voice="notes" />
        </Specimen>
        <Specimen
          title="Dash run"
          note="A run of lines that start with a hyphen is set off by a gap, and a wrapped line hangs."
        >
          <Prose text={levelNotes} variant="dock" voice="notes" />
        </Specimen>
        <FindSpecimen />
        <Specimen title="Clamp closed" note="Four lines across paragraphs. The last line fades.">
          <Prose text={brackLong} variant="dock" voice="notes" clampLines={4} />
        </Specimen>
        <Specimen
          title="Clamp closed, on parchment"
          note="Eight lines of text the players read, with a paragraph gap inside them."
        >
          <Parchment variant="plain">
            <Prose text={lantern} variant="dock" clampLines={8} />
          </Parchment>
        </Specimen>
        <ControlledClamp />
        <Specimen title="Clamp that fits" note="A text no longer than the clamp has no fade and no toggle.">
          <Prose text={brack} variant="dock" voice="notes" clampLines={8} />
        </Specimen>
        <Specimen
          title="Clamp one line over"
          note="Five lines under a four-line clamp show whole, because the toggle is taller than the line it would hide. At this width the text is five lines."
        >
          <Prose text={brack} variant="dock" voice="notes" clampLines={4} />
        </Specimen>
      </Grid>
      <Specimen title="Prose, book" note="The adventure module: 16 px, at most 33em wide.">
        <Parchment variant="plain">
          <Prose
            text={wardensWatch}
            variant="book"
            highlight={['chalk']}
            currentMatch={1}
            paragraphIdPrefix="book"
          />
        </Parchment>
      </Specimen>
      <Grid min={340}>
        <Specimen
          title="Arrival sheet, card"
          note="Two places on the scene panel: the dungeon's name is the title."
        >
          <ArrivalSheet
            form="card"
            headingLevel={3}
            showSingleHeading={false}
            places={[saltworks, brineGalleries]}
          />
        </Specimen>
        <Specimen title="Arrival sheet, feed, one place" note="The feed line above already names the level.">
          <ArrivalSheet form="feed" headingLevel={4} showSingleHeading={false} places={[panHalls]} />
        </Specimen>
        <Specimen
          title="Arrival sheet, dock, one place"
          note="Nothing above the sheet names the place, so its name is the title."
        >
          <ArrivalSheet form="dock" headingLevel={3} showSingleHeading places={[panHalls]} />
        </Specimen>
        <Specimen
          title="Arrival sheet, dock, two places"
          note="Each place's text is clamped to eight lines. The level's text is shorter, so it shows whole."
        >
          <ArrivalSheet
            form="dock"
            headingLevel={3}
            showSingleHeading
            clampLines={8}
            places={[{ name: 'The Old Saltworks', text: wardensWatch }, brineGalleries]}
          />
        </Specimen>
        <Specimen title="Arrival sheet, three places">
          <ArrivalSheet
            form="feed"
            headingLevel={4}
            showSingleHeading={false}
            places={[saltworks, brineGalleries, panHalls]}
          />
        </Specimen>
      </Grid>
    </>
  );
}
