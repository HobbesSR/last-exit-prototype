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
//! - `slow`: left out, for the reliable stream. That stream's own list is `SLOW_LAYERS` in `server/room-views.js` and the
//!   `slow` message's record, so a new slow field goes there too;
//! - `envelope`: left out, since the message carries it beside the record;
//! - `key = "id"`: a list whose entries are matched by that field, so a delta carries only those that changed;
//! - `grid = QUANTUM`, on a listed record's field: rounded to a multiple of that quantum.
//!
//! One record has a fast form, since `FAST_QUANTA` and `SLOW_FIELDS` name its lists alone.
//!
//! `name = "self"` gives a field a name that is not its own in camel case. `counter = "item"` names the match-wide counter an ID comes from, so the projection sends its keyed form
//! (`shared/simulation/wire-ids.ts`).

use std::collections::BTreeMap;
use std::fmt::Write;
use std::marker::PhantomData;
use std::rc::Rc;

pub use last_exit_layout_derive::Wire;

pub trait Wire {
    fn describe(schema: &mut Schema) -> Type;
    /// The type as a record's field, and whether the field may be absent.
    fn field(schema: &mut Schema) -> (Type, bool) {
        (Self::describe(schema), false)
    }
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
}

impl Schema {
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
        format!(
            "{{\"enums\":{{{}}},\"records\":{{{}}},\"messages\":{{{}}},\"quanta\":{{{}}},\"slow\":[{}]}}",
            join(enums),
            join(records),
            join(messages),
            join(quanta),
            join(slow)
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
    ($($ty:ty => $name:literal),*) => {$(
        impl Wire for $ty {
            fn describe(_: &mut Schema) -> Type {
                Type::Plain($name)
            }
        }
    )*};
}
plain!(u32 => "uint", i32 => "sint", f64 => "exact", bool => "bool", String => "str");

impl<T: Wire> Wire for Option<T> {
    fn describe(schema: &mut Schema) -> Type {
        Type::Nullable(Box::new(T::describe(schema)))
    }
    fn field(schema: &mut Schema) -> (Type, bool) {
        (T::describe(schema), true)
    }
}

impl<T: Wire> Wire for Rc<T> {
    fn describe(schema: &mut Schema) -> Type {
        T::describe(schema)
    }
}

impl<T: Wire> Wire for Vec<T> {
    fn describe(schema: &mut Schema) -> Type {
        Type::List(Box::new(T::describe(schema)))
    }
}

/// A list sent whole or as changes against a keyframe.
pub struct Layer<T>(PhantomData<T>);

impl<T: Wire> Wire for Layer<T> {
    fn describe(schema: &mut Schema) -> Type {
        Type::Layer(Box::new(T::describe(schema)))
    }
}

/// A `V` for each kind of the enum `K` that has one.
pub struct PerKind<K, V>(PhantomData<(K, V)>);

impl<K: Wire, V: Wire> Wire for PerKind<K, V> {
    fn describe(schema: &mut Schema) -> Type {
        let Type::Enum(kinds) = K::describe(schema) else {
            panic!("PerKind needs an enum without fields")
        };
        Type::PerKind(kinds, Box::new(V::describe(schema)))
    }
}

/// A value sent whole, or as its changes against one the reader holds.
pub struct Delta<T>(PhantomData<T>);

impl<T: Wire> Wire for Delta<T> {
    fn describe(schema: &mut Schema) -> Type {
        Type::Delta(Box::new(T::describe(schema)))
    }
}

/// A record's form in datagrams (the module documentation).
pub struct Fast<T>(PhantomData<T>);

impl<T: Wire> Wire for Fast<T> {
    fn describe(schema: &mut Schema) -> Type {
        let record = T::describe(schema).record_name();
        schema.fast(&record)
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

    #[derive(Wire)]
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
                 \"quanta\":{{\"entries\":{{\"maxX\":0.25}}}},\"slow\":[\"items\"]}}"
            )
        );
    }

    #[derive(Wire)]
    #[allow(dead_code)]
    struct Misnamed {
        #[wire(key = "nobody")]
        entries: Vec<Entry>,
    }

    #[test]
    #[should_panic(expected = "Entry.maxX has a grid, but no keyed list holds Entry")]
    fn a_grid_nothing_rounds_by_is_refused() {
        let mut schema = Schema::default();
        schema.message::<Entry>("state", 1);
        schema.json();
    }

    #[test]
    #[should_panic(expected = "Entry has no field nobody")]
    fn a_list_is_keyed_by_a_field_its_record_has() {
        Schema::default().message::<Fast<Misnamed>>("fast", 1);
    }
}
