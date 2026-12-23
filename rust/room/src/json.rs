//! Values as the JSON text `JSON.stringify` writes for them, byte for byte: what recordings store (docs/26) and a session on
//! JSON is sent.
//!
//! `#[derive(Json)]` writes a record's fields in declaration order under the names `#[wire(...)]` gives them, leaving out an
//! absent optional field, an enum without fields as its name, and one with them as its tag field, then its own. Two
//! options are its own:
//! - `null`: an absent value is written as `null`, not left out;
//! - `flatten`: the field's own members are written in its place.

use std::fmt::Write;
use std::rc::Rc;

pub use last_exit_layout_derive::Json;

pub trait Json {
    fn json(&self, out: &mut String);
    /// A record's members without its braces.
    fn members(&self, _: &mut String) {
        unreachable!("only a record has members")
    }
    /// Whether a record leaves the field out.
    fn absent(&self) -> bool {
        false
    }
}

/// A member's name, after a comma unless it opens its object. Names are plain words.
pub fn key(out: &mut String, name: &str) {
    if !out.ends_with('{') {
        out.push(',');
    }
    out.push('"');
    out.push_str(name);
    out.push_str("\":");
}

pub fn object(out: &mut String, members: impl FnOnce(&mut String)) {
    out.push('{');
    members(out);
    out.push('}');
}

pub fn list<T: Json>(out: &mut String, items: impl IntoIterator<Item = T>) {
    out.push('[');
    for (i, item) in items.into_iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        item.json(out);
    }
    out.push(']');
}

pub fn text(value: &impl Json) -> String {
    let mut out = String::new();
    value.json(&mut out);
    out
}

/// ECMAScript's `Number::toString`: the shortest digits that read back exactly, plain from 1e-6 up to 1e21 and with an
/// exponent beyond. Rust prints the same digits, but never an exponent.
impl Json for f64 {
    fn json(&self, out: &mut String) {
        let size = self.abs();
        if !self.is_finite() {
            out.push_str("null");
        } else if *self == 0.0 {
            out.push('0');
        } else if (1e-6..1e21).contains(&size) {
            write!(out, "{self}").expect("a string takes any text");
        } else {
            let digits = format!("{self:e}");
            let (digits, exponent) = digits.split_once('e').expect("an exponent was asked for");
            let sign = if exponent.starts_with('-') { "" } else { "+" };
            write!(out, "{digits}e{sign}{exponent}").expect("a string takes any text");
        }
    }
}

macro_rules! displayed {
    ($($ty:ty),*) => {$(
        impl Json for $ty {
            fn json(&self, out: &mut String) {
                write!(out, "{self}").expect("a string takes any text");
            }
        }
    )*};
}
displayed!(u32, i32, bool);

impl Json for str {
    fn json(&self, out: &mut String) {
        out.push('"');
        for c in self.chars() {
            match c {
                '"' => out.push_str("\\\""),
                '\\' => out.push_str("\\\\"),
                '\n' => out.push_str("\\n"),
                '\r' => out.push_str("\\r"),
                '\t' => out.push_str("\\t"),
                '\u{8}' => out.push_str("\\b"),
                '\u{c}' => out.push_str("\\f"),
                c if c < ' ' => {
                    write!(out, "\\u{:04x}", c as u32).expect("a string takes any text")
                }
                c => out.push(c),
            }
        }
        out.push('"');
    }
}

impl Json for String {
    fn json(&self, out: &mut String) {
        self.as_str().json(out);
    }
}

impl<T: Json> Json for Option<T> {
    fn json(&self, out: &mut String) {
        match self {
            Some(value) => value.json(out),
            None => out.push_str("null"),
        }
    }
    fn absent(&self) -> bool {
        self.is_none()
    }
}

impl<T: Json> Json for [T] {
    fn json(&self, out: &mut String) {
        list(out, self);
    }
}

impl<T: Json> Json for Vec<T> {
    fn json(&self, out: &mut String) {
        self.as_slice().json(out);
    }
}

impl<T: Json + ?Sized> Json for &T {
    fn json(&self, out: &mut String) {
        (**self).json(out);
    }
    fn members(&self, out: &mut String) {
        (**self).members(out);
    }
    fn absent(&self) -> bool {
        (**self).absent()
    }
}

impl<T: Json + ?Sized> Json for Rc<T> {
    fn json(&self, out: &mut String) {
        (**self).json(out);
    }
    fn members(&self, out: &mut String) {
        (**self).members(out);
    }
    fn absent(&self) -> bool {
        (**self).absent()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_read_as_javascript_writes_them() {
        // Each from `JSON.stringify` in Node.
        for (value, expected) in [
            (0.0, "0"),
            (-0.0, "0"),
            (1.0, "1"),
            (-1.5, "-1.5"),
            (0.1 + 0.2, "0.30000000000000004"),
            (1e20, "100000000000000000000"),
            (123456789012345680000.0, "123456789012345680000"),
            (1e21, "1e+21"),
            (-1.25e25, "-1.25e+25"),
            (1e-6, "0.000001"),
            (1.5e-6, "0.0000015"),
            (9.99e-7, "9.99e-7"),
            (-1e-7, "-1e-7"),
            (5e-324, "5e-324"),
            (f64::MAX, "1.7976931348623157e+308"),
        ] {
            assert_eq!(text(&value), expected);
        }
    }

    #[test]
    fn strings_are_escaped_as_javascript_escapes_them() {
        assert_eq!(
            text(&"a\"\\\n\r\t\u{8}\u{c}\u{1}\u{7f}é\u{2028}😀".to_string()),
            "\"a\\\"\\\\\\n\\r\\t\\b\\f\\u0001\u{7f}é\u{2028}😀\""
        );
    }

    #[derive(Json)]
    struct Whole {
        max_x: Option<f64>,
        #[wire(null)]
        reload: Option<u32>,
        #[wire(flatten)]
        inner: Inner,
        shapes: Vec<Option<Shape>>,
        #[wire(name = "self")]
        own: Kind,
    }
    #[derive(Json)]
    struct Inner {
        label: String,
    }
    #[derive(Json)]
    #[wire(tag = "is")]
    enum Shape {
        Dot,
        Ring { hole: bool },
        Held(Inner),
    }
    #[derive(Json)]
    #[wire(snake)]
    enum Kind {
        TwoWords,
    }

    #[test]
    fn a_record_writes_its_members_in_order() {
        let label = |text: &str| Inner { label: text.into() };
        let whole = Whole {
            max_x: None,
            reload: None,
            inner: label("{"),
            shapes: vec![
                Some(Shape::Dot),
                None,
                Some(Shape::Ring { hole: true }),
                Some(Shape::Held(label("x"))),
            ],
            own: Kind::TwoWords,
        };
        assert_eq!(
            text(&whole),
            "{\"reload\":null,\"label\":\"{\",\"shapes\":[{\"is\":\"dot\"},null,{\"is\":\"ring\",\"hole\":true},\
             {\"is\":\"held\",\"label\":\"x\"}],\"self\":\"two_words\"}"
        );
    }
}
