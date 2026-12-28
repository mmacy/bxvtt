/**
 * Travel across the country: the direction of the next march, the six keys that choose it, and what the screen reads out
 * on the way.
 */
import { lazyPart } from '@/app';

export { DirectionKeys } from './DirectionKeys';
export { HexKeys } from './HexThings';
export { HexPlaceBar } from './HexBlock';
export { MarchLine } from './MarchLine';
export { TravelActions } from './TravelActions';
export { ChartDialog } from './ChartDialog';
export { WayAnnouncer } from './WayAnnouncer';

/** The map on the stage. It loads as a part of its own, for a game with a map. */
export const HexStagePart = lazyPart(() => import('./HexStage').then((module) => module.HexStage));
