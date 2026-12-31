/**
 * The app layer: identity, API access, the table store and its hooks, commands, text, rules catalogs, the map
 * interaction bus, preferences, shell overlays, and keyboard shortcuts. Features import everything from `@/app`.
 * `apps/web/src/features/README.md` documents each export with an example.
 */
export {
  describeProblem,
  hasOwnScreen,
  displayStringIssue,
  displayStringProblem,
  getApi,
  isNetworkError,
  reportError,
  SIGNED_OUT,
  setApi,
  underTitle,
} from './api';
export type { DescribeOptions, DisplayStringIssue, ProblemMessage } from './api';
export { isRetiredToken, isSignedOut, useCurrentUser, useIdentity } from './identity';
export type { IdentityState, IdentityStatus } from './identity';
export { holdPageOpen, setPageCollapsed, usePageCollapsed } from './pageFold';
export { DEFAULT_PREFERENCES, PLAYBACK_SPEEDS, usePreferences, useReduceMotion } from './preferences';
export { AppKitProvider } from './AppKitProvider';
export { DOCS_URL, LICENSE_PATH, LicenseLink, SiteInfo } from './SiteInfo';
export type { LicenseLinkProps, SiteInfoProps } from './SiteInfo';
export { YoursBadge } from './YoursBadge';
export type { DockTabId, MapThemeName, MotionPreference, PlaybackSpeed, Preferences } from './preferences';
export {
  addMemberUnavailable,
  canActForParty,
  canControlMember,
  canDeclare,
  canResolveRound,
  canSendCommand,
  canStandIn,
  friendToAsk,
  hasSteppedAway,
  isReferee,
  mayDecideFor,
  noCharacterReason,
  orderableMemberIds,
  orderedMemberIds,
  mayBringBack,
  partyFullReason,
  seatedMemberIds,
} from './permissions';
export type { Permission, PermissionContext } from './permissions';
export { TableProvider, useTableStore, useTableStoreApi } from './table/context';
export { NoTableProvider } from './table/NoTableProvider';
export * from './table/hooks';
export { useAdventureDocument } from './table/referee';
export { useGameStocking } from './stocking';
export type { GameStocking } from './stocking';
export {
  GAME_CHANGED,
  PING_LIFETIME_MS,
  RESYNC_INTERVAL_MS,
  announceNotice,
  useTableSession,
} from './table/session';
export { gameCantLoad, personAt } from './table/restoring';
export { createTableStore, dataFromSnapshot, levelKey, newerGame, reduceServerMessage } from './table/store';
export type {
  RemovedReason,
  TableConnectionStatus,
  TableData,
  TableNotice,
  TablePing,
  TableState,
  TableStore,
} from './table/store';
export {
  COMMANDS_PER_SECOND,
  MAX_QUEUED_COMMANDS,
  QUEUED_COMMAND_MAX_WAIT_MS,
  recruitKey,
  useApiAction,
  useSendCommand,
  useSendDeclaration,
  useSendRefereeCommand,
} from './commands';
export type {
  DeclarationResult,
  ErrorResult,
  GameCommand,
  RefusalDisplay,
  ResolveResult,
  SendOptions,
  SendResult,
  SkipReason,
} from './commands';
export { usePlayerTextContext, useTextContext } from './text';
export {
  TOWN_PLACE,
  cachesNotEmptied,
  cachesToTake,
  calmGroups,
  featuresToUse,
  partyHere,
  pileHere,
  rolledTreasureNumbers,
  treasureRowText,
  placeNews,
  placeText,
} from './here';
export type { Cell, Here, HereFeature, PlaceNews, PlaceText } from './here';
export {
  chosenUsage,
  memberMissileCount,
  needsTarget,
  scrollMissileCount,
  spellUsages,
  targetPlan,
  usageOptions,
} from './spellUsages';
export type { TargetPlan } from './spellUsages';
export { itemStackPhrase, itemStackPhrases, pileContents, pileContentsLine } from './items';
export type { ItemStack } from './items';
export * from './rules';
export { checksOff, levelLabelOf, ownTableLabel } from './wandering';
export type { WanderingSettings } from './wandering';
export { resetMyCharacters, useMyCharacters, useStoredCharacter } from './characters';
export { resetTableDefaults, useTableDefaults } from './tableDefaults';
export type { TableDefaultsState } from './tableDefaults';
export { useMapBus } from './mapBus';
export { useForgetWithGame, useGiveOrder, useUpdateTable } from './orders';
export type {
  CellPick,
  EdgePick,
  FocusRequest,
  FocusTarget,
  MapBusState,
  MapDirection,
  MapToolId,
  PickOptions,
  PickRequest,
  PickTarget,
} from './mapBus';
export { useTableUi } from './ui';
export {
  adventureBookEntry,
  adventureBookPage,
  holdAdventureBook,
  useAdventureBook,
  useAdventureKeyRequest,
} from './adventureBook';
export type {
  AdventureBookFocus,
  AdventureBookPlace,
  AdventureBookState,
  AdventureKeyRequestState,
  AdventureKeyTarget,
} from './adventureBook';
export type { CompendiumEntry, SettingsTab, SheetTab, TableUiState } from './ui';
export {
  QUESTION_KEY,
  ShortcutLayer,
  formatShortcut,
  matchesShortcut,
  somethingInFront,
  useAction,
  useRegisteredShortcuts,
  useShortcut,
} from './shortcuts';
export type { ActionDefinition, ShortcutDefinition } from './shortcuts';
export { useFocusAfterAnswer, useFocusRescue } from './focusRescue';
export { useAskFriend, useOrderQuestions } from './orderQuestions';
export { paymentText } from './payment';
export { levelClassLine, memberClassName, shortClassLine, tokenClass } from './display';
export type { ClassedPerson } from './display';
export {
  OrdersMark,
  PersonToken,
  REFEREE_RING,
  RevealClassDialog,
  companyOf,
  kindPhrase,
  revealSentence,
  ringColor,
  rowDescription,
  useCompany,
  useDisguise,
  useIsDisguised,
  usePerson,
  useRefereePerson,
} from './company';
export { isDeserting } from './deserters';
export type {
  CompanyEntry,
  CompanyGame,
  CompanyMember,
  Disguise,
  ObservedCompanion,
  OrdersMarkProps,
  PersonTokenProps,
  RefereePersonState,
  RevealClassDialogProps,
} from './company';
export { STORAGE_KEYS, readStored, scopedStorage, writeStored } from './storage';
export type { ScopedStorage, StorageArea } from './storage';
export { toParamMap } from './params';
export { useCombatStage } from './combatStage';
export { markOpeningPlayed, playedOpening } from './battleOpening';
export { ShownGameProvider, useBoardBehind, useShownGame } from './shownGame';
export { playedFeed } from './playedFeed';
export { storyFeed, useHoldStory, useStoryFeed, useStoryHold, wholeEntry } from './storyHold';
export type { StoryFeed, StoryHold } from './storyHold';
export { battleRound, useBattleRound } from './battle';
export {
  cancelRejoin,
  cancelRejoinOnLeave,
  isTransientFailure,
  useCameBack,
  useDecideRejoin,
  useRejoinRequests,
} from './rejoin';
export {
  DARKNESS_TEXT,
  NO_LIGHT_TEXT,
  isDaylit,
  isUnlit,
  levelLight,
  lightLine,
  lightTimeLeft,
  partyLevelDaylit,
  effectsOnLiving,
  partyLightFrom,
  usePartyDaylit,
  usePartyLight,
  viewLevelLight,
} from './light';
export type { LevelLight, MemberLight, PartyLight } from './light';
export {
  END_GRACE_MS,
  END_STALL_MS,
  ShownModeProvider,
  isEndedMode,
  useEncounterHeld,
  useHeldMode,
  useShownMode,
} from './shownMode';
export type { CombatStageState, PlaybackMemberState, PlaybackMoment } from './combatStage';
export { lazyPart, type LazyPart } from './lazyPart';
export { placeKey } from './places';
export { useReaderInput } from './readerInput';
export { isChaseEntry, isRunningOn } from './chase';
export { moveToGrid } from './fightMove';
export { usePlaceNews, useWatchPlace } from './placeNews';
export { useActionLine } from './actionLine';
export { actedFirstText, friendActText } from './friendActs';
export { newWalkId, walkStoppedText } from './walk';
export type { OwnWalk } from './walk';
export { arrivalPlaces, useArrival, useGameEntryAt } from './arrival';
export type { ArrivalSheetPlace } from './arrival';
