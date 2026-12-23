//! The records that cross between the core and JavaScript, each declared once, in Rust (docs/27.5 stage 1).
//!
//! `#[derive(Layout)]` makes a type's writer, reader and description from its declaration. The description leaves the
//! built module as JSON (`layout_describe`), and `tools/generate-layouts.mjs` writes the TypeScript types, writers and
//! readers from it. Changing a field is a change to the Rust type alone.
//!
//! # Words
//!
//! Every value is a run of finite `f64` words, read front to back:
//! - a number is one word: an integer is exact and range checked, a bool is 0 or 1;
//! - an array is its elements, and a `Vec`, `BTreeSet` or `String` (its UTF-8 bytes) is a count, then its elements;
//! - a `BTreeMap` is a count, then each ID and value, in ID order: `{ id, value }` rows in TypeScript;
//! - an `Option` is 0, or 1 then the value;
//! - a struct is its fields, and an enum its variant's position then that variant's fields.
//!
//! A content file leaves out what it does not set, and keeps related settings at its top level. `#[layout(optional)]` and
//! `#[layout(flatten)]` give a type that shape in TypeScript; its words are the same without them, but a missing number or
//! bool is written as zero.
//!
//! Nothing is padded: a reader takes what the declaration says and never steps by a stride.

use std::collections::{BTreeMap, BTreeSet};

pub use last_exit_layout_derive::Layout;

use crate::tick::*;

/// Why decoding or starting a match failed. Opening placement follows decoding, at word zero.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct CodecError {
    pub at: usize,
    pub what: &'static str,
    pub opening_actor: Option<ActorId>,
}

pub type Result<T> = std::result::Result<T, CodecError>;

pub(crate) const SAFE_INTEGER: u64 = 1 << 53;

/// Reads words front to back. Every failure is an error, never a panic.
pub struct Reader<'a> {
    words: &'a [f64],
    at: usize,
}

impl<'a> Reader<'a> {
    pub fn new(words: &'a [f64]) -> Self {
        Self { words, at: 0 }
    }

    pub fn is_empty(&self) -> bool {
        self.at == self.words.len()
    }

    pub fn fail<T>(&self, what: &'static str) -> Result<T> {
        Err(CodecError {
            at: self.at,
            what,
            opening_actor: None,
        })
    }

    /// An enum's tag; the derive refuses one no variant has with [`Reader::refuse_tag`].
    pub fn tag(&mut self) -> Result<u32> {
        self.u32()
    }

    pub fn refuse_tag<T>(&mut self) -> Result<T> {
        self.at -= 1;
        self.fail("unknown tag")
    }

    pub(crate) fn word(&mut self) -> Result<f64> {
        let Some(&word) = self.words.get(self.at) else {
            return self.fail("truncated");
        };
        self.at += 1;
        Ok(word)
    }

    pub(crate) fn finite(&mut self) -> Result<f64> {
        let word = self.word()?;
        if word.is_finite() {
            Ok(word)
        } else {
            self.at -= 1;
            self.fail("not finite")
        }
    }

    pub(crate) fn u64(&mut self) -> Result<u64> {
        let word = self.word()?;
        if word >= 0.0 && word.fract() == 0.0 && word <= SAFE_INTEGER as f64 {
            Ok(word as u64)
        } else {
            self.at -= 1;
            self.fail("not an integer")
        }
    }

    pub(crate) fn u32(&mut self) -> Result<u32> {
        let word = self.u64()?;
        u32::try_from(word).or_else(|_| {
            self.at -= 1;
            self.fail("integer out of range")
        })
    }

    pub(crate) fn u8(&mut self) -> Result<u8> {
        let word = self.u64()?;
        u8::try_from(word).or_else(|_| {
            self.at -= 1;
            self.fail("integer out of range")
        })
    }

    pub(crate) fn bool(&mut self) -> Result<bool> {
        match self.word()? {
            0.0 => Ok(false),
            1.0 => Ok(true),
            _ => {
                self.at -= 1;
                self.fail("not a bool")
            }
        }
    }

    /// How many elements follow, each at least a word, so a bad count cannot allocate past the words left.
    pub(crate) fn count(&mut self) -> Result<usize> {
        let count = self.u32()? as usize;
        if count > self.words.len() - self.at {
            self.at -= 1;
            return self.fail("count exceeds the buffer");
        }
        Ok(count)
    }

    /// The words of a value that follows a count of them, for the caller to decode alone.
    pub(crate) fn framed(&mut self) -> Result<&'a [f64]> {
        let count = self.count()?;
        let words = &self.words[self.at..self.at + count];
        self.at += count;
        Ok(words)
    }

    pub(crate) fn actor(&mut self) -> Result<ActorId> {
        let word = self.u64()?;
        match actor_from_word(word) {
            Some(actor) => Ok(actor),
            None => {
                self.at -= 1;
                self.fail("not an actor")
            }
        }
    }
}

/// A value with a word layout. Derive it; the implementations below are the primitives the derive bottoms out in.
pub trait Layout: Sized {
    fn put(&self, w: &mut Vec<f64>);
    fn get(r: &mut Reader) -> Result<Self>;
    fn describe(types: &mut Types) -> Type;
}

/// Reads one value that fills `words`. A malformed or leftover word is an error.
pub fn decode<T: Layout>(words: &[f64]) -> Result<T> {
    let mut r = Reader::new(words);
    let value = T::get(&mut r)?;
    if r.is_empty() {
        Ok(value)
    } else {
        r.fail("trailing words")
    }
}

fn put_integer(value: u64, w: &mut Vec<f64>) {
    debug_assert!(value <= SAFE_INTEGER, "{value} does not fit a word exactly");
    w.push(value as f64);
}

impl Layout for f64 {
    fn put(&self, w: &mut Vec<f64>) {
        w.push(*self);
    }
    fn get(r: &mut Reader) -> Result<Self> {
        r.finite()
    }
    fn describe(_: &mut Types) -> Type {
        Type::Number
    }
}

impl Layout for bool {
    fn put(&self, w: &mut Vec<f64>) {
        w.push(f64::from(u8::from(*self)));
    }
    fn get(r: &mut Reader) -> Result<Self> {
        r.bool()
    }
    fn describe(_: &mut Types) -> Type {
        Type::Flag
    }
}

impl Layout for u8 {
    fn put(&self, w: &mut Vec<f64>) {
        put_integer((*self).into(), w);
    }
    fn get(r: &mut Reader) -> Result<Self> {
        r.u8()
    }
    fn describe(_: &mut Types) -> Type {
        Type::Index
    }
}

impl Layout for u32 {
    fn put(&self, w: &mut Vec<f64>) {
        put_integer((*self).into(), w);
    }
    fn get(r: &mut Reader) -> Result<Self> {
        r.u32()
    }
    fn describe(_: &mut Types) -> Type {
        Type::Index
    }
}

/// A count or index, held to 32 bits on every host.
impl Layout for usize {
    fn put(&self, w: &mut Vec<f64>) {
        put_integer(*self as u64, w);
    }
    fn get(r: &mut Reader) -> Result<Self> {
        Ok(r.u32()? as usize)
    }
    fn describe(_: &mut Types) -> Type {
        Type::Index
    }
}

/// A sequence number, event ID or revision, which stays at or below 2^53.
impl Layout for u64 {
    fn put(&self, w: &mut Vec<f64>) {
        put_integer(*self, w);
    }
    fn get(r: &mut Reader) -> Result<Self> {
        r.u64()
    }
    fn describe(_: &mut Types) -> Type {
        Type::Integer
    }
}

impl Layout for String {
    fn put(&self, w: &mut Vec<f64>) {
        self.len().put(w);
        w.extend(self.bytes().map(f64::from));
    }
    fn get(r: &mut Reader) -> Result<Self> {
        let length = r.count()?;
        let bytes = (0..length).map(|_| r.u8()).collect::<Result<Vec<_>>>()?;
        String::from_utf8(bytes).or_else(|_| r.fail("text is not UTF-8"))
    }
    fn describe(_: &mut Types) -> Type {
        Type::Text
    }
}

impl<T: Layout> Layout for Vec<T> {
    fn put(&self, w: &mut Vec<f64>) {
        self.len().put(w);
        for value in self {
            value.put(w);
        }
    }
    fn get(r: &mut Reader) -> Result<Self> {
        let count = r.count()?;
        (0..count).map(|_| T::get(r)).collect()
    }
    fn describe(types: &mut Types) -> Type {
        Type::List(Box::new(T::describe(types)))
    }
}

impl<T: Layout + Ord> Layout for BTreeSet<T> {
    fn put(&self, w: &mut Vec<f64>) {
        self.len().put(w);
        for value in self {
            value.put(w);
        }
    }
    fn get(r: &mut Reader) -> Result<Self> {
        let mut set = Self::new();
        for _ in 0..r.count()? {
            let value = T::get(r)?;
            if set.last().is_some_and(|last| *last >= value) {
                return r.fail("a set out of order");
            }
            set.insert(value);
        }
        Ok(set)
    }
    fn describe(types: &mut Types) -> Type {
        Type::List(Box::new(T::describe(types)))
    }
}

impl<K: Layout + Ord, V: Layout> Layout for BTreeMap<K, V> {
    fn put(&self, w: &mut Vec<f64>) {
        self.len().put(w);
        for (id, value) in self {
            id.put(w);
            value.put(w);
        }
    }
    fn get(r: &mut Reader) -> Result<Self> {
        let mut table = Self::new();
        for _ in 0..r.count()? {
            let id = K::get(r)?;
            if table.last_key_value().is_some_and(|(last, _)| *last >= id) {
                return r.fail("a row ID repeated or out of order");
            }
            table.insert(id, V::get(r)?);
        }
        Ok(table)
    }
    fn describe(types: &mut Types) -> Type {
        Type::Table(Box::new((K::describe(types), V::describe(types))))
    }
}

/// `actor_word`: the kind above 32 bits of seat.
impl Layout for ActorId {
    fn put(&self, w: &mut Vec<f64>) {
        actor_word(*self).put(w);
    }
    fn get(r: &mut Reader) -> Result<Self> {
        r.actor()
    }
    fn describe(_: &mut Types) -> Type {
        Type::Integer
    }
}

impl<T: Layout> Layout for Option<T> {
    fn put(&self, w: &mut Vec<f64>) {
        self.is_some().put(w);
        if let Some(value) = self {
            value.put(w);
        }
    }
    fn get(r: &mut Reader) -> Result<Self> {
        r.bool()?.then(|| T::get(r)).transpose()
    }
    fn describe(types: &mut Types) -> Type {
        Type::Option(Box::new(T::describe(types)))
    }
}

impl<T: Layout, const N: usize> Layout for [T; N] {
    fn put(&self, w: &mut Vec<f64>) {
        for value in self {
            value.put(w);
        }
    }
    fn get(r: &mut Reader) -> Result<Self> {
        let mut failed = None;
        let read = [(); N].map(|()| match failed {
            Some(_) => None,
            None => T::get(r).map_err(|error| failed = Some(error)).ok(),
        });
        match failed {
            Some(error) => Err(error),
            None => Ok(read.map(|value| value.expect("no element failed"))),
        }
    }
    fn describe(types: &mut Types) -> Type {
        Type::Array(Box::new(T::describe(types)), N)
    }
}

/// What a word run means, for the generator.
#[derive(Clone, Debug)]
pub enum Type {
    /// A finite float.
    Number,
    /// An integer below 2^32.
    Index,
    /// An integer at or below 2^53.
    Integer,
    Flag,
    Text,
    List(Box<Type>),
    Array(Box<Type>, usize),
    Option(Box<Type>),
    /// A record's key that may be left out: an option, or a single number or bool, zero without it.
    Optional(Box<Type>),
    /// IDs and values, ascending by ID.
    Table(Box<(Type, Type)>),
    /// A struct or enum in [`Types`].
    Named(&'static str),
}

impl Type {
    pub fn optional(self) -> Self {
        assert!(
            matches!(
                self,
                Self::Option(_) | Self::Number | Self::Index | Self::Integer | Self::Flag
            ),
            "only an Option, a number or a bool may be optional"
        );
        Self::Optional(Box::new(self))
    }
}

/// A flattened field's name is empty.
type Fields = Vec<(&'static str, Type)>;
/// Each variant's name, number and fields.
type Variants = Vec<(&'static str, u32, Fields)>;

enum Shape {
    Record(Fields),
    /// With `ids`, TypeScript names a variant by its number, from the constant of that name.
    Choice {
        ids: Option<&'static str>,
        variants: Variants,
    },
}

/// Every struct and enum described so far, each once.
#[derive(Default)]
pub struct Types {
    /// The TypeScript name, the Rust type it stands for, and its shape once its fields are described.
    named: Vec<(&'static str, &'static str, Option<Shape>)>,
}

impl Types {
    pub fn record<T>(
        &mut self,
        name: &'static str,
        fields: impl FnOnce(&mut Self) -> Fields,
    ) -> Type {
        self.define::<T>(name, |types| Shape::Record(fields(types)))
    }

    pub fn choice<T>(
        &mut self,
        name: &'static str,
        ids: Option<&'static str>,
        variants: impl FnOnce(&mut Self) -> Variants,
    ) -> Type {
        self.define::<T>(name, |types| Shape::Choice {
            ids,
            variants: variants(types),
        })
    }

    fn define<T>(&mut self, name: &'static str, shape: impl FnOnce(&mut Self) -> Shape) -> Type {
        let rust = std::any::type_name::<T>();
        if let Some((_, other, _)) = self.named.iter().find(|(known, ..)| *known == name) {
            assert_eq!(*other, rust, "two boundary types share the name {name}");
        } else {
            let at = self.named.len();
            self.named.push((name, rust, None));
            let shape = shape(self);
            self.named[at].2 = Some(shape);
        }
        Type::Named(name)
    }
}

/// Who writes a root. The generator emits only the half JavaScript uses.
#[derive(Clone, Copy)]
pub enum Writer {
    JavaScript,
    Core,
}

/// The description of a boundary, one root at a time, as the JSON `tools/generate-layouts.mjs` reads.
#[derive(Default)]
pub struct Boundary {
    types: Types,
    roots: Vec<(Writer, Type)>,
}

impl Boundary {
    pub fn root<T: Layout>(mut self, writer: Writer) -> Self {
        let root = T::describe(&mut self.types);
        self.roots.push((writer, root));
        self
    }

    pub fn json(&self) -> String {
        let types = self.types.named.iter().map(|(name, _, shape)| {
            let shape = match shape.as_ref().expect("a described type has its shape") {
                Shape::Record(fields) => format!("{{\"record\":{}}}", json_fields(fields)),
                Shape::Choice { ids, variants } => {
                    let variants = variants.iter().map(|(name, tag, fields)| {
                        format!("[\"{name}\",{tag},{}]", json_fields(fields))
                    });
                    let ids = ids.map_or("null".into(), |ids| format!("\"{ids}\""));
                    format!("{{\"ids\":{ids},\"choice\":[{}]}}", join(variants))
                }
            };
            format!("\"{name}\":{shape}")
        });
        let roots = self.roots.iter().map(|(writer, root)| {
            let writer = match writer {
                Writer::JavaScript => "put",
                Writer::Core => "get",
            };
            format!("[\"{writer}\",{}]", json_type(root))
        });
        format!(
            "{{\"types\":{{{}}},\"roots\":[{}]}}",
            join(types),
            join(roots)
        )
    }
}

fn join(parts: impl Iterator<Item = String>) -> String {
    parts.collect::<Vec<_>>().join(",")
}

/// Names are Rust identifiers or kebab case, so none needs escaping.
fn json_fields(fields: &Fields) -> String {
    let fields = fields
        .iter()
        .map(|(name, ty)| format!("[\"{name}\",{}]", json_type(ty)));
    format!("[{}]", join(fields))
}

fn json_type(ty: &Type) -> String {
    match ty {
        Type::Number => "\"number\"".into(),
        Type::Index => "\"index\"".into(),
        Type::Integer => "\"integer\"".into(),
        Type::Flag => "\"flag\"".into(),
        Type::Text => "\"text\"".into(),
        Type::List(item) => format!("{{\"list\":{}}}", json_type(item)),
        Type::Array(item, length) => {
            format!("{{\"array\":{},\"length\":{length}}}", json_type(item))
        }
        Type::Option(item) => format!("{{\"option\":{}}}", json_type(item)),
        Type::Optional(item) => format!("{{\"optional\":{}}}", json_type(item)),
        Type::Table(row) => {
            format!(
                "{{\"id\":{},\"value\":{}}}",
                json_type(&row.0),
                json_type(&row.1)
            )
        }
        Type::Named(name) => format!("{{\"named\":\"{name}\"}}"),
    }
}
