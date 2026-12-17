// Covers on the client (15 "Covers", 29.4): roofs and tree crowns fade the same way. The static drawing
// records one cover per roof group and per crown; the frame steps them all with `fadeCovers`.
import { roofRevealed, canopyRevealed, stepCoverAlpha, openingDistance, CANOPY_REVEALED_ALPHA } from '/shared/view.ts';

/**
 * A frame's view of the covers: the eye, the roof group it stands in and the buildings' openings,
 * worked out once for every cover's `reveals`.
 */
export function coverFrame(map, eye, inside, openings, roofMembers) {
  const insideMembers = inside ? (roofMembers.get(inside.id) || [inside]) : [];
  return {
    map, eye, openings,
    insideGroupIds: new Set(insideMembers.map(m => 'groupId' in m ? m.groupId : m.id)),
    insideIds: new Set(insideMembers.map(m => m.id)),
  };
}

/** A roof's cover: revealed inside its group or at one of its openings, and fully faded then. */
export function roofCover(group, centre, members, inside) {
  return { group, ...centre, revealedAlpha: 0,
    reveals: frame => roofRevealed(inside(frame), openingDistance(frame.map, members, frame.eye, frame.openings)) };
}

/** A tree crown's cover: revealed with the eye under or near it, and thinned to `CANOPY_REVEALED_ALPHA`. */
export function crownCover(group, tree) {
  return { group, x: tree.x, y: tree.y, revealedAlpha: CANOPY_REVEALED_ALPHA, reveals: frame => canopyRevealed(tree, frame.eye) };
}

/** Visual fade only. The open truss remains translucent even on the first frame. */
export function boomCover(group, box) {
  const x = box.x + box.w / 2, y = box.y + box.h / 2;
  const coveredAlpha = .8, revealedAlpha = .4;
  group.alpha = Math.max(revealedAlpha, Math.min(coveredAlpha, group.alpha));
  return { group, x, y, coveredAlpha, revealedAlpha,
    reveals: ({ eye }) => Math.abs(eye.x - x) <= box.w / 2 && Math.abs(eye.y - y) <= box.h / 2 };
}

/**
 * Step every cover's fade (15 "Covers"): roofs and tree crowns alike. A cover is revealed when the view
 * is unfogged or its `reveals` holds for the frame, and fades between its covered opacity and its
 * `revealedAlpha` at the roof rate. This is cosmetic: concealment is decided by the core. Every cover
 * on the map steps, near the view or not, so this grows with map size.
 */
export function fadeCovers(covers, frame, fadeMs, view) {
  for (const cover of covers) {
    const revealed = !view.fogged || !!frame.eye && cover.reveals(frame);
    cover.group.alpha = stepCoverAlpha(cover.group.alpha, revealed, fadeMs, cover.revealedAlpha, cover.coveredAlpha);
    cover.group.visible = cover.group.alpha > 0 && view.nearView(cover.x, cover.y);
  }
}
