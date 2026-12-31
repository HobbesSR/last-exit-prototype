//! Per-caster buildup. Movement and the public tell use only the strongest stack.
use super::*;

#[derive(Clone, Copy, Debug, Layout, PartialEq)]
pub struct Frost {
    pub source: ActorId,
    pub marks: u8,
    pub expires_at: Tick,
    pub frozen: bool,
}

impl Frost {
    pub(crate) const FULL: u8 = 3;

    /// A thaw clears the whole stack. Ordinary chill loses one mark at a time,
    /// including in the original rivet kit.
    pub(super) fn decay(&mut self, tick: Tick, interval: Tick) -> bool {
        if tick >= self.expires_at {
            if self.frozen {
                return false;
            }
            self.marks = self.marks.saturating_sub(1);
            self.expires_at = tick.saturating_add(interval);
        }
        self.marks > 0
    }
}

impl Actor {
    pub(crate) fn marks_from(&self, source: ActorId) -> u8 {
        self.frost
            .iter()
            .find(|f| f.source == source)
            .map_or(0, |f| f.marks)
    }

    pub fn strongest_frost(&self) -> Option<&Frost> {
        self.frost.iter().max_by_key(|f| (f.marks, f.expires_at))
    }

    /// First tick on which this runner can act. Decay happens at the end of apply.
    pub fn frozen_until(&self) -> Option<Tick> {
        self.strongest_frost()
            .filter(|f| f.frozen)
            .map(|f| f.expires_at.saturating_add(1))
    }

    pub(super) fn chill(
        &mut self,
        source: ActorId,
        marks: u8,
        expires_at: Tick,
        tick: Tick,
        freeze_ticks: Tick,
    ) {
        let index = self
            .frost
            .binary_search_by_key(&source, |f| f.source)
            .unwrap_or_else(|index| {
                self.frost.insert(
                    index,
                    Frost {
                        source,
                        marks: 0,
                        expires_at,
                        frozen: false,
                    },
                );
                index
            });
        let stack = &mut self.frost[index];
        // Further damage is allowed, but sustained fire cannot extend the lock.
        if stack.frozen {
            return;
        }
        stack.marks = stack.marks.saturating_add(marks).min(Frost::FULL);
        stack.frozen = stack.marks == Frost::FULL && freeze_ticks > 0;
        stack.expires_at = if stack.frozen {
            tick.saturating_add(freeze_ticks)
        } else {
            stack.expires_at.max(expires_at)
        };
    }
}
