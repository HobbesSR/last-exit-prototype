//! Transactional L0/L2 drops and item identity allocation (27, D6 and step 5c.2).
//! The adapter supplies unused legacy label phases; labels remain compatibility metadata in JS.

use crate::action_types::{ABSENT_INSTANCE, ABSENT_LINEAGE, ABSENT_QUALITY, Item, MAX_SAFE, safe};

#[derive(Clone)]
pub struct Allocation {
    pub item_serial: f64,
    pub scatter_serial: f64,
    /// Sorted unused `instance-N` label phases, packed only for allocating intents.
    pub phases: Vec<f64>,
    /// Relevant registered IDs, including disappeared lineage roots.
    pub registered: Vec<f64>,
    /// New registrations, in allocation order: numeric ID, legacy label phase.
    pub facts: Vec<[f64; 2]>,
    /// The world's item registry (#1214 stage 6e.1), where the run reads it: then `phases` and `registered` hold only
    /// this run's allocations, and the free phases and registered IDs are the registry's.
    pub registry: Option<std::rc::Rc<crate::registry::Registry>>,
}

fn valid_id(id: f64) -> bool {
    safe(id) && id > 0.0
}

impl Allocation {
    /// `allocateItemId`: skip reserved labels without consuming a numeric ID.
    pub fn allocate(&mut self) -> Option<f64> {
        if !safe(self.scatter_serial) || self.scatter_serial < 0.0 {
            return None;
        }
        let phase = match &self.registry {
            // The first phase from the scatter serial whose `instance-N` label is free, as `allocateItemId` scans.
            Some(registry) => {
                let mut phase = self.scatter_serial;
                while phase < MAX_SAFE && registry.reserved(phase) {
                    phase += 1.0;
                }
                phase
            }
            None => self
                .phases
                .iter()
                .copied()
                .find(|phase| *phase >= self.scatter_serial)?,
        };
        if !safe(phase)
            || phase >= MAX_SAFE
            || !safe(self.item_serial)
            || self.item_serial < 1.0
            || self.item_serial >= MAX_SAFE
        {
            return None;
        }
        let id = self.item_serial;
        self.item_serial = id + 1.0;
        self.scatter_serial = phase + 1.0;
        self.registered.push(id);
        self.facts.push([id, phase]);
        Some(id)
    }

    /// Whether `id` is registered: by this run, or in the world's registry where the run reads it.
    pub fn holds(&self, id: f64) -> bool {
        self.registered.contains(&id) || self.registry.as_ref().is_some_and(|r| r.holds(id))
    }

    /// `ensureItemIdentity`: validate metadata, allocate if absent, and resolve both labels.
    pub fn ensure(&mut self, item: &mut Item) -> bool {
        self.ensure_checked(item).is_ok()
    }

    /// Preserve the throwing caller's error and the writes made before label resolution fails.
    pub fn ensure_checked(&mut self, item: &mut Item) -> Result<(), (i32, f64)> {
        if !item.missing(ABSENT_QUALITY)
            && !(safe(item.quality) && (1.0..=5.0).contains(&item.quality))
            || !item.missing(ABSENT_INSTANCE) && !valid_id(item.instance)
            || !item.missing(ABSENT_LINEAGE) && !valid_id(item.lineage)
        {
            return Err((-103, 0.0));
        }
        if item.missing(ABSENT_INSTANCE) {
            if !safe(self.scatter_serial) || self.scatter_serial < 0.0 {
                return Err((-101, 0.0));
            }
            let Some(id) = self.allocate() else {
                return Err((-102, 0.0));
            };
            item.instance = id;
            item.absent &= !ABSENT_INSTANCE;
        }
        if item.missing(ABSENT_LINEAGE) {
            item.lineage = item.instance;
            item.absent &= !ABSENT_LINEAGE;
        }
        if !self.holds(item.instance) {
            return Err((-104, item.instance));
        }
        if !self.holds(item.lineage) {
            return Err((-104, item.lineage));
        }
        Ok(())
    }
}
