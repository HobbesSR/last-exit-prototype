//! How a frame carries the lists a tick changes little of (24.3): whole once, as a keyframe, then as changes against it.
//! `shared/frame-layers.ts` and `shared/discovery.ts` read them.
//!
//! - **Changes are measured against the keyframe,** not the last tick, so they are the same for every session on a view. They
//!   grow until a new keyframe is worth sending.
//! - **A session is sent a keyframe when it holds no copy of it** (`delivery.rs`). The stream loses only frames the server
//!   skipped, and it knows which.
//! - **A keyframe's number is unique in the process,** so one never matches a table from another view or room.

use std::collections::{BTreeMap, BTreeSet};
use std::rc::Rc;
use std::sync::atomic::{AtomicU32, Ordering};

use crate::schema::{Body, Gate, Item, Tether};
use crate::wire::{Keyed, Layer, Wire};

fn next_keyframe() -> u32 {
    static LAST: AtomicU32 = AtomicU32::new(0);
    LAST.fetch_add(1, Ordering::Relaxed) + 1
}

/// A layer's entry, told apart by an ID or an index.
pub trait Entry: Clone + Wire {
    /// Changes past this many, and past this share of the keyframe's entries, cut a new keyframe.
    const REKEY_FLOOR: usize = 16;
    const REKEY_SHARE: f64 = 1.0 / 32.0;
    fn id(&self) -> u32;
    /// The entry as a change from the keyframe's.
    fn since(&self, _was: &Self) -> Self {
        self.clone()
    }
}

impl Entry for Rc<Item> {
    fn id(&self) -> u32 {
        self.id.expect("an item on the ground has an ID")
    }
}

impl Entry for Rc<Gate> {
    fn id(&self) -> u32 {
        self.gate_idx
    }
}

impl Entry for Rc<Tether> {
    fn id(&self) -> u32 {
        self.id
    }
}

/// Moving bodies can stay above the ordinary budget every tick. Their changes leave out the shape while the generation is
/// the keyframe's, so more of them fit. The floor holds a full roster of 18 on the move, with room for what they push.
impl Entry for Rc<Body> {
    const REKEY_FLOOR: usize = 32;
    const REKEY_SHARE: f64 = 1.0 / 16.0;
    fn id(&self) -> u32 {
        self.id
    }
    fn since(&self, was: &Self) -> Self {
        if self.generation != was.generation {
            return self.clone();
        }
        Rc::new(Body {
            shape: None,
            ..Body::clone(self)
        })
    }
}

/// A layer this tick: the changes since its keyframe, and that keyframe.
#[derive(Clone)]
pub struct Encoded<T> {
    all: Rc<Vec<T>>,
    changes: Keyed<T>,
}

impl<T: Clone> Encoded<T> {
    pub fn k(&self) -> u32 {
        self.changes.k
    }

    /// What a session is sent: with the keyframe when it lacks that one.
    pub fn layer(&self, whole: bool) -> Layer<T> {
        Layer::Keyed(Keyed {
            all: whole.then(|| self.all.clone()),
            ..self.changes.clone()
        })
    }
}

struct Table<T> {
    k: u32,
    all: Rc<Vec<T>>,
    by_id: BTreeMap<u32, T>,
    /// The last list encoded and its changes, for a list no tick has changed since.
    last: (Rc<Vec<T>>, Encoded<T>),
}

/// One view's side of one layer.
pub struct Encoder<T>(Option<Table<T>>);

impl<T> Default for Encoder<T> {
    fn default() -> Self {
        Self(None)
    }
}

impl<T: Entry> Encoder<T> {
    pub fn encode(&mut self, list: &Rc<Vec<T>>) -> Encoded<T> {
        if let Some(table) = &mut self.0 {
            if Rc::ptr_eq(&table.last.0, list) {
                return table.last.1.clone();
            }
            if let Some(changes) = table.changes(list) {
                let all = table.all.clone();
                table.last = (list.clone(), Encoded { all, changes });
                return table.last.1.clone();
            }
        }
        let by_id: BTreeMap<_, _> = list.iter().map(|e| (e.id(), e.clone())).collect();
        assert_eq!(
            by_id.len(),
            list.len(),
            "two of a layer's entries have one ID"
        );
        let encoded = keyframe(list.clone());
        self.0 = Some(Table {
            k: encoded.k(),
            all: list.clone(),
            by_id,
            last: (list.clone(), encoded.clone()),
        });
        encoded
    }
}

/// A new keyframe, with no changes yet.
fn keyframe<T>(all: Rc<Vec<T>>) -> Encoded<T> {
    let changes = Keyed {
        k: next_keyframe(),
        all: None,
        set: Vec::new(),
        drop: Vec::new(),
    };
    Encoded { all, changes }
}

impl<T: Entry> Table<T> {
    /// The changes to `list`, or none when a new keyframe is due: too many, or an order the reader would not rebuild (it
    /// keeps the keyframe's and appends new entries).
    fn changes(&self, list: &[T]) -> Option<Keyed<T>> {
        let (mut set, mut present) = (Vec::new(), BTreeSet::new());
        for entry in list {
            let id = entry.id();
            present.insert(id);
            match self.by_id.get(&id) {
                None => set.push(entry.clone()),
                Some(was) if !entry.same(was) => set.push(entry.since(was)),
                Some(_) => {}
            }
        }
        let ids = || self.all.iter().map(Entry::id);
        let drop: Vec<u32> = ids().filter(|id| !present.contains(id)).collect();
        let budget = (self.all.len() as f64 * T::REKEY_SHARE).max(T::REKEY_FLOOR as f64);
        if (set.len() + drop.len()) as f64 > budget {
            return None;
        }
        let mut now = list.iter().map(Entry::id);
        let kept = ids().filter(|id| present.contains(id));
        let ordered = kept.into_iter().all(|id| now.next() == Some(id))
            && now.all(|id| !self.by_id.contains_key(&id));
        ordered.then_some(Keyed {
            k: self.k,
            all: None,
            set,
            drop,
        })
    }
}

/// Newly discovered cells past this many cut a new keyframe.
const DISCOVERY_FLOOR: usize = 16;

/// One contestant's discovered cells, which only grow.
#[derive(Default)]
pub struct DiscoveryEncoder(Option<Encoded<u32>>);

impl DiscoveryEncoder {
    pub fn encode(&mut self, cells: &[u32]) -> Encoded<u32> {
        if let Some(Encoded { all, changes }) = &self.0
            && let Some(fresh) = cells.strip_prefix(all.as_slice())
            && fresh.len() <= DISCOVERY_FLOOR
        {
            let changes = Keyed {
                set: fresh.to_vec(),
                ..changes.clone()
            };
            let all = all.clone();
            return Encoded { all, changes };
        }
        self.0.insert(keyframe(Rc::new(cells.to_vec()))).clone()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::schema::{BodyKind, Owner, Shape};

    fn gates(open: &[bool]) -> Rc<Vec<Rc<Gate>>> {
        let gate = |(gate_idx, &open)| {
            Rc::new(Gate {
                gate_idx,
                open,
                locked: false,
            })
        };
        Rc::new((0..).zip(open).map(gate).collect())
    }

    fn changes<T: Clone>(encoded: &Encoded<T>) -> (usize, Vec<u32>) {
        (encoded.changes.set.len(), encoded.changes.drop.clone())
    }

    #[test]
    fn changes_are_against_the_keyframe_until_they_outgrow_it() {
        let mut encoder = Encoder::default();
        let first = encoder.encode(&gates(&[false; 40]));
        let mut open = [false; 40];
        open[3] = true;
        let one = encoder.encode(&gates(&open));
        assert_eq!((one.k(), changes(&one)), (first.k(), (1, vec![])));
        open[4] = true;
        let two = encoder.encode(&gates(&open[..39]));
        assert_eq!((two.k(), changes(&two)), (first.k(), (2, vec![39])));
        let many = encoder.encode(&gates(&[true; 40]));
        assert!(many.k() > first.k());
        assert_eq!(changes(&many), (0, vec![]));
    }

    #[test]
    fn an_order_the_reader_would_not_rebuild_is_a_new_keyframe() {
        let mut encoder = Encoder::default();
        let list = gates(&[false; 3]);
        let first = encoder.encode(&list);
        let turned = Rc::new(vec![list[1].clone(), list[0].clone(), list[2].clone()]);
        assert!(encoder.encode(&turned).k() > first.k());
    }

    fn body(id: u32, x: f64, generation: u32) -> Rc<Body> {
        Rc::new(Body {
            id,
            kind: BodyKind::Prop,
            shape: Some(Rc::new(Shape::Circle { radius: 6.0 })),
            x,
            y: 0.0,
            angle: 0.0,
            vx: None,
            vy: None,
            generation,
            owner: Owner::Prop {
                prop_id: id,
                profile: None,
                fuse: None,
            },
            discontinuity: None,
        })
    }

    #[test]
    fn a_body_is_sent_its_shape_unless_the_keyframe_has_it_for_that_generation() {
        let mut encoder = Encoder::default();
        encoder.encode(&Rc::new(vec![body(1, 0.0, 1), body(2, 0.0, 1)]));
        let next = Rc::new(vec![body(1, 1.0, 1), body(2, 1.0, 2), body(3, 1.0, 1)]);
        let sent = encoder.encode(&next).changes.set;
        let shaped: Vec<_> = sent.iter().map(|b| (b.id, b.shape.is_some())).collect();
        assert_eq!(shaped, [(1, false), (2, true), (3, true)]);
    }

    #[test]
    fn moving_bodies_may_outgrow_the_ordinary_budget_by_their_own_share() {
        let mut encoder = Encoder::default();
        let moved = |count| {
            let x = |id| if id < count { 1.0 } else { 0.0 };
            Rc::new((0..512).map(|id| body(id, x(id), 1)).collect::<Vec<_>>())
        };
        let first = encoder.encode(&moved(0));
        assert_eq!(encoder.encode(&moved(32)).k(), first.k());
        assert!(encoder.encode(&moved(33)).k() > first.k());
    }

    #[test]
    fn discovery_sends_the_cells_learned_since_its_keyframe() {
        let mut encoder = DiscoveryEncoder::default();
        let first = encoder.encode(&[5, 2]);
        let next = encoder.encode(&[5, 2, 9]);
        assert_eq!((next.k(), next.changes.set.clone()), (first.k(), vec![9]));
        let cells: Vec<u32> = [5, 2].into_iter().chain(100..117).collect();
        assert!(encoder.encode(&cells).k() > first.k());
    }
}
