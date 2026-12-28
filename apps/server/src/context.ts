import type { TableQuestions } from './campaigns/questions';
import type { FastifyBaseLogger } from 'fastify';
import type { ActivityService } from './activities';
import type { AdventureChecks } from './adventure-checks';
import type { AdventureCatalog } from './adventures';
import type { Auth } from './auth';
import type { AwayService } from './away';
import type { BxapiClient } from './bxapi';
import type { CharacterStore } from './characters';
import type { BxapiJanitor } from './cleanup';
import type { Config } from './config';
import type { Database } from './db';
import type { FeedStore } from './feed';
import type { GameService } from './game/service';
import type { Hub } from './hub';
import type { PersonalAdventures } from './personal-adventures';
import type { Places } from './places';
import type { ReadyMadeParties } from './ready-made';
import type { RejoinService } from './rejoin';
import type { ReturnLinks } from './return-links';
import type { RulesCache } from './rules';
import type { SignIns } from './sign-ins';
import type { TableStore } from './tables';
import type { TableDefaultsStore, UserStore } from './users';
import type { RateLimiter } from './util';

/** The server's services, which every route module receives. */
export interface Context {
  config: Config;
  log: FastifyBaseLogger;
  db: Database;
  bxapi: BxapiClient;
  users: UserStore;
  /** The browsers where each user is signed in. */
  signIns: SignIns;
  /** The links that sign their maker in from another browser. */
  returnLinks: ReturnLinks;
  /** Each user's default settings for the tables they create. */
  tableDefaults: TableDefaultsStore;
  auth: Auth;
  tables: TableStore;
  characters: CharacterStore;
  feed: FeedStore;
  hub: Hub;
  /** Who is away from each game with no referee. */
  away: AwayService;
  /** What the people in each game with no referee are in the middle of. */
  activities: ActivityService;
  rules: RulesCache;
  /** The adventures that a table can play. */
  adventures: AdventureCatalog;
  /** The adventures that belong to a person, for games with no referee. */
  personalAdventures: PersonalAdventures;
  /** Whether each adventure can be played with no referee. */
  adventureChecks: AdventureChecks;
  /** The characters that the server makes for games with no referee. */
  readyMade: ReadyMadeParties;
  game: GameService;
  campaigns?: TableQuestions;
  rejoin: RejoinService;
  /** The places in games with no referee that moved to another profile. */
  places: Places;
  janitor: BxapiJanitor;
  limits: {
    /** New users, by address. */
    createUser: RateLimiter;
    /** Invite code attempts, by address. */
    join: RateLimiter;
    /** Wrong host keys, by address. */
    failedHostKey: RateLimiter;
    /** Feed posts and new annotations, by user. */
    userPosts: RateLimiter;
    /** Offers and withdrawals of a character during a game, by user. Each one writes a feed line. */
    rosterOffers: RateLimiter;
    /** Character checks and starting rolls, by user. Each one costs bxapi a character preview. */
    characterChecks: RateLimiter;
    /** New rejoin requests, by address. */
    rejoin: RateLimiter;
    /** Polls of a rejoin request's status, by address. */
    rejoinPolls: RateLimiter;
    /** Return links that don't work, by address, and sign-ins with a link, by user. */
    returnLinks: RateLimiter;
    /** Reads of the rules reference without a token, by address. */
    visitorReads: RateLimiter;
  };
  startedAt: number;
  /**
   * What the server last learned of bxapi and its rules engine from `/v1/meta`: whether it has read the versions
   * yet, the engine's version, bxapi's own version, whether either is older than `MIN_ENGINE_VERSION` or
   * `MIN_BXAPI_VERSION`, and the most members a party can have. `checkHealth` updates it.
   */
  engine: {
    checked: boolean;
    version: string | null;
    apiVersion: string | null;
    tooOld: boolean;
    maxPartySize: number | null;
  };
}
