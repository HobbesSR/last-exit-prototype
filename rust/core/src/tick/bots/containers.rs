use super::*;
use crate::swept::segment_shape_distance;

#[derive(Default)]
pub(super) struct Approach {
    case: Option<(ContainerId, discovery::RememberedContainer)>,
    stand: Option<Point>,
    failed: Vec<Point>,
}

impl Approach {
    pub(super) fn select(
        &mut self,
        ctx: &Context<'_>,
        actor: ActorId,
        pos: Point,
        id: ContainerId,
        case: discovery::RememberedContainer,
    ) -> Option<Point> {
        if self.case != Some((id, case)) {
            *self = Self {
                case: Some((id, case)),
                ..Self::default()
            };
        }
        let shape = ctx.actor_bodies.container_shape(id, case.at, case.angle);
        if shape.is_none() && !matches!(case.kind, ContainerKind::Trunk { .. }) {
            return None;
        }
        let radius = clearance(actor);
        let can_stand = |point: Point| {
            if shape
                .as_ref()
                .is_some_and(|shape| segment_shape_distance(point, point, shape) < radius)
                || !case.kind.accessible(point)
            {
                return false;
            }
            let grid = ctx.grid();
            let memory = &ctx.memory[&actor];
            // Geometry is read only where the full standing disc and interaction ray are surveyed.
            let patch_known = [
                [
                    point[0].min(case.at[0]) - radius,
                    point[1].min(case.at[1]) - radius,
                ],
                [
                    point[0].max(case.at[0]) + radius,
                    point[1].max(case.at[1]) + radius,
                ],
            ];
            let [min, max] = patch_known.map(|at| grid.cell_at(at));
            let known = min.zip(max).is_some_and(|(min, max)| {
                (min / grid.cols..=max / grid.cols).all(|y| {
                    (min % grid.cols..=max % grid.cols)
                        .all(|x| memory.surveyed.contains(&((y * grid.cols + x) as u32)))
                })
            });
            if !known {
                return true;
            }
            ctx.swept_clear(Some(actor), point, point, radius)
                && line_clear_with_gates(
                    ctx.view.sight,
                    ctx.view.sight_gates,
                    (point[0], point[1]),
                    (case.at[0], case.at[1]),
                    |slot| {
                        memory
                            .gates
                            .get(&GateId(slot as u32))
                            .is_none_or(|gate| gate.open)
                    },
                )
                .0
                && ctx
                    .covers
                    .is_none_or(|covers| !covers.conceals(point, case.at))
        };
        if self.stand.is_some_and(can_stand) {
            return self.stand;
        }
        // Sample several rings so a short side, narrow approach or rotated case can be reached.
        self.stand = [0.9, 0.7, 0.5]
            .into_iter()
            .flat_map(|scale| {
                (0..16).map(move |step| {
                    let angle = f64::from(step) * (std::f64::consts::TAU / 16.0);
                    let range = interaction::CONTAINER_REACH * scale;
                    [
                        case.at[0] + range * cos(angle),
                        case.at[1] + range * sin(angle),
                    ]
                })
            })
            .filter(|point| !self.failed.contains(point) && can_stand(*point))
            .min_by(|&a, &b| distance(pos, a).total_cmp(&distance(pos, b)));
        self.stand
    }

    pub(super) fn retry(&mut self) {
        if let Some(stand) = self.stand.take() {
            self.failed.push(stand);
        }
    }
}

pub(super) fn can_open(ctx: &Context<'_>, pos: Point, id: ContainerId) -> bool {
    let Some(case) = ctx.view.state.containers.get(&id) else {
        return false;
    };
    if case.opened || !case.kind.accessible(pos) {
        return false;
    }
    let at = match case.kind {
        ContainerKind::Trunk { at, .. } => at,
        _ => {
            let Some((at, _)) = ctx.actor_bodies.container_pose(id) else {
                return false;
            };
            at
        }
    };
    distance(pos, at) < interaction::CONTAINER_REACH && ctx.visible_point(pos, at)
}
