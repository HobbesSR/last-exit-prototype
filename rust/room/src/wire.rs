//! How a Rust type describes itself as a type of the descriptor codec (`shared/wire-codec.ts`, docs/24.1).
//!
//! `#[derive(Wire)]` makes a struct a record of its fields in order, an enum without fields a table of names, and an enum
//! with them a union told apart by a tag field. The plain types are:
//! - `u32`: `uint`. `i32`: `sint`. `bool`, `String`;
//! - `f64`: `exact`, or eight bytes always with `#[wire(raw)]`, for a value that is rarely short;
//! - `Option<T>`: a field that may be absent, or a nullable entry of a list;
//! - `Vec<T>`: a list. [`Layer`]: a list sent as changes against a keyframe (`shared/frame-layers.ts`);
//! - [`PerKind`]: a value for each of an enum's kinds.
//!
//! [`Fast`] is a record's form in datagrams, from the same declaration. The attributes that decide it are on the fields:
//! - `slow`: left out, for the reliable stream. That stream's own list is the `slow` message's record, so a new slow field goes
//!   there too;
//! - `envelope`: left out, since the message carries it beside the record;
//! - `key = "id"`: a list whose entries are matched by that field, so a delta carries only those that changed;
//! - `grid = QUANTUM`, on a listed record's field: rounded to a multiple of that quantum.
//!
//! One record has a fast form, since `FAST_QUANTA` and `SLOW_FIELDS` name its lists alone.
//!
//! The derive also writes the bytes: a value whole or its changes, with its IDs mapped and its grid fields rounded before.
//!
//! `name = "self"` gives a field a name that is not its own in camel case. `counter = "item"` names the match-wide counter an ID comes from, so the projection sends its keyed form
//! (`shared/simulation/wire-ids.ts`).

use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write;
use std::rc::Rc;

use crate::bytes::{Bytes, quantize};
use crate::ids::WireIds;
use crate::json::{Json, key, object};

pub use last_exit_layout_derive::Wire;

pub trait Wire {
    /// Whether a record may leave the field out.
    const OPTIONAL: bool = false;
    fn describe(schema: &mut Schema) -> Type;
    /// The type as a record's field, and whether the field may be absent.
    fn field(schema: &mut Schema) -> (Type, bool) {
        (Self::describe(schema), false)
    }
    fn write(&self, out: &mut Bytes);
    /// The changes from a value the reader holds; the value whole, for a type without a form for them.
    fn write_change(&self, _was: &Self, out: &mut Bytes) {
        self.write(out);
    }
    /// Whether a record's field holds a value, and the forms of one that does.
    fn present(&self) -> bool {
        true
    }
    fn write_field(&self, out: &mut Bytes) {
        self.write(out);
    }
    fn write_field_change(&self, was: &Self, out: &mut Bytes) {
        self.write_change(was, out);
    }
    /// Whether the two would be written alike.
    fn same(&self, was: &Self) -> bool;
    /// Replaces the IDs of counters with their outward forms.
    fn outward(&mut self, _ids: &WireIds) {}
    /// Rounds what the datagram form rounds: a listed record's grid fields, and a record's keyed lists.
    fn round(&mut self) {}
}

#[derive(Clone, Debug, PartialEq)]
pub enum Type {
    Plain(&'static str),
    Grid(f64),
    /// A table of names, by its enum.
    Enum(&'static str),
    Record(String),
    List(Box<Type>),
    Keyed(String, &'static str),
    Nullable(Box<Type>),
    Layer(Box<Type>),
    Delta(Box<Type>),
    PerKind(&'static str, Box<Type>),
    Union(&'static str, Vec<(String, String)>),
}

/// A record's field, as the derive declares it.
#[derive(Clone, Debug)]
pub struct Field {
    pub name: &'static str,
    pub ty: Type,
    pub optional: bool,
    pub slow: bool,
    pub envelope: bool,
    pub key: Option<&'static str>,
    pub grid: Option<f64>,
    pub counter: Option<&'static str>,
}

#[derive(Default)]
pub struct Schema {
    enums: BTreeMap<&'static str, Vec<String>>,
    records: BTreeMap<String, Vec<Field>>,
    /// The Rust type each declared record or table came from, since two may not share a name.
    declared: BTreeMap<String, &'static str>,
    /// The record with a fast form.
    fast: Option<String>,
    messages: Vec<(&'static str, u32, String)>,
    /// Each fast list's rounded fields, and the fields left to the reliable stream.
    quanta: BTreeMap<&'static str, Vec<(&'static str, f64)>>,
    slow: Vec<&'static str>,
    /// Numbers a client must know besides.
    constants: Vec<(&'static str, u32)>,
}

impl Schema {
    pub fn constant(&mut self, name: &'static str, value: u32) {
        self.constants.push((name, value));
    }

    pub fn message<T: Wire>(&mut self, name: &'static str, id: u32) {
        let Type::Record(record) = T::describe(self) else {
            panic!("message {name} is not a record")
        };
        self.messages.push((name, id, record));
    }

    fn declare(&mut self, name: &str, from: &'static str) {
        let first = *self.declared.entry(name.into()).or_insert(from);
        assert_eq!(first, from, "two types are named {name}");
    }

    pub fn table(&mut self, name: &'static str, from: &'static str, values: Vec<String>) -> Type {
        self.declare(name, from);
        self.enums.insert(name, values);
        Type::Enum(name)
    }

    pub fn record(
        &mut self,
        name: &str,
        from: &'static str,
        fields: impl FnOnce(&mut Self) -> Vec<Field>,
    ) -> Type {
        self.declare(name, from);
        if !self.records.contains_key(name) {
            let fields = fields(self);
            self.records.insert(name.into(), fields);
        }
        Type::Record(name.into())
    }

    /// The fast form of a described record.
    fn fast(&mut self, whole: &str) -> Type {
        let name = format!("Fast{whole}");
        if let Some(first) = &self.fast {
            assert_eq!(first, whole, "two records have a fast form");
            return Type::Record(name);
        }
        self.fast = Some(whole.into());
        let mut kept = Vec::new();
        for mut field in self.records[whole].clone() {
            if field.slow {
                self.slow.push(field.name);
            }
            if field.slow || field.envelope {
                continue;
            }
            if let Some(key) = field.key {
                field.ty = self.keyed(&field, key);
            }
            field.counter = None;
            kept.push(field);
        }
        self.records.insert(name.clone(), kept);
        Type::Record(name)
    }

    /// A keyed list's type, over its record's rounded form when that has one.
    fn keyed(&mut self, list: &Field, key: &'static str) -> Type {
        let record = match &list.ty {
            Type::List(item) | Type::Layer(item) => match &**item {
                Type::Record(record) => record.clone(),
                other => panic!("keyed list {} holds {other:?}", list.name),
            },
            other => panic!("keyed field {} is {other:?}", list.name),
        };
        let fields = &self.records[&record];
        assert!(
            fields.iter().any(|f| f.name == key),
            "{record} has no field {key}"
        );
        let quanta: Vec<_> = fields
            .iter()
            .filter_map(|f| Some((f.name, f.grid?)))
            .collect();
        if quanta.is_empty() {
            return Type::Keyed(record, key);
        }
        let rounded = fields
            .iter()
            .map(|f| Field {
                ty: f.grid.map_or_else(|| f.ty.clone(), Type::Grid),
                // The declared record names it.
                counter: None,
                ..f.clone()
            })
            .collect();
        let name = format!("Fast{record}");
        self.quanta.insert(list.name, quanta);
        self.records.insert(name.clone(), rounded);
        Type::Keyed(name, key)
    }

    /// What `tools/generate-wire.mjs` reads.
    pub fn json(&self) -> String {
        for (name, fields) in &self.records {
            let fast = self.fast.as_ref() == Some(name) || !self.declared.contains_key(name);
            for f in fields {
                let split = f.slow || f.envelope || f.key.is_some();
                assert!(
                    fast || !split,
                    "{name}.{} is split, but {name} has no fast form",
                    f.name
                );
                let rounded = self.records.contains_key(&format!("Fast{name}"));
                assert!(
                    f.grid.is_none() || rounded || !self.declared.contains_key(name),
                    "{name}.{} has a grid, but no keyed list holds {name}",
                    f.name
                );
            }
        }
        let enums = self.enums.iter().map(|(name, values)| {
            format!(
                "\"{name}\":[{}]",
                join(values.iter().map(|v| format!("\"{v}\"")))
            )
        });
        let records = self.records.iter().map(|(name, fields)| {
            let fields = fields.iter().map(|f| {
                let mut out = format!("{{\"name\":\"{}\",\"type\":{}", f.name, f.ty.json());
                if f.optional {
                    out.push_str(",\"optional\":true");
                }
                if let Some(counter) = f.counter {
                    write!(out, ",\"counter\":\"{counter}\"").expect("a string takes any text");
                }
                out + "}"
            });
            format!("\"{name}\":[{}]", join(fields))
        });
        let messages = self.messages.iter().map(|(name, id, record)| {
            format!("\"{name}\":{{\"id\":{id},\"record\":\"{record}\"}}")
        });
        let quanta = self.quanta.iter().map(|(list, fields)| {
            format!(
                "\"{list}\":{{{}}}",
                join(fields.iter().map(|(name, q)| format!("\"{name}\":{q:?}")))
            )
        });
        let slow = self.slow.iter().map(|name| format!("\"{name}\""));
        let constants = self
            .constants
            .iter()
            .map(|(name, value)| format!("\"{name}\":{value}"));
        format!(
            "{{\"enums\":{{{}}},\"records\":{{{}}},\"messages\":{{{}}},\"quanta\":{{{}}},\"slow\":[{}],\"constants\":{{{}}}}}",
            join(enums),
            join(records),
            join(messages),
            join(quanta),
            join(slow),
            join(constants)
        )
    }
}

impl Type {
    fn json(&self) -> String {
        match self {
            Type::Plain(name) => format!("\"{name}\""),
            Type::Record(name) => format!("\"{name}\""),
            Type::Grid(quantum) => format!("{{\"grid\":{quantum:?}}}"),
            Type::Enum(name) => format!("{{\"enum\":\"{name}\"}}"),
            Type::List(item) => format!("{{\"list\":{}}}", item.json()),
            Type::Keyed(record, key) => format!("{{\"list\":\"{record}\",\"key\":\"{key}\"}}"),
            Type::Nullable(item) => format!("{{\"nullable\":{}}}", item.json()),
            Type::Layer(item) => format!("{{\"layer\":{}}}", item.json()),
            Type::Delta(item) => format!("{{\"delta\":{}}}", item.json()),
            Type::PerKind(kinds, value) => {
                format!("{{\"enumMap\":[\"{kinds}\",{}]}}", value.json())
            }
            Type::Union(tag, variants) => format!(
                "{{\"union\":\"{tag}\",\"variants\":{{{}}}}}",
                join(
                    variants
                        .iter()
                        .map(|(name, record)| format!("\"{name}\":\"{record}\""))
                )
            ),
        }
    }

    /// The record a union's variant holds.
    pub fn record_name(self) -> String {
        match self {
            Type::Record(name) => name,
            other => panic!("a union's variant holds {other:?}, not a record"),
        }
    }
}

fn join(parts: impl Iterator<Item = String>) -> String {
    parts.collect::<Vec<_>>().join(",")
}

macro_rules! plain {
    ($($ty:ty => $name:literal, |$out:ident, $value:ident| $write:expr;)*) => {$(
        impl Wire for $ty {
            fn describe(_: &mut Schema) -> Type {
                Type::Plain($name)
            }
            fn write(&self, $out: &mut Bytes) {
                let $value = self;
                $write;
            }
            fn same(&self, was: &Self) -> bool {
                self == was
            }
        }
    )*};
}
plain! {
    u32 => "uint", |out, value| out.uint((*value).into());
    i32 => "sint", |out, value| out.sint((*value).into());
    f64 => "exact", |out, value| out.exact(*value);
    bool => "bool", |out, value| out.byte((*value).into());
    String => "str", |out, value| out.string(value);
}

impl<T: Wire> Wire for Option<T> {
    const OPTIONAL: bool = true;
    fn describe(schema: &mut Schema) -> Type {
        Type::Nullable(Box::new(T::describe(schema)))
    }
    fn field(schema: &mut Schema) -> (Type, bool) {
        (T::describe(schema), true)
    }
    fn present(&self) -> bool {
        self.is_some()
    }
    fn write(&self, out: &mut Bytes) {
        out.byte(self.is_some().into());
        self.write_field(out);
    }
    fn write_field(&self, out: &mut Bytes) {
        if let Some(value) = self {
            value.write(out);
        }
    }
    fn write_field_change(&self, was: &Self, out: &mut Bytes) {
        if let (Some(value), Some(was)) = (self, was) {
            value.write_change(was, out);
        }
    }
    fn same(&self, was: &Self) -> bool {
        match (self, was) {
            (Some(value), Some(was)) => value.same(was),
            (None, None) => true,
            _ => false,
        }
    }
    fn outward(&mut self, ids: &WireIds) {
        if let Some(value) = self {
            value.outward(ids);
        }
    }
}

/// A record shared as it was made: its IDs are outward already, and nothing in it rounds.
impl<T: Wire> Wire for Rc<T> {
    fn describe(schema: &mut Schema) -> Type {
        T::describe(schema)
    }
    fn write(&self, out: &mut Bytes) {
        T::write(self, out);
    }
    fn write_change(&self, was: &Self, out: &mut Bytes) {
        T::write_change(self, was, out);
    }
    fn same(&self, was: &Self) -> bool {
        Rc::ptr_eq(self, was) || T::same(self, was)
    }
}

impl<T: Wire> Wire for Vec<T> {
    fn describe(schema: &mut Schema) -> Type {
        Type::List(Box::new(T::describe(schema)))
    }
    fn write(&self, out: &mut Bytes) {
        write_list(self, out);
    }
    fn same(&self, was: &Self) -> bool {
        same_list(self, was)
    }
    fn outward(&mut self, ids: &WireIds) {
        for item in self {
            item.outward(ids);
        }
    }
}

pub fn write_list<T: Wire>(list: &[T], out: &mut Bytes) {
    out.count(list.len());
    for item in list {
        item.write(out);
    }
}

fn same_list<T: Wire>(list: &[T], was: &[T]) -> bool {
    list.len() == was.len() && list.iter().zip(was).all(|(now, was)| now.same(was))
}

/// A field that holds a keyed list.
pub trait Rows {
    type Row: Wire;
    fn rows(&self) -> &[Self::Row];
    fn round(&mut self);
}

impl<T: Wire> Rows for Vec<T> {
    type Row = T;
    fn rows(&self) -> &[T] {
        self
    }
    fn round(&mut self) {
        for row in self {
            Wire::round(row);
        }
    }
}

/// Only a whole list has rows, which are shared and so never round.
impl<T: Wire> Rows for Layer<T> {
    type Row = T;
    fn rows(&self) -> &[T] {
        match self {
            Self::Plain(list) => list,
            Self::Keyed(_) => panic!("a layer's changes are not a keyed list"),
        }
    }
    fn round(&mut self) {}
}

impl<R: Rows> Rows for Option<R> {
    type Row = R::Row;
    fn rows(&self) -> &[R::Row] {
        self.as_ref().map_or(&[], Rows::rows)
    }
    fn round(&mut self) {
        if let Some(rows) = self {
            rows.round();
        }
    }
}

/// A keyed list's changes: what is added, changed and dropped, then the order when the reader would not rebuild it (the
/// baseline's order, with additions after).
pub fn write_rows_change<T: Wire, K: Ord + Wire>(
    list: &[T],
    was: &[T],
    key: impl Fn(&T) -> K,
    out: &mut Bytes,
) {
    let baseline: BTreeMap<K, &T> = was.iter().map(|row| (key(row), row)).collect();
    let keys: Vec<K> = list.iter().map(&key).collect();
    let present: BTreeSet<&K> = keys.iter().collect();
    assert_eq!(present.len(), keys.len(), "two rows have one key");
    let (mut added, mut changed) = (Vec::new(), Vec::new());
    for (row, key) in list.iter().zip(&keys) {
        match baseline.get(key) {
            None => added.push(row),
            Some(was) if !row.same(was) => changed.push((key, row, *was)),
            Some(_) => {}
        }
    }
    let was: Vec<K> = was.iter().map(&key).collect();
    let (kept, dropped): (Vec<&K>, Vec<&K>) = was.iter().partition(|key| present.contains(key));
    let ordered = kept.iter().zip(&keys).all(|(kept, now)| *kept == now);
    let lengths = [added.len(), changed.len(), dropped.len()];
    let mut flags = u8::from(!ordered) << 3;
    for (i, length) in lengths.iter().enumerate() {
        flags |= u8::from(*length > 0) << i;
    }
    out.byte(flags);
    if !added.is_empty() {
        out.count(added.len());
        added.iter().for_each(|row| row.write(out));
    }
    if !changed.is_empty() {
        out.count(changed.len());
        for (key, row, was) in changed {
            key.write(out);
            row.write_change(was, out);
        }
    }
    if !dropped.is_empty() {
        out.count(dropped.len());
        dropped.iter().for_each(|key| key.write(out));
    }
    if !ordered {
        write_list(&keys, out);
    }
}

/// A number a field holds, or may, for the forms its attributes choose.
pub trait Number {
    fn number(&self) -> f64;
    fn quantize(&mut self, quantum: f64);
}

impl Number for f64 {
    fn number(&self) -> f64 {
        *self
    }
    fn quantize(&mut self, quantum: f64) {
        *self = quantize(*self, quantum);
    }
}

impl Number for Option<f64> {
    fn number(&self) -> f64 {
        self.expect("a field is written only when it is present")
    }
    fn quantize(&mut self, quantum: f64) {
        if let Some(value) = self {
            value.quantize(quantum);
        }
    }
}

/// A list sent whole, or as changes against a keyframe. A viewer of a frame shares its list with the frame's others.
#[derive(Clone)]
pub enum Layer<T> {
    Plain(Rc<Vec<T>>),
    Keyed(Keyed<T>),
}

/// The changes since keyframe `k`, with the keyframe itself for a session that lacks it.
#[derive(Clone)]
pub struct Keyed<T> {
    pub k: u32,
    pub all: Option<Rc<Vec<T>>>,
    pub set: Vec<T>,
    pub drop: Vec<u32>,
}

impl<T> Default for Layer<T> {
    fn default() -> Self {
        Self::Plain(Rc::default())
    }
}

impl<T: Wire> Wire for Layer<T> {
    fn describe(schema: &mut Schema) -> Type {
        Type::Layer(Box::new(T::describe(schema)))
    }
    fn write(&self, out: &mut Bytes) {
        let Keyed { k, all, set, drop } = match self {
            Self::Plain(list) => {
                out.byte(0);
                return write_list(list, out);
            }
            Self::Keyed(keyed) => keyed,
        };
        let held = [all.is_some(), !set.is_empty(), !drop.is_empty()];
        out.byte(1 | u8::from(held[0]) << 1 | u8::from(held[1]) << 2 | u8::from(held[2]) << 3);
        k.write(out);
        if let Some(all) = all {
            write_list(all, out);
        }
        if held[1] {
            write_list(set, out);
        }
        if held[2] {
            write_list(drop, out);
        }
    }
    fn same(&self, was: &Self) -> bool {
        match (self, was) {
            (Self::Plain(now), Self::Plain(was)) => Rc::ptr_eq(now, was) || same_list(now, was),
            (Self::Keyed(now), Self::Keyed(was)) => {
                now.k == was.k
                    && now.drop == was.drop
                    && now.all.is_some() == was.all.is_some()
                    && same_list(&now.set, &was.set)
            }
            _ => false,
        }
    }
}

impl<T: Json> Json for Layer<T> {
    fn json(&self, out: &mut String) {
        match self {
            Self::Plain(list) => list.json(out),
            Self::Keyed(Keyed { k, all, set, drop }) => object(out, |out| {
                key(out, "k");
                k.json(out);
                if let Some(all) = all {
                    key(out, "all");
                    all.json(out);
                }
                if !set.is_empty() {
                    key(out, "set");
                    set.json(out);
                }
                if !drop.is_empty() {
                    key(out, "drop");
                    drop.json(out);
                }
            }),
        }
    }
}

/// A `V` for each kind of the enum `K` that has one.
#[derive(Clone)]
pub struct PerKind<K, V>(pub Vec<(K, V)>);

impl<K: Wire, V: Wire> Wire for PerKind<K, V> {
    fn describe(schema: &mut Schema) -> Type {
        let Type::Enum(kinds) = K::describe(schema) else {
            panic!("PerKind needs an enum without fields")
        };
        Type::PerKind(kinds, Box::new(V::describe(schema)))
    }
    fn write(&self, out: &mut Bytes) {
        out.count(self.0.len());
        for (kind, value) in &self.0 {
            kind.write(out);
            value.write(out);
        }
    }
    fn same(&self, was: &Self) -> bool {
        self.0.len() == was.0.len()
            && (self.0.iter().zip(&was.0))
                .all(|(now, was)| now.0.same(&was.0) && now.1.same(&was.1))
    }
}

impl<K: Json, V: Json> Json for PerKind<K, V> {
    fn json(&self, out: &mut String) {
        object(out, |out| {
            for (i, (kind, value)) in self.0.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                kind.json(out);
                out.push(':');
                value.json(out);
            }
        });
    }
}

/// A value sent whole, or as its changes against one the reader holds.
pub enum Delta<T> {
    Whole(Rc<T>),
    Against { id: u32, was: Rc<T>, now: Rc<T> },
}

impl<T: Wire> Wire for Delta<T> {
    fn describe(schema: &mut Schema) -> Type {
        Type::Delta(Box::new(T::describe(schema)))
    }
    fn write(&self, out: &mut Bytes) {
        match self {
            Self::Whole(value) => {
                out.byte(0);
                value.write(out);
            }
            Self::Against { id, was, now } => {
                out.byte(1);
                id.write(out);
                now.write_change(was, out);
            }
        }
    }
    fn same(&self, _: &Self) -> bool {
        unreachable!("a delta holds no delta")
    }
}

/// A record's form in datagrams (the module documentation).
pub struct Fast<T>(pub T);

impl<T: Wire> Wire for Fast<T> {
    fn describe(schema: &mut Schema) -> Type {
        let record = T::describe(schema).record_name();
        schema.fast(&record)
    }
    fn write(&self, out: &mut Bytes) {
        out.fast = true;
        self.0.write(out);
        out.fast = false;
    }
    fn write_change(&self, was: &Self, out: &mut Bytes) {
        out.fast = true;
        self.0.write_change(&was.0, out);
        out.fast = false;
    }
    fn same(&self, was: &Self) -> bool {
        self.0.same(&was.0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Wire)]
    #[allow(dead_code)]
    struct Whole {
        tick: u32,
        #[wire(slow)]
        items: Layer<Entry>,
        #[wire(key = "id")]
        entries: Vec<Entry>,
        #[wire(envelope)]
        revision: u32,
    }

    #[derive(Wire)]
    #[allow(dead_code)]
    struct Entry {
        #[wire(counter = "item")]
        id: u32,
        #[wire(grid = 0.25)]
        max_x: f64,
        #[wire(raw)]
        heading: Option<f64>,
        slots: Vec<Option<Kind>>,
    }

    #[derive(PartialEq, Wire)]
    #[wire(snake)]
    #[allow(dead_code)]
    enum Kind {
        One,
        TwoWords,
    }

    #[test]
    fn a_records_fast_form_follows_from_its_declaration() {
        let mut schema = Schema::default();
        schema.message::<Fast<Whole>>("fast", 2);
        let entry = "{\"name\":\"heading\",\"type\":\"f64\",\"optional\":true},\
            {\"name\":\"slots\",\"type\":{\"list\":{\"nullable\":{\"enum\":\"Kind\"}}}}]";
        let id = "{\"name\":\"id\",\"type\":\"uint\",\"counter\":\"item\"}";
        let tick = "{\"name\":\"tick\",\"type\":\"uint\"}";
        assert_eq!(
            schema.json(),
            format!(
                "{{\"enums\":{{\"Kind\":[\"one\",\"two_words\"]}},\"records\":{{\
                 \"Entry\":[{id},{{\"name\":\"maxX\",\"type\":\"exact\"}},{entry},\
                 \"FastEntry\":[{{\"name\":\"id\",\"type\":\"uint\"}},{{\"name\":\"maxX\",\"type\":{{\"grid\":0.25}}}},{entry},\
                 \"FastWhole\":[{tick},{{\"name\":\"entries\",\"type\":{{\"list\":\"FastEntry\",\"key\":\"id\"}}}}],\
                 \"Whole\":[{tick},{{\"name\":\"items\",\"type\":{{\"layer\":\"Entry\"}}}},\
                 {{\"name\":\"entries\",\"type\":{{\"list\":\"Entry\"}}}},{{\"name\":\"revision\",\"type\":\"uint\"}}]}},\
                 \"messages\":{{\"fast\":{{\"id\":2,\"record\":\"FastWhole\"}}}},\
                 \"quanta\":{{\"entries\":{{\"maxX\":0.25}}}},\"slow\":[\"items\"],\"constants\":{{}}}}"
            )
        );
    }

    #[test]
    #[should_panic(expected = "Entry.maxX has a grid, but no keyed list holds Entry")]
    fn a_grid_nothing_rounds_by_is_refused() {
        let mut schema = Schema::default();
        schema.message::<Entry>("state", 1);
        schema.json();
    }
}
