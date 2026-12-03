//! Floor drag, phase 4's rule before the solve (docs/27 "The state flip", step 5, #1226): a loose
//! prop's or loot's damping is its own authored damping, scaled by the drag of the floor it stands on.
//!
//! Surfaces arrive in motor order (descending priority, then ID). The first containing surface
//! decides, including a surface with no drag of its own, which scales by 1. Containment is
//! half-open on each axis, `x <= p < x + w`.

use crate::grid::Grid;

/// Values per surface row: `x, y, w, h, drag` (drag 1 when the surface sets none).
pub const SURFACE_STRIDE: usize = 5;

/// One world's floors.
pub struct Floor {
    surfaces: Vec<[f64; SURFACE_STRIDE]>,
    index: Option<Grid>,
}

impl Floor {
    /// From the surface rows, in the motor's order.
    pub fn from_input(rows: &[f64]) -> Self {
        Self {
            surfaces: rows.as_chunks::<SURFACE_STRIDE>().0.to_vec(),
            index: None,
        }
    }

    pub(crate) fn indexed(mut self) -> Self {
        self.index = Some(Grid::for_bounds(
            self.surfaces.iter().map(|&[x, y, w, h, _]| [x, y, w, h]),
        ));
        self
    }

    fn drag_at(&self, x: f64, y: f64) -> f64 {
        let contains = |f: &&[f64; SURFACE_STRIDE]| {
            x >= f[0] && x < f[0] + f[2] && y >= f[1] && y < f[1] + f[3]
        };
        let surface = if let Some(index) = &self.index {
            index
                .at(x, y)
                .into_iter()
                .map(|i| &self.surfaces[i as usize])
                .find(contains)
        } else {
            self.surfaces.iter().find(contains)
        };
        surface.map_or(1.0, |f| f[4])
    }

    /// The damping a body whose own is `base` should have at `(x, y)`.
    pub fn damping(&self, base: [f64; 2], x: f64, y: f64) -> [f64; 2] {
        let drag = self.drag_at(x, y);
        [base[0] * drag, base[1] * drag]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn floor() -> Floor {
        Floor::from_input(&[
            0.0, 0.0, 10.0, 10.0, 0.5, // first in the motor's order wins
            50.0, 50.0, 10.0, 10.0, 1.0, // no drag of its own: scales by 1
            0.0, 0.0, 100.0, 100.0, 0.25, //
        ])
    }

    #[test]
    fn the_first_containing_surface_decides() {
        let floor = floor();
        assert_eq!(floor.damping([2.0, 3.0], 5.0, 5.0), [1.0, 1.5]);
        assert_eq!(floor.damping([5.0, 7.0], 20.0, 5.0), [1.25, 1.75]);
        assert_eq!(floor.damping([5.0, 7.0], 200.0, 5.0), [5.0, 7.0]);
        assert_eq!(floor.damping([5.0, 7.0], 55.0, 55.0), [5.0, 7.0]);
        let indexed = floor.indexed();
        assert_eq!(indexed.damping([5.0, 7.0], 55.0, 55.0), [5.0, 7.0]);
    }

    #[test]
    fn containment_is_half_open() {
        let floor = floor();
        assert_eq!(floor.damping([2.0, 3.0], 10.0, 5.0), [0.5, 0.75]);
        assert_eq!(floor.damping([2.0, 3.0], 0.0, 0.0), [1.0, 1.5]);
    }
}
