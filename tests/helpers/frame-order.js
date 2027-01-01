/**
 * `value` with the fields it shares with `model` first, in the model's order: records in a list are paired by their `id`,
 * `playerIdx` or `gateIdx`. The frozen physics trace hashes each view's JSON (31.3), and the projection it was taken with
 * copied a frame's records in the frame's own key order, where the wire schema now orders a view's fields.
 */
export function inOrderOf(value, model) {
  if (!value || !model || typeof value !== 'object' || typeof model !== 'object') return value;
  if (Array.isArray(value)) {
    if (!Array.isArray(model)) return value;
    const keyOf = entry => entry?.id ?? entry?.playerIdx ?? entry?.gateIdx, byKey = new Map(model.map(entry => [keyOf(entry), entry]));
    return value.map((entry, i) => inOrderOf(entry, keyOf(entry) === undefined ? model[i] : byKey.get(keyOf(entry))));
  }
  const keys = Object.keys(model).filter(key => key in value);
  return Object.fromEntries([...keys, ...Object.keys(value).filter(key => !(key in model))].map(key => [key, inOrderOf(value[key], model[key])]));
}

/** The pinned trace stored the inactive stance before lastSeq. Retire this conversion at the #2247 cut. */
export function tracedFrame(frame) {
  const players = frame.players.map(player => {
    const record = {};
    for (const [key, value] of Object.entries(player)) {
      if (key === 'lastSeq') record.input = { sneak: false };
      record[key] = value;
    }
    return record;
  });
  return { ...frame, players };
}

const OWN_LAST = ['playerIdx', 'discovered', 'heard'];
const last = (record, fields) => Object.fromEntries([...Object.entries(record).filter(([key]) => !fields.includes(key)),
  ...fields.filter(field => field in record).map(field => [field, record[field]])]);

/** A room's view as the frozen trace's projection wrote it, given the frame it is of. */
export function tracedView(view, frame) {
  const { tick, phase, hazardX, slots, exitSlots, contestantsActive, bodies, tethers, hookFlights, predictionTethered, hookActive, self,
    players, items, gates, traps, projectiles, openedTrunks, litStations, effects, blood, events } = inOrderOf({ ...view, players: undefined, self: undefined }, frame);
  const fields = { tick, phase, hazardX, slots, exitSlots, contestantsActive, bodies, tethers, hookFlights, predictionTethered, hookActive,
    self: view.self && last(inOrderOf(view.self, frame.players[view.self.playerIdx]), OWN_LAST),
    players: view.players, items, gates, traps, projectiles, openedTrunks, litStations, effects, blood, events };
  for (const key of Object.keys(view)) if (!(key in fields)) throw new Error(`the trace has no place for a view's ${key}`);
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
}
