import type { ZoneSize } from '../map/live.ts';
import type { ClientMessage, DevToolsPolicy, InputMessage, JoinMessage, ReplayMeta } from '../shared/protocol.ts';
import type { ProfileRow } from '../shared/profiler.ts';
import type { WireIdKey } from '../shared/simulation/wire-ids.ts';
import type { MatchContent, PlayerId, Role, Tick } from '../shared/types.ts';
import type { packMap, packRuntimeMap } from './map-pack.js';
import type { createRoom } from './room.js';

export type PackedMap = ReturnType<typeof packMap> | ReturnType<typeof packRuntimeMap>;
export type RoomInput = Omit<InputMessage, 'type'>;
export type BacklogEntry = [clientId: string, bytes: number];
export type PlainError = { message: string; stack?: string };
export type RoomMetrics = ReturnType<ReturnType<typeof createRoom>['metrics']>;
export type RoomProfile = { frames: number; series: ProfileRow[] };

export type RoomSummary = {
  id: string;
  name: string | null;
  kind: 'matchmade' | 'private';
  phase: 'lobby' | 'live';
  ready: boolean;
  size: string;
  createdAt: number;
  players: Record<Role, number>;
  open: Record<Role, number>;
};

export type JoinResult = { ok: false; reason: string } | {
  ok: true;
  clientId: string;
  playerId: PlayerId | null;
  owner: boolean;
  dev: boolean;
  devTools: boolean;
  replacedClientId: string | null;
};

export type JoinTransport = { datagrams?: boolean };
export type InvalidMessage = { type: unknown; reason: string; action: unknown; id: string | null };

export type RoomWorkerData = {
  room: {
    id: string;
    ownerKey: string;
    seed: number;
    matchmade: boolean;
    size: ZoneSize;
    name: string | null;
    content: MatchContent;
    createdAt: number;
    deferredMap: boolean;
  };
  devTools: DevToolsPolicy;
  replays: { directory: string };
  replayFinishTimeoutMs: number | undefined;
  profile: boolean;
  wireKey: WireIdKey | 'random' | null;
};

export type RoomCommand =
  | { op: 'map'; map: PackedMap }
  | { op: 'map-failed'; error: PlainError }
  | { op: 'join'; clientId: string; options: JoinMessage; transport: JoinTransport }
  | { op: 'leave'; clientId: string }
  | { op: 'message'; clientId: string; data: ClientMessage }
  | { op: 'input'; clientId: string; input: RoomInput }
  | { op: 'invalid'; clientId: string; info: InvalidMessage }
  | { op: 'lag'; clientId: string; rttMs: number }
  | { op: 'ack'; clientId: string; tick: Tick }
  | { op: 'backlog'; entries: BacklogEntry[] }
  | { op: 'profile'; enabled: boolean }
  | { op: 'profile-report'; requestId: number }
  | { op: 'close' };

export type RoomEvent =
  | ['deliver', clientId: string, payload: number, binary: boolean]
  | ['datagram', clientId: string, payload: number]
  | ['close', clientId: string, code: number, reason: string]
  | ['joined', clientId: string, result: JoinResult]
  | ['summary', summary: RoomSummary | null, metrics: RoomMetrics]
  | ['profile', requestId: number, profile: RoomProfile | null]
  | ['ready']
  | ['published', meta: ReplayMeta]
  | ['error', error: PlainError]
  | ['finalizing']
  | ['finalized']
  | ['disposed', clientIds: string[]]
  | ['retired']
  | ['closed'];

export type RoomEventBatch = { events: RoomEvent[]; payloads: Uint8Array<ArrayBuffer>[] };

export function asPlainError(error: unknown): PlainError {
  return error instanceof Error
    ? { message: error.message, ...(error.stack ? { stack: error.stack } : {}) }
    : { message: String(error) };
}

export function asError({ message, stack }: PlainError): Error {
  const error = new Error(message);
  if (stack) error.stack = stack;
  return error;
}

export function unexpectedRoomMessage(_message: never): never {
  throw new Error('Unexpected room worker message');
}
