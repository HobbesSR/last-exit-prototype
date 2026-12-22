import { FAST_HISTORY_TICKS } from '../../shared/fast-state.ts';
import { FAST_QUANTA, SLOW_FIELDS } from '../../shared/wire-schema.generated.ts';

// What the room crate sends of a view on datagrams (24.2, 24.5.1; rust/room/src/delivery.rs), worked out from the whole view:
// the reference the delivery tests hold a session's frames to.

const quantize = (value, quantum) => Math.round(value / quantum) * quantum + 0;

/** A view's fast part as it is sent: without its slow layers, and with `FAST_QUANTA`'s fields rounded. */
export function fastFrame(view) {
  const fast = Object.fromEntries(Object.entries(view).filter(([field]) => !SLOW_FIELDS.includes(field)));
  if (fast.self) { fast.self = { ...fast.self }; delete fast.self.discovered; }
  for (const [list, quanta] of Object.entries(FAST_QUANTA)) {
    if (fast[list]) fast[list] = fast[list].map(record => Object.fromEntries(Object.entries(record)
      .map(([field, value]) => [field, field in quanta && typeof value === 'number' ? quantize(value, quanta[field]) : value])));
  }
  return fast;
}

/** Returns a function from each fast frame to the frame sent: its events after any older ones of the last `ticks` ticks (24.5.1 "Events"). */
export function createEventWindow(ticks = FAST_HISTORY_TICKS) {
  let kept = [];
  return frame => {
    const current = new Set(frame.events.map(event => event.id));
    kept = [...kept.filter(event => !current.has(event.id) && event.tick > frame.tick - ticks), ...frame.events];
    return { ...frame, events: kept };
  };
}
