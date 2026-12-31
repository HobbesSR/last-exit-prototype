//! Short, sight-limited detours around spider silk.
use super::{Context, dynamic};
use crate::math::distance;
use crate::tick::{ActorId, ActorKind, Point};

pub(super) fn waypoint(ctx: &Context<'_>, id: ActorId, from: Point, goal: Point) -> Point {
    if id.kind != ActorKind::Contestant {
        return goal;
    }
    let mut visible: Vec<_> = ctx
        .view
        .hazard_map
        .webs
        .values()
        .filter(|web| {
            [web.seam_a, web.seam_b, web.foot_a, web.foot_b, web.trip]
                .into_iter()
                .all(|spot| ctx.visible_point(from, spot.point()))
        })
        .collect();
    visible.sort_by(|a, b| {
        distance(from, a.foot_b.point()).total_cmp(&distance(from, b.foot_b.point()))
    });
    visible.truncate(8);
    if visible.iter().any(|web| web.contains(from))
        || !visible.iter().any(|web| web.touches(from, goal))
    {
        return goal;
    }
    let radius = ctx.clearance(id);
    let direct = distance(from, goal);
    let mut best = direct * 1.8 + 80.0;
    let mut result = goal;
    for web in &visible {
        for spot in [web.seam_a, web.seam_b, web.foot_a, web.foot_b, web.trip] {
            let p = spot.point();
            for [x, y] in [
                [1.0, 0.0],
                [-1.0, 0.0],
                [0.0, 1.0],
                [0.0, -1.0],
                [0.707, 0.707],
                [0.707, -0.707],
                [-0.707, 0.707],
                [-0.707, -0.707],
            ] {
                let candidate = [p[0] + x * (radius + 8.0), p[1] + y * (radius + 8.0)];
                let cost = distance(from, candidate) + distance(candidate, goal);
                if cost >= best
                    || !ctx.visible_point(from, candidate)
                    || visible
                        .iter()
                        .any(|web| web.touches(from, candidate) || web.touches(candidate, goal))
                    || !dynamic::known_segment(ctx, id, from, candidate, radius)
                    || !dynamic::known_segment(ctx, id, candidate, goal, radius)
                    || !ctx.swept_clear(Some(id), from, candidate, radius)
                    || !ctx.swept_clear(Some(id), candidate, goal, radius)
                {
                    continue;
                }
                best = cost;
                result = candidate;
            }
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tick::bots::tests::standing_in;
    use crate::tick::{SpiderWeb, TrapId, opening::Spot};
    use std::collections::BTreeMap;

    fn spot(x: f64, y: f64) -> Spot {
        Spot { x, y }
    }

    #[test]
    fn visible_silk_detours_but_hidden_inside_and_hunter_cross() {
        standing_in(
            [1200.0, 1200.0],
            BTreeMap::new(),
            &[[100.0, 200.0]],
            vec![],
            0,
            |scenario| {
                scenario.webs.insert(
                    TrapId(0),
                    SpiderWeb {
                        seam_a: spot(190.0, 180.0),
                        seam_b: spot(210.0, 180.0),
                        foot_a: spot(190.0, 220.0),
                        foot_b: spot(210.0, 220.0),
                        trip: spot(230.0, 240.0),
                        speed: 0.5,
                        crawl_ticks: 10,
                    },
                );
            },
            |ctx, ids| {
                let from = [100.0, 200.0];
                let goal = [300.0, 200.0];
                let detour = waypoint(ctx, ids[0], from, goal);
                assert_ne!(detour, goal);
                let web = &ctx.view.hazard_map.webs[&TrapId(0)];
                assert!(!web.touches(from, detour) && !web.touches(detour, goal));
                assert_eq!(waypoint(ctx, ids[0], [200.0, 200.0], goal), goal);
                assert_eq!(waypoint(ctx, ids[0], [900.0, 200.0], goal), goal);
                let hunter = ActorId {
                    kind: ActorKind::Gladiator,
                    seat: 0,
                };
                assert_eq!(waypoint(ctx, hunter, from, goal), goal);
                assert_eq!(waypoint(ctx, ids[0], from, [150.0, 200.0]), [150.0, 200.0]);
            },
        );
    }

    #[test]
    fn silk_in_a_chokepoint_does_not_stop_the_bot() {
        standing_in(
            [400.0, 40.0],
            BTreeMap::new(),
            &[[100.0, 20.0]],
            vec![],
            0,
            |scenario| {
                scenario.webs.insert(
                    TrapId(0),
                    SpiderWeb {
                        seam_a: spot(190.0, 0.0),
                        seam_b: spot(210.0, 0.0),
                        foot_a: spot(190.0, 40.0),
                        foot_b: spot(210.0, 40.0),
                        trip: spot(230.0, 40.0),
                        speed: 0.5,
                        crawl_ticks: 10,
                    },
                );
            },
            |ctx, ids| {
                let goal = [300.0, 20.0];
                assert_eq!(waypoint(ctx, ids[0], [100.0, 20.0], goal), goal);
            },
        );
    }
}
