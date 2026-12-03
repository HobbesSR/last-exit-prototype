//! Analytic shape queries (`segmentShapeDistance`, `shared/shape-queries.ts`), retained for
//! `collision.rs` and bot steering (`tick/bots/`) until `CollisionMap` retires (#1475 stage 3).
//!
//! The containment test is translated from SAT.js 0.9.0, Copyright 2012 - 2021 Jim Riecken
//! <jimr@jimr.ca>, released under the MIT License (https://github.com/jriecken/sat-js). The
//! licence's full text is in `THIRD-PARTY-NOTICES.txt` (docs/21.1).

use std::sync::OnceLock;

use crate::collision::{Body, or_zero};
use crate::math::{hypot, js_max, js_min};

/// `shared/shape.ts`'s `Shape`.
#[derive(Clone, Debug, PartialEq)]
pub enum Shape {
    Circle {
        x: f64,
        y: f64,
        r: f64,
    },
    Rect {
        x: f64,
        y: f64,
        w: f64,
        h: f64,
    },
    Polygon {
        x: f64,
        y: f64,
        points: Vec<[f64; 2]>,
    },
}

impl Shape {
    /// `bounds` (`shared/shape.ts`) as `[x, y, w, h]`.
    pub fn bounds(&self) -> [f64; 4] {
        match self {
            Shape::Circle { x, y, r } => [x - r, y - r, r * 2.0, r * 2.0],
            Shape::Rect { x, y, w, h } => [*x, *y, *w, *h],
            Shape::Polygon { x, y, points } => {
                let (mut left, mut top, mut right, mut bottom) = (
                    f64::INFINITY,
                    f64::INFINITY,
                    f64::NEG_INFINITY,
                    f64::NEG_INFINITY,
                );
                for p in points {
                    left = js_min(left, x + p[0]);
                    right = js_max(right, x + p[0]);
                    top = js_min(top, y + p[1]);
                    bottom = js_max(bottom, y + p[1]);
                }
                [left, top, right - left, bottom - top]
            }
        }
    }
}

/// A shape with what the queries rebuild: SAT's polygon and the outline's edges.
struct Prepared<'a> {
    shape: &'a Shape,
    body: Option<Body>,
    edges: Vec<([f64; 2], [f64; 2])>,
}

impl<'a> Prepared<'a> {
    fn new(shape: &'a Shape) -> Prepared<'a> {
        let (body, outline): (Option<Body>, Vec<[f64; 2]>) = match shape {
            Shape::Circle { .. } => (None, Vec::new()),
            Shape::Rect { x, y, w, h } => (
                None,
                vec![[*x, *y], [x + w, *y], [x + w, y + h], [*x, y + h]],
            ),
            Shape::Polygon { x, y, points } => (
                Some(Body::polygon(*x, *y, points)),
                points.iter().map(|p| [x + p[0], y + p[1]]).collect(),
            ),
        };
        let len = outline.len();
        let edges = (0..len)
            .map(|i| (outline[i], outline[(i + 1) % len]))
            .collect();
        Prepared { shape, body, edges }
    }

    /// `contains` (`shared/shape-queries.ts`) for a rect or polygon.
    fn contains(&self, x: f64, y: f64) -> bool {
        match (self.shape, &self.body) {
            (Shape::Rect { x: sx, y: sy, w, h }, _) => {
                x >= *sx && x <= sx + w && y >= *sy && y <= sy + h
            }
            (Shape::Polygon { .. }, Some(body)) => point_in_polygon(or_zero(x), or_zero(y), body),
            _ => unreachable!("circles are measured analytically"),
        }
    }

    fn distance(&self, a: [f64; 2], b: [f64; 2]) -> f64 {
        if let Shape::Circle { x, y, r } = self.shape {
            return js_max(0.0, point_distance([*x, *y], a, b) - r);
        }
        if self.contains(a[0], a[1]) || self.contains(b[0], b[1]) {
            return 0.0;
        }
        let mut distance = f64::INFINITY;
        for &(c, d) in &self.edges {
            let (x, y) = (cross(a, b, c), cross(a, b, d));
            let (u, v) = (cross(c, d, a), cross(c, d, b));
            // Strict crossing; collinear contact is covered by the point distances.
            if ((x < 0.0 && y > 0.0) || (x > 0.0 && y < 0.0))
                && ((u < 0.0 && v > 0.0) || (u > 0.0 && v < 0.0))
            {
                return 0.0;
            }
            distance = js_min(
                js_min(
                    js_min(
                        js_min(distance, point_distance(a, c, d)),
                        point_distance(b, c, d),
                    ),
                    point_distance(c, a, b),
                ),
                point_distance(d, a, b),
            );
        }
        distance
    }
}

fn cross(p: [f64; 2], q: [f64; 2], r: [f64; 2]) -> f64 {
    (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
}

fn point_distance(p: [f64; 2], c: [f64; 2], d: [f64; 2]) -> f64 {
    let (dx, dy) = (d[0] - c[0], d[1] - c[1]);
    let n = dx * dx + dy * dy;
    // `n ? ... : 0`: zero and NaN are both falsy.
    let t = if n != 0.0 && !n.is_nan() {
        js_max(
            0.0,
            js_min(1.0, ((p[0] - c[0]) * dx + (p[1] - c[1]) * dy) / n),
        )
    } else {
        0.0
    };
    hypot(p[0] - c[0] - t * dx, p[1] - c[1] - t * dy)
}

/// SAT's `TEST_POINT`: a 0.000001 box at the origin as a polygon, built once.
fn test_point() -> &'static Body {
    static BODY: OnceLock<Body> = OnceLock::new();
    BODY.get_or_init(|| Body::rect(0.0, 0.0, 0.000001, 0.000001))
}

/// SAT's `pointInPolygon(p, poly)`: `testPolygonPolygon(TEST_POINT at p, poly, response)`, then the
/// response's `aInB`. Only `aInB` is read, so the overlap bookkeeping is left out.
fn point_in_polygon(px: f64, py: f64, poly: &Body) -> bool {
    let (
        Body::Polygon {
            points: a_points,
            normals: a_normals,
            ..
        },
        Body::Polygon {
            x: bx,
            y: by,
            points: b_points,
            normals: b_normals,
            ..
        },
    ) = (test_point(), poly)
    else {
        return false;
    };
    let mut a_in_b = true;
    let offset = [bx - px, by - py];
    for axis in a_normals.iter().chain(b_normals.iter()) {
        if is_separating_axis(offset, a_points, b_points, *axis, &mut a_in_b) {
            return false;
        }
    }
    a_in_b
}

/// SAT's `flattenPointsOn`.
fn flatten_points_on(points: &[[f64; 2]], normal: [f64; 2]) -> [f64; 2] {
    let (mut min, mut max) = (f64::MAX, -f64::MAX);
    for p in points {
        let dot = p[0] * normal[0] + p[1] * normal[1];
        if dot < min {
            min = dot;
        }
        if dot > max {
            max = dot;
        }
    }
    [min, max]
}

/// SAT's `isSeparatingAxis`, keeping the response's `aInB`.
fn is_separating_axis(
    offset: [f64; 2],
    a_points: &[[f64; 2]],
    b_points: &[[f64; 2]],
    axis: [f64; 2],
    a_in_b: &mut bool,
) -> bool {
    let projected = offset[0] * axis[0] + offset[1] * axis[1];
    let a = flatten_points_on(a_points, axis);
    let mut b = flatten_points_on(b_points, axis);
    b[0] += projected;
    b[1] += projected;
    if a[0] > b[1] || b[0] > a[1] {
        return true;
    }
    if a[0] < b[0] || a[1] > b[1] {
        *a_in_b = false;
    }
    false
}

/// `segmentShapeDistance` (`shared/shape-queries.ts`).
pub fn segment_shape_distance(a: [f64; 2], b: [f64; 2], shape: &Shape) -> f64 {
    Prepared::new(shape).distance(a, b)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_polygon_contains_its_inside_and_not_its_outside() {
        let tri = Shape::Polygon {
            x: 10.0,
            y: 10.0,
            points: vec![[0.0, 0.0], [0.0, 0.0], [40.0, 0.0], [0.0, 40.0]],
        };
        assert_eq!(
            segment_shape_distance([20.0, 20.0], [20.0, 20.0], &tri),
            0.0
        );
        assert!(segment_shape_distance([45.0, 45.0], [45.0, 45.0], &tri) > 0.0);
    }
}
