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

/** The cover of a roof over `box`: revealed inside its group or at one of its openings, and fully faded then. */
export function roofCover(group, box, members, inside) {
  return { group, x: box.x + box.w / 2, y: box.y + box.h / 2, reach: Math.max(box.w, box.h) / 2, revealedAlpha: 0,
    reveals: frame => roofRevealed(inside(frame), openingDistance(frame.map, members, frame.eye, frame.openings)) };
}

/**
 * What the fog query asks of each roof over a point (`RoofReveal` in `shared/sight-core.ts`): the test its drawing
 * fades by, so what is under a roof shows exactly while the roof opens (15 "Covers"). `roofCovers` is `recordStatic`'s,
 * by roof or building id. `frameFor` gives the `coverFrame` for the roof the eye is under, kept until that roof
 * changes. It closes over the eye and the map, so make a new reveal for each frame.
 */
export function roofReveal(roofCovers, frameFor) {
  let frame, frameRoof;
  return (roof, eyeRoof) => {
    if (!frame || eyeRoof !== frameRoof) { frame = frameFor(eyeRoof); frameRoof = eyeRoof; }
    return !!roofCovers.get(roof.id)?.reveals(frame);
  };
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
 * `revealedAlpha` at the roof rate. The fade itself hides nothing:
 * `reveals` decides for a roof (`roofReveal`), and the core for a crown. Every cover
 * on the map steps, near the view or not, so this grows with map size. A cover is drawn while any of it may be
 * near the view: `reach` is how far it extends from its centre, which a roof wider than the screen needs.
 */
export function fadeCovers(covers, frame, fadeMs, view) {
  for (const cover of covers) {
    const revealed = !view.fogged || !!frame.eye && cover.reveals(frame);
    cover.group.alpha = stepCoverAlpha(cover.group.alpha, revealed, fadeMs, cover.revealedAlpha, cover.coveredAlpha);
    cover.group.visible = cover.group.alpha > 0 && view.nearView(cover.x, cover.y, 400 + (cover.reach ?? 0));
  }
}
