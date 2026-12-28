// The Toll at Crookback Bridge with no map, for the tests that aren't about travel: the party enters the bridge straight
// from Wethercote. It's made from the Toll, so the two can't drift, and the build writes it among the server's test
// fixtures, where no table is offered it.
import { document as toll } from './the-toll-bridge.mjs';

const document = structuredClone(toll);
const { payload } = document;
delete payload.setting;
delete payload.placement;
// Without a map there are no hexes to enter.
payload.triggers = payload.triggers.filter(({ when }) => when.pattern_type !== 'hex_entered');
// The tests that play this copy end at the bridge, so the second deed wins and nobody has to go home.
const quest = payload.quests.find(({ id }) => id === 'open_the_kingsway');
quest.objectives = quest.objectives.filter(({ id }) => id !== 'bring_word_home');

export const file = '../apps/server/test/fixtures/toll-without-map.adventure.json';
export { document };
