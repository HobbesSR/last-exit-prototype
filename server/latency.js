import * as profiler from '../shared/profiler.ts';
import { pingMessage } from './protocol.js';

// The server times the current ping token on its own clock. Delaying an echo can inflate
// a sample, so rewind uses the minimum of a bounded window and caps compensation (24.7).

const PING_INTERVAL_MS = 1000;
/** Samples kept per session. The minimum is taken across these, so this is the window a stall must cover. */
const SAMPLES = 5;
/** Beyond this a connection is too slow to compensate for, and pretending otherwise only helps a cheat. */
export const MAX_RTT_MS = 400;

/** Per-session latency state. Sessions are plain objects, so this initialises in place. */
export function trackLatency(session) {
  session.rttSamples = [];
  session.pingToken = null;
  session.pingSentAt = 0;
  session.lastPingAt = 0;
  return session;
}

/**
 * Stamp and send a token if this session is due one: a ping interval has passed and the last token has come back.
 * Pings go on a reliable stream, so an unanswered one is behind a backlog, not lost. Sending more would queue one a
 * second behind it, and the client echoes them all on arrival: after a join that took a minute on a slow path, a
 * burst of pongs that tripped the message-rate limit and closed the session (#1095).
 */
export function pingSession(session, now, deliver) {
  if (session.pingToken) return false;
  if (session.lastPingAt && now - session.lastPingAt < PING_INTERVAL_MS) return false;
  session.lastPingAt = now;
  // One outstanding token at a time: a reply carrying anything else is stale or invented.
  session.pingToken = `${session.connectionId}:${now}`;
  session.pingSentAt = now;
  deliver(session, pingMessage(session.pingToken, roundTripMs(session)));
  return true;
}

/** Time an echoed token. Anything that is not the outstanding token is ignored rather than trusted. */
export function acceptPong(session, data, now) {
  if (!session.pingToken || data?.token !== session.pingToken) return false;
  const sample = Math.max(0, Math.min(MAX_RTT_MS, now - session.pingSentAt));
  session.pingToken = null;
  session.rttSamples.push(sample);
  while (session.rttSamples.length > SAMPLES) session.rttSamples.shift();
  profiler.observe('net.rttMs', sample);
  return true;
}

/**
 * The session's round trip in milliseconds, or null before the first echo returns.
 *
 * A busy tab or scheduler delay can inflate an individual sample. Use the smallest recent one.
 */
export function roundTripMs(session) {
  return session.rttSamples?.length ? Math.min(...session.rttSamples) : null;
}
