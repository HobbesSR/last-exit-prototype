import { botCommandDigest } from './bot-recording.js';
import { HZ } from '../shared/simulation/rules.ts';
import { minimumReaderForMatch } from '../shared/recording.ts';
import { replayStatusMessage, savedMessage } from './protocol.js';

// Bound the time a stalled recording header can delay match adoption.
const RECORDING_OPEN_TIMEOUT_MS = 5000;

/** One recording per room. The room drains commands and routes notifications to its current clients. */
export function createRoomRecording({
  id, presentation, createdAt, replays, reportError, notify, setTimer, clearTimer, replayFinishTimeoutMs,
}) {
  let writer, recordingError, recordingStatus, finalization;

  // The recording's header, before any frame. A writer that has been discarded reports nothing.
  function open(match) {
    if (writer || recordingError) return;
    try {
      const map = match.payloadMap('recording');
      let openedWriter;
      openedWriter = writer = replays.start({
        version: match.version, schema: match.recordingSchema, minSchema: minimumReaderForMatch(),
        contentId: match.contentId, presentation, id,
        seed: match.seed, hz: HZ, createdAt, map,
        ...(match.botPlannerVersion === undefined ? {} : { botPlannerVersion: match.botPlannerVersion }),
        ...(match.recordingSetup ? { setup: match.recordingSetup() } : {}),
      }, { onError: error => { if (!openedWriter || writer === openedWriter) failRecording(error); } });
      if (recordingError) writer?.abort?.(recordingError);
    } catch (error) { failRecording(error); }
  }

  // A room that ends before its start gives up the recording it opened: no frame, no file, no error.
  function discard(started) {
    const discarded = writer;
    if (!discarded || started) return;
    writer = undefined;
    try { discarded.discard ? discarded.discard() : discarded.abort?.(new Error('Replay recording was discarded')); }
    catch { /* Recording cleanup cannot stop the room. */ }
  }

  /**
   * Give the writer time to compress the map header before live frames compete for queue space (26).
   * Nothing is recorded before the start.
   */
  async function openAndWait(match) {
    open(match);
    const opened = writer?.opened;
    if (!opened) return match;
    let timer;
    try {
      await Promise.race([opened, new Promise(resolve => { timer = setTimer(resolve, RECORDING_OPEN_TIMEOUT_MS); })]);
    } finally {
      if (timer !== undefined) clearTimer(timer);
    }
    return match;
  }

  function replayStatus(status) {
    if (recordingStatus?.status === status || recordingStatus?.status === 'failed') return;
    recordingStatus = replayStatusMessage(status, status === 'failed'
      ? 'Replay recording is unavailable. Gameplay continues.'
      : 'Replay recording has missing frames. Gameplay continues.');
    notify(recordingStatus);
  }

  function failRecording(error) {
    if (recordingError) return;
    recordingError = error instanceof Error ? error : new Error(String(error));
    try { writer?.abort?.(recordingError); } catch { /* Recording cleanup cannot stop the match. */ }
    replayStatus('failed');
    reportError(recordingError);
  }

  function append(frame, commands, spent, botWords) {
    if (recordingError) return;
    try {
      if (writer.failed) return failRecording(writer.failed);
      const digest = botWords === undefined ? undefined : botCommandDigest(botWords);
      const accepted = writer.append(frame, spent?.length ? commands.concat(spent) : commands, digest);
      if (writer.failed) failRecording(writer.failed);
      else if (accepted === false || writer.droppedFrames > 0) replayStatus('partial');
    } catch (error) { failRecording(error); }
  }

  // Diagnostics are metadata beside the recording, never a command, and never able to fail it.
  function markDiagnostic(marker) {
    try { if (!recordingError) writer?.mark?.(marker); } catch { /* Markers cannot stop the match. */ }
  }

  async function finalize(match) {
    let deadline;
    try {
      if (!writer) return;
      const meta = await Promise.race([
        Promise.resolve().then(() => writer.finish(match.result())),
        new Promise((_resolve, reject) => { deadline = setTimer(() => reject(new Error('Replay finalization timed out')), replayFinishTimeoutMs); }),
      ]);
      if (recordingError) return;
      notify(savedMessage(meta));
    } catch (error) {
      failRecording(error);
    } finally { if (deadline !== undefined) clearTimer(deadline); }
  }

  return {
    open, openAndWait, append, markDiagnostic, discard,
    get status() { return recordingStatus; },
    get finalization() { return finalization; },
    finish(match) {
      return finalization ??= finalize(match);
    },
  };
}
