//! Uniform 200-unit spatial bucket grid for bounding boxes (`BUCKET` in `shared/buckets.ts`).

use std::collections::BTreeMap;

/// `BUCKET` in `shared/buckets.ts`.
const CELL: f64 = 200.0;
/// A shape covering more cells than this, or a query box that does, skips the grid.
const MAX_CELLS: f64 = 4096.0;

/// Shapes in a uniform grid. A shape with a box the grid cannot hold goes in `always`.
#[derive(Clone, Default)]
pub(crate) struct Grid {
    cells: BTreeMap<(i64, i64), Vec<u32>>,
    always: Vec<u32>,
    count: usize,
}

/// The cells `[left, right] x [top, bottom]` covers, or `None` when it is not finite or too big.
fn cell_range(left: f64, top: f64, right: f64, bottom: f64) -> Option<(i64, i64, i64, i64)> {
    if !(left.is_finite() && top.is_finite() && right.is_finite() && bottom.is_finite()) {
        return None;
    }
    let (c0, c1) = ((left / CELL).floor(), (right / CELL).floor());
    let (r0, r1) = ((top / CELL).floor(), (bottom / CELL).floor());
    if c0.abs() > 1e9 || c1.abs() > 1e9 || r0.abs() > 1e9 || r1.abs() > 1e9 {
        return None;
    }
    if (c1 - c0 + 1.0) * (r1 - r0 + 1.0) > MAX_CELLS {
        return None;
    }
    Some((c0 as i64, c1 as i64, r0 as i64, r1 as i64))
}

impl Grid {
    pub(crate) fn for_bounds(bounds: impl IntoIterator<Item = [f64; 4]>) -> Self {
        let mut grid = Grid {
            cells: BTreeMap::new(),
            always: Vec::new(),
            count: 0,
        };
        for (i, [x, y, w, h]) in bounds.into_iter().enumerate() {
            grid.count += 1;
            match cell_range(x, y, x + w, y + h) {
                Some((c0, c1, r0, r1)) => {
                    for c in c0..=c1 {
                        for r in r0..=r1 {
                            grid.cells.entry((c, r)).or_default().push(i as u32);
                        }
                    }
                }
                None => grid.always.push(i as u32),
            }
        }
        grid
    }

    pub(crate) fn at(&self, x: f64, y: f64) -> Vec<u32> {
        self.candidates(x, y, x, y)
    }

    /// Indices of every box whose cells cover `[left, right] x [top, bottom]`, ascending and once each.
    pub(crate) fn candidates(&self, left: f64, top: f64, right: f64, bottom: f64) -> Vec<u32> {
        let Some((c0, c1, r0, r1)) = cell_range(left, top, right, bottom) else {
            return (0..self.count as u32).collect();
        };
        let mut found: Vec<u32> = self.always.clone();
        for c in c0..=c1 {
            for r in r0..=r1 {
                if let Some(list) = self.cells.get(&(c, r)) {
                    found.extend_from_slice(list);
                }
            }
        }
        found.sort_unstable();
        found.dedup();
        found
    }
}
