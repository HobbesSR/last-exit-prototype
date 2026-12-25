import { clusterMarks, createReplayTimeline, markLabel, markSeekTick } from '/replay-timeline.js';
import { readRecordingStream } from '/shared/recording-format.ts';
import { recordingFit } from '/shared/recording.ts';
import { resolveRecordingPresentation } from '/shared/presentation.ts';
import { $, fillFollowOptions, time, tickRate } from '/ui.js';

// Recorded-match playback: timeline, wall-clock-anchored playhead and the replay-* DOM. The camera
// director owns who is followed. The application supplies the shared arena/state/scene it must read
// or restore and never has this module send a command or touch the socket.
// A recording read as it arrives, line by line, so its size is not bounded by the longest string the
// browser can hold (#901). The recording states what it is; `shared/recording.ts` decides, through the
// reader, whether this build can read it, so the writer and the reader cannot disagree about it.
const UNREADABLE = {
  'too-new': 'This broadcast was recorded by a newer build of the arena.',
  'too-old': 'This broadcast uses a recording format this build no longer reads.',
};
async function fetchRecording(url) {
  const response = await fetch(url);
  if (!response.ok) {
    let message = 'Request failed';
    try { message = (await response.json()).error || message; } catch { /* not a JSON error body */ }
    throw new Error(message);
  }
  // Refused on the header, before any frame is read.
  const onHeader = header => { const fit = recordingFit(header); if (fit !== 'ok') throw Object.assign(new Error(), { fit }); };
  try { return await readRecordingStream(response.body.pipeThrough(new TextDecoderStream()), { onHeader }); }
  catch (error) { throw error.fit ? new Error(`${UNREADABLE[error.fit]} It can still be downloaded.`) : error; }
}

export function createReplayController({
  changeMap, acceptState, updateHUD, clearInput, toast, connection,
  getMap, getState, setState, getScene, getLiveMap, getLiveState, liveConnectionLabel,
  downloadReplay, icon, icons, director,
}) {
  let replay = null, replayTimeline = null, playback = 0, playing = true;
  // The frame the scene draws at the playhead, kept so a paused replay draws one unchanging frame.
  let drawn = null;
  // The open recording's display metadata (22.7): embedded, retained or unknown (null).
  let described = null;
  // Where playback was when the clock was last anchored, and when that was. Every jump re-anchors.
  let playbackFrom = 0, playbackAt = 0;
  // Which archive load may still install. A newer watch, a close, a reset or the application leaving
  // the view behind advances it, so a response that settles afterwards, in any order, changes nothing
  // -- not the map, the state, the controls, nor the toast a failure would raise.
  let generation = 0;
  const cancel = () => { generation++; };
  const setFollow = id => director.setFollow(id);
  // Pips sit over the scrubber, positioned within the range thumb's travel. Shape differs by kind as
  // well as colour, and the tooltip names the mark. Marks too close to draw apart share one pip
  // showing their count; activating it opens a list so each stays individually selectable.
  // Choosing a mark seeks to just before it and follows the reporting player, when the roster has them.
  function chooseMark(mark) {
    closeMarkMenu();
    seek(markSeekTick(mark, replay.hz, replayTimeline.firstTick ?? 0));
    if (mark.playerId !== undefined && replayTimeline.roster.some(p => p.id === mark.playerId)) setFollow(mark.playerId);
  }
  function closeMarkMenu() { $('replay-mark-menu').hidden = true; $('replay-mark-menu').replaceChildren(); }
  function openMarkMenu(cluster, left) {
    const menu = $('replay-mark-menu');
    menu.replaceChildren(...cluster.marks.map(mark => {
      const item = document.createElement('button'), who = replayTimeline.roster.find(p => p.id === mark.playerId);
      item.className = `mark-${mark.kind}`; item.textContent = who ? `${markLabel(mark)} \u00b7 ${who.name}` : markLabel(mark);
      item.onclick = () => chooseMark(mark);
      return item;
    }));
    menu.style.left = left; menu.hidden = false; menu.firstChild?.focus();
  }
  function renderMarks() {
    const layer = $('replay-marks'), end = replayTimeline?.endTick;
    layer.replaceChildren(); closeMarkMenu();
    if (!replayTimeline || !end) return;
    const travel = $('replay-track').clientWidth - 16;
    for (const cluster of clusterMarks(replayTimeline.marks.filter(mark => mark.tick <= end), end, travel)) {
      const pip = document.createElement('button'), left = `calc(8px + (100% - 16px) * ${cluster.tick / end})`;
      pip.style.left = left;
      if (cluster.marks.length === 1) {
        const [mark] = cluster.marks;
        pip.className = `mark-${mark.kind}`; pip.dataset.tip = pip.ariaLabel = markLabel(mark);
        pip.onclick = () => chooseMark(mark);
      } else {
        pip.className = 'mark-cluster'; pip.textContent = String(cluster.marks.length);
        pip.dataset.tip = pip.ariaLabel = `${cluster.marks.length} marks near tick ${cluster.tick}`;
        pip.onclick = () => openMarkMenu(cluster, left);
      }
      layer.append(pip);
    }
  }
  function applyTick(tick) {
    const sample = replayTimeline?.at(tick);
    if (!sample) return;
    playback = sample.tick; drawn = replayTimeline.drawn(sample);
    if (getState() !== sample.state) { setState(sample.state); getMap().gates = sample.state.gates; updateHUD(); }
    $('replay-seek').value = String(Math.floor(playback)); $('replay-time').textContent = time(playback, replay.hz);
    const status = $('replay-status'); status.hidden = !sample.missing && replayTimeline.complete;
    if (!status.hidden) status.textContent = sample.missing
      ? `MISSING DATA · showing tick ${sample.frameTick}`
      : `PARTIAL RECORDING · ${replayTimeline.droppedFrames} frame${replayTimeline.droppedFrames === 1 ? '' : 's'} omitted`;
  }
  function seek(tick) { applyTick(tick); getScene()?.cutTo(); updateHUD(); anchorPlayback(); }
  function anchorPlayback() { playbackFrom = playback; playbackAt = performance.now(); }
  function setPlaying(value) {
    playing = value; if (value) anchorPlayback();
    $('replay-play').innerHTML = icon(value ? 'pause' : 'play');
    $('replay-play').ariaLabel = value ? 'Pause replay' : 'Play replay'; icons();
  }
  async function watch(id) {
    const load = ++generation;
    try {
      const data = await fetchRecording(`/api/replays/${id}`);
      if (load !== generation) return;
      const timeline = createReplayTimeline(data);
      if (!timeline.frames.length) throw new Error('Replay contains no playable frames.');
      // Installed with the recording, after its load is known to be current, before anything is drawn.
      clearInput(); replay = data; replayTimeline = timeline; drawn = null; playback = 0; playing = true;
      described = resolveRecordingPresentation(data).presentation;
      changeMap(data.map);
      $('outcome').hidden = true; $('archive-dialog').close(); $('live-hud').hidden = true;
      $('replay-controls').hidden = false; $('replay-seek').min = 0; $('replay-seek').max = timeline.endTick; $('replay-seek').value = 0;
      // The roster comes from the recording rather than the displayed frame, so a subject can be
      // chosen before they appear and stays selectable after they are eliminated.
      fillFollowOptions($('replay-focus'), timeline.roster, described); director.reset(); setFollow(null); renderMarks();
      document.body.classList.add('replaying'); connection('REPLAY'); setPlaying(true); seek(0); getScene()?.updateCamera();
    } catch (error) { if (load === generation) toast(error.message); }
  }
  function renderFrame() {
    if (!replay || !playing) return;
    // Playback follows the wall clock rather than accumulating the render delta. Phaser smooths and
    // clamps the delta it reports, so accumulating it runs a replay slow on any client whose frames
    // are long -- the speed control then selects a rate the viewer never actually gets. Anchoring
    // also stops rounding drift accumulating over the thousands of frames a match lasts.
    applyTick(playbackFrom + (performance.now() - playbackAt) / 1000 * replay.hz * Number($('replay-speed').value));
    if (playback >= replayTimeline.endTick) setPlaying(false);
  }
  function close() {
    cancel(); replay = null; replayTimeline = null; drawn = null; described = null; director.reset(); $('replay-marks').replaceChildren();
    $('replay-controls').hidden = true; document.body.classList.remove('replaying');
    const liveMap = getLiveMap(), liveState = getLiveState();
    if (liveMap && liveState) { changeMap(liveMap); acceptState(liveState); }
    else { updateHUD(); }
    connection(liveConnectionLabel()); getScene()?.updateCamera();
  }
  function reset() {
    cancel(); replay = null; replayTimeline = null; drawn = null; described = null; $('replay-marks').replaceChildren();
    document.body.classList.remove('replaying'); $('replay-controls').hidden = true;
  }
  // The track narrows with the viewport and when the status label appears, which changes which pips collide.
  new ResizeObserver(() => { if (replayTimeline) renderMarks(); }).observe($('replay-track'));
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && !$('replay-mark-menu').hidden) { closeMarkMenu(); event.stopPropagation(); } }, true);
  $('replay-play').onclick = () => { if (replay && playback >= replayTimeline.endTick) seek(0); setPlaying(!playing); };
  $('replay-seek').oninput = () => { if (replay) seek(Number($('replay-seek').value)); };
  // Without re-anchoring, the time already elapsed would be re-scaled by the new rate and jump.
  $('replay-speed').onchange = () => { if (replay) anchorPlayback(); };
  $('replay-focus').onchange = () => { if (replay) setFollow($('replay-focus').value); };
  $('replay-download').onclick = () => { if (replay) void downloadReplay(replay.id); };
  $('replay-close').onclick = close;
  return {
    active: () => !!replay,
    /** The open recording's descriptor (null when its content is unknown) and its recorded tick rate. */
    presentation: () => described, hz: () => tickRate(replay?.hz),
    /** What the scene draws, moving between recorded ticks; the shown state stays the recorded one. */
    frame: () => drawn,
    frameAlpha: () => replayTimeline?.at(playback)?.alpha ?? 0,
    positionAt: id => replayTimeline?.positionAt(id, playback) ?? null,
    watch, renderFrame, togglePlay: () => setPlaying(!playing), reset, cancel,
  };
}
