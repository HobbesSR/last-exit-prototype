//! Static spider silk. A runner's centre samples the floor at intake. A strand
//! can be crossed between samples, so contact uses every solved substep.
use super::{Point, Tick, opening::Spot};
use crate::layout::Layout;
use crate::swept::cross;

#[derive(Clone, Copy, Debug, Layout, PartialEq)]
#[layout(check = SpiderWeb::refused)]
pub struct SpiderWeb {
    pub seam_a: Spot,
    pub seam_b: Spot,
    pub foot_a: Spot,
    pub foot_b: Spot,
    /// A single taut strand from foot B to this pin, outside the mesh.
    pub trip: Spot,
    pub speed: f64,
    pub crawl_ticks: Tick,
}

impl SpiderWeb {
    fn mesh(&self) -> [Point; 4] {
        [
            self.seam_a.point(),
            self.seam_b.point(),
            self.foot_b.point(),
            self.foot_a.point(),
        ]
    }

    fn refused(&self) -> Option<&'static str> {
        if self.speed <= 0.0 || self.speed > 1.0 || self.crawl_ticks == 0 {
            return Some("invalid spider web tuning");
        }
        let [a, b, c, d] = self.mesh();
        let turns = [
            cross(a, b, c),
            cross(b, c, d),
            cross(c, d, a),
            cross(d, a, b),
        ];
        if !(turns.iter().all(|&n| n > 0.0) || turns.iter().all(|&n| n < 0.0)) {
            return Some("spider web needs a convex mesh");
        }
        self.contains(self.trip.point())
            .then_some("trip pin inside the mesh")
    }

    pub(super) fn contains(&self, p: Point) -> bool {
        let [a, b, c, d] = self.mesh();
        let sides = [
            cross(a, b, p),
            cross(b, c, p),
            cross(c, d, p),
            cross(d, a, p),
        ];
        sides.iter().all(|&n| n >= 0.0) || sides.iter().all(|&n| n <= 0.0)
    }

    /// The outer edges count, including a run right through the fan.
    pub(super) fn touches(&self, from: Point, to: Point) -> bool {
        let [a, b, c, d] = self.mesh();
        self.contains(from)
            || (from != to
                && [(a, b), (b, c), (c, d), (d, a), (c, self.trip.point())]
                    .into_iter()
                    .any(|(u, v)| intersects(from, to, u, v)))
    }
}

fn intersects(a: Point, b: Point, c: Point, d: Point) -> bool {
    // Finite strands, including endpoint contacts and collinear overlaps.
    for axis in 0..2 {
        if a[axis].max(b[axis]) < c[axis].min(d[axis])
            || c[axis].max(d[axis]) < a[axis].min(b[axis])
        {
            return false;
        }
    }
    cross(a, b, c) * cross(a, b, d) <= 0.0 && cross(c, d, a) * cross(c, d, b) <= 0.0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fast_crossings_touches_and_near_misses() {
        let web = SpiderWeb {
            seam_a: Spot { x: 0., y: 0. },
            seam_b: Spot { x: 4., y: 0. },
            foot_a: Spot { x: -2., y: 8. },
            foot_b: Spot { x: 6., y: 8. },
            trip: Spot { x: 12., y: 8. },
            speed: 0.65,
            crawl_ticks: 10,
        };
        assert_eq!(web.refused(), None);
        assert!(web.touches([-2., 2.], [8., 2.]));
        assert!(web.touches([9., 7.], [9., 9.]));
        assert!(web.touches([10., 8.], [13., 8.]));
        assert!(web.contains([2., 8.]));
        assert!(!web.contains([9., 8.])); // The strand alerts but never slows.
        assert!(!web.touches([12.01, 7.], [12.01, 9.]));
        assert!(!web.touches([13., 8.], [15., 8.]));
        assert!(!web.touches([2., -1.], [2., -0.01]));
    }
}
