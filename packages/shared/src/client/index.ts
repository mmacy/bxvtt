/**
 * A framework-agnostic client SDK for the bxvtt server: {@link BxvttClient} for the HTTP API and
 * {@link TableConnection} for the WebSocket. Both work in a browser and in Node 24.
 */
export { BxvttClient, BxvttProblemError, isProblem } from './http';
export type { BxvttClientOptions } from './http';
export { readPastedLink, returnLink } from './links';
export type { PastedLink } from './links';
export { newInput, newPageId, TableConnection } from './connection';
export type {
  CloseReason,
  ConnectionStatus,
  PageInput,
  TableConnectionOptions,
  WebSocketConstructor,
} from './connection';
