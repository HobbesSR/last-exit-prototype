//! Writing the descriptor codec's bytes (docs/24.1, `shared/wire-codec.ts`, which says what each form is and reads them).

/// The first byte of every message.
const FORMAT: u8 = 0xd1;
/// World units per engine metre: poses are the solver's float32 metres.
const METRE: f64 = last_exit_core::physics::SCALE;
/// The longest string the reader takes, in bytes.
const MAX_STRING: usize = 1 << 12;

#[derive(Default)]
pub struct Bytes {
    pub out: Vec<u8>,
    /// Writing a record's form in datagrams ([`crate::wire::Fast`]).
    pub fast: bool,
}

impl Bytes {
    /// A message of this wire version, up to its record.
    pub fn message(version: u32, id: u32) -> Self {
        let mut bytes = Self::default();
        bytes.byte(FORMAT);
        bytes.uint(version.into());
        bytes.uint(id.into());
        bytes
    }

    pub fn byte(&mut self, value: u8) {
        self.out.push(value);
    }

    pub fn uint(&mut self, mut value: u64) {
        while value >= 0x80 {
            self.out.push(value as u8 | 0x80);
            value >>= 7;
        }
        self.out.push(value as u8);
    }

    pub fn sint(&mut self, value: i64) {
        self.uint(zigzag(value));
    }

    pub fn count(&mut self, length: usize) {
        self.uint(length as u64);
    }

    /// Eight bytes, whatever the value.
    pub fn raw(&mut self, value: f64) {
        assert!(value.is_finite(), "{value} is not finite");
        // Negative zero is written as zero.
        self.out.extend((value + 0.0).to_le_bytes());
    }

    fn short(&mut self, value: f32) {
        self.out.extend(value.to_le_bytes());
    }

    /// The first form that holds the value exactly: an integer, a float32, float32 metres, a float64.
    pub fn exact(&mut self, value: f64) {
        assert!(value.is_finite(), "{value} is not finite");
        if value.floor() == value && value.abs() <= (1u64 << 50) as f64 {
            return self.uint(zigzag(value as i64) * 2);
        }
        if f64::from(value as f32) == value {
            self.byte(3);
            return self.short(value as f32);
        }
        let metres = (value / METRE) as f32;
        if f64::from(metres) * METRE == value {
            self.byte(5);
            return self.short(metres);
        }
        self.byte(1);
        self.raw(value);
    }

    /// A value already on the grid ([`quantize`]), as its step.
    pub fn grid(&mut self, value: f64, quantum: f64) {
        let step = round(value / quantum);
        assert!(
            step.abs() < (1u64 << 52) as f64 && step * quantum == value,
            "{value} is not on the grid of {quantum}"
        );
        self.sint(step as i64);
    }

    pub fn string(&mut self, value: &str) {
        assert!(value.len() <= MAX_STRING, "a string is too long to send");
        // Twice the length: an odd header would mark UTF-16, for text no Rust string holds.
        self.count(value.len() * 2);
        self.out.extend(value.as_bytes());
    }

    /// A bitset, least bit first.
    pub fn bits(&mut self, bits: impl ExactSizeIterator<Item = bool>) {
        let start = self.out.len();
        self.out.resize(start + bits.len().div_ceil(8), 0);
        for (i, bit) in bits.enumerate() {
            self.out[start + i / 8] |= u8::from(bit) << (i % 8);
        }
    }
}

fn zigzag(value: i64) -> u64 {
    if value < 0 {
        value.unsigned_abs() * 2 - 1
    } else {
        value as u64 * 2
    }
}

/// ECMAScript's `Math.round`: a half rounds up.
fn round(value: f64) -> f64 {
    let floor = value.floor();
    if value - floor >= 0.5 {
        floor + 1.0
    } else {
        floor
    }
}

/// The nearest whole multiple of `quantum`, never negative zero.
pub fn quantize(value: f64, quantum: f64) -> f64 {
    round(value / quantum) * quantum + 0.0
}

/// Which optional fields a record holds: one varint of up to 26 of them, and a second for the rest.
#[derive(Default)]
pub struct Presence {
    words: [u64; 2],
    optional: usize,
}

impl Presence {
    pub fn add(&mut self, present: bool) {
        self.words[self.optional / 26] |= u64::from(present) << (self.optional % 26);
        self.optional += 1;
    }

    pub fn write(&self, out: &mut Bytes) {
        for word in &self.words[..self.optional.div_ceil(26)] {
            out.uint(*word);
        }
    }
}

/// What became of a record's field since its baseline.
#[derive(Clone, Copy, PartialEq)]
pub enum Change {
    Kept,
    /// The baseline lacks it, so it goes whole.
    Added,
    Changed,
    Removed,
}

impl Change {
    pub fn of(was: bool, now: bool, same: impl FnOnce() -> bool) -> Self {
        match (was, now) {
            (false, false) => Self::Kept,
            (true, false) => Self::Removed,
            (false, true) => Self::Added,
            (true, true) if same() => Self::Kept,
            (true, true) => Self::Changed,
        }
    }

    /// A record's change masks: whether a removal mask follows, which fields are written, and that mask.
    pub fn masks(changes: &[Self], out: &mut Bytes) {
        let removals = changes.contains(&Self::Removed);
        let written = |i: usize| match i {
            0 => removals,
            _ => matches!(changes[i - 1], Self::Added | Self::Changed),
        };
        out.bits((0..changes.len() + 1).map(written));
        if removals {
            out.bits(changes.iter().map(|change| *change == Self::Removed));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn written(write: impl FnOnce(&mut Bytes)) -> Vec<u8> {
        let mut bytes = Bytes::default();
        write(&mut bytes);
        bytes.out
    }

    #[test]
    fn numbers_take_their_first_exact_form() {
        assert_eq!(written(|b| b.uint(300)), [0xac, 2]);
        assert_eq!(written(|b| b.sint(-1)), [1]);
        assert_eq!(written(|b| b.exact(-3.0)), [10]);
        assert_eq!(written(|b| b.exact(-0.0)), [0]);
        assert_eq!(written(|b| b.exact(0.5)), [3, 0, 0, 0, 0x3f]);
        assert_eq!(written(|b| b.exact(f64::from(0.1f32) * METRE))[0], 5);
        assert_eq!(written(|b| b.exact(0.1))[0], 1);
        assert_eq!(written(|b| b.raw(-0.0)), [0; 8]);
        assert_eq!(written(|b| b.grid(-0.75, 0.25)), [5]);
    }

    #[test]
    fn a_half_rounds_up_as_in_javascript() {
        assert_eq!([0.5, 1.5, -0.5, -1.5].map(round), [1.0, 2.0, 0.0, -1.0]);
        assert_eq!(round(0.499_999_999_999_999_94), 0.0);
        assert!(quantize(-0.1, 1.0).is_sign_positive());
    }
}
