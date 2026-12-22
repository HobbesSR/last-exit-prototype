//! `#[derive(Wire)]`: a wire record, table or union from its Rust type, with the bytes it is written as.
//! `rust/room/src/wire.rs` documents the attributes.

use proc_macro2::TokenStream as Tokens;
use quote::{format_ident, quote};
use syn::{Attribute, Data, DeriveInput, Error, Expr, Fields, Ident, LitStr, Result, Type};

use crate::{camel, variant_name};

#[derive(Default)]
struct Options {
    /// Between the words of a table's names.
    separator: Option<char>,
    tag: Option<String>,
    name: Option<String>,
    raw: bool,
    slow: bool,
    envelope: bool,
    key: Option<String>,
    counter: Option<String>,
    grid: Option<Expr>,
}

fn options(attributes: &[Attribute], known: &[&str]) -> Result<Options> {
    let mut found = Options::default();
    for attribute in attributes.iter().filter(|a| a.path().is_ident("wire")) {
        attribute.parse_nested_meta(|meta| {
            let name = meta
                .path
                .get_ident()
                .map(ToString::to_string)
                .unwrap_or_default();
            if !known.contains(&name.as_str()) {
                return Err(meta.error("not a wire option here"));
            }
            let text = || Ok::<_, Error>(Some(meta.value()?.parse::<LitStr>()?.value()));
            match name.as_str() {
                "kebab" => found.separator = Some('-'),
                "snake" => found.separator = Some('_'),
                "raw" => found.raw = true,
                "slow" => found.slow = true,
                "envelope" => found.envelope = true,
                "name" => found.name = text()?,
                "tag" => found.tag = text()?,
                "key" => found.key = text()?,
                "counter" => found.counter = text()?,
                _ => found.grid = Some(meta.value()?.parse()?),
            }
            Ok(())
        })?;
    }
    Ok(found)
}

fn optional<T: quote::ToTokens>(value: Option<T>) -> Tokens {
    match value {
        Some(value) => quote!(Some(#value)),
        None => quote!(None),
    }
}

/// A record's field, its options read.
struct Field<'a> {
    ident: &'a Ident,
    ty: &'a Type,
    options: Options,
}

fn fields(fields: &Fields) -> Result<Vec<Field<'_>>> {
    let known = ["name", "raw", "slow", "envelope", "key", "counter", "grid"];
    let mut read = Vec::new();
    for field in fields {
        let Some(ident) = &field.ident else {
            return Err(Error::new_spanned(field, "Wire needs named fields"));
        };
        let options = options(&field.attrs, &known)?;
        read.push(Field {
            ident,
            ty: &field.ty,
            options,
        });
    }
    Ok(read)
}

/// The field as the schema describes it.
fn described(field: &Field) -> Tokens {
    let Field { ident, ty, options } = field;
    let Options {
        name,
        raw,
        slow,
        envelope,
        key,
        counter,
        grid,
        ..
    } = options;
    let label = name.clone().unwrap_or_else(|| camel(&ident.to_string()));
    let raw = raw.then(|| {
        quote! {
            assert_eq!(ty, crate::wire::Type::Plain("exact"), "{} is raw but not a number", #label);
            let ty = crate::wire::Type::Plain("f64");
        }
    });
    let rounds = grid.is_some().then(|| {
        quote!(assert!(
            matches!(ty, crate::wire::Type::Plain("exact" | "f64")), "{} has a grid but is not a number", #label
        );)
    });
    let (key, counter, grid) = (
        optional(key.as_ref()),
        optional(counter.as_ref()),
        optional(grid.as_ref()),
    );
    quote!({
        let (ty, optional) = <#ty as crate::wire::Wire>::field(schema);
        #raw
        #rounds
        crate::wire::Field {
            name: #label, ty, optional, slow: #slow, envelope: #envelope, key: #key, grid: #grid, counter: #counter,
        }
    })
}

/// A record's five methods' bodies, over its fields as `now` and `was` give them.
struct Record {
    write: Tokens,
    change: Tokens,
    same: Tokens,
    outward: Tokens,
    round: Tokens,
}

/// A name a wire field has, as Rust writes it.
fn snake(name: &str) -> Ident {
    let mut out = String::new();
    for c in name.chars() {
        if c.is_uppercase() {
            out.push('_');
        }
        out.extend(c.to_lowercase());
    }
    format_ident!("{out}")
}

fn record(
    fields: &[Field],
    now: impl Fn(&Ident) -> Tokens,
    was: impl Fn(&Ident) -> Tokens,
) -> Record {
    let (mut presence, mut write, mut compare, mut change) = (vec![], vec![], vec![], vec![]);
    let (mut same, mut outward, mut round) = (vec![], vec![], vec![]);
    for Field { ident, ty, options } in fields {
        let (now, was) = (now(ident), was(ident));
        let wire = quote!(<#ty as crate::wire::Wire>);
        // Outside the datagram form, or when nothing leaves the field out of it.
        let left_out = options.slow || options.envelope;
        let kept = |code: Tokens| {
            if left_out {
                quote!(if !out.fast { #code })
            } else {
                code
            }
        };
        // Each form the field takes, as a datagram's and as any other's.
        let choose = |fast: Tokens, whole: Tokens| quote!(if out.fast { #fast } else { #whole });
        let whole = if options.raw {
            quote!(out.raw(crate::wire::Number::number(#now));)
        } else {
            quote!(#wire::write_field(#now, out);)
        };
        let (written, changed) = if let Some(quantum) = &options.grid {
            let step = quote!(out.grid(crate::wire::Number::number(#now), #quantum););
            let written = choose(step, whole);
            (written.clone(), written)
        } else if let Some(key) = &options.key {
            let key = snake(key);
            let rows = quote!(crate::wire::Rows::rows);
            (
                choose(quote!(crate::wire::write_list(#rows(#now), out);), whole),
                quote!(crate::wire::write_rows_change(#rows(#now), #rows(#was), |row| row.#key.clone(), out);),
            )
        } else if options.raw {
            (whole.clone(), whole)
        } else {
            (whole, quote!(#wire::write_field_change(#now, #was, out);))
        };
        presence.push(kept(
            quote!(if #wire::OPTIONAL { presence.add(#wire::present(#now)); }),
        ));
        write.push(kept(quote!(if #wire::present(#now) { #written })));
        compare.push(kept(quote!(changes.push(crate::bytes::Change::of(
            #wire::present(#was), #wire::present(#now), || #wire::same(#now, #was)
        ));)));
        change.push(kept(quote!(match changes.next() {
            Some(crate::bytes::Change::Added) => { #written }
            Some(crate::bytes::Change::Changed) => { #changed }
            _ => {}
        })));
        same.push(quote!(#wire::same(#now, #was)));
        if let Some(counter) = &options.counter {
            let mut letters = counter.chars();
            let first = letters.next().map(|c| c.to_ascii_uppercase());
            let counter = format_ident!("{}{}", first.unwrap_or('_'), letters.as_str());
            outward.push(quote!(crate::ids::Id::map(#now, ids, crate::ids::Counter::#counter);));
        } else {
            outward.push(quote!(#wire::outward(#now, ids);));
        }
        if let Some(quantum) = &options.grid {
            round.push(quote!(crate::wire::Number::quantize(#now, #quantum);));
        } else if options.key.is_some() {
            round.push(quote!(crate::wire::Rows::round(#now);));
        }
    }
    Record {
        write: quote! {
            let mut presence = crate::bytes::Presence::default();
            #(#presence)*
            presence.write(out);
            #(#write)*
        },
        change: quote! {
            let mut changes = ::std::vec::Vec::new();
            #(#compare)*
            crate::bytes::Change::masks(&changes, out);
            let mut changes = changes.into_iter();
            #(#change)*
        },
        same: quote!(true #(&& #same)*),
        outward: quote!(#(#outward)*),
        round: quote!(#(#round)*),
    }
}

pub fn expand(input: &DeriveInput) -> Result<Tokens> {
    let (name, label) = (&input.ident, input.ident.to_string());
    if !input.generics.params.is_empty() {
        return Err(Error::new_spanned(
            &input.generics,
            "Wire takes no generics",
        ));
    }
    let known: &[&str] = match &input.data {
        Data::Enum(data)
            if data
                .variants
                .iter()
                .all(|v| matches!(v.fields, Fields::Unit)) =>
        {
            &["kebab", "snake"]
        }
        Data::Enum(_) => &["kebab", "snake", "tag"],
        _ => &[],
    };
    let Options { separator, tag, .. } = options(&input.attrs, known)?;
    if let Data::Enum(data) = &input.data {
        for variant in &data.variants {
            options(&variant.attrs, &[])?;
        }
    }
    let wire = quote!(crate::wire::Wire);
    let methods = match &input.data {
        Data::Struct(data) => {
            let fields = fields(&data.fields)?;
            let described = fields.iter().map(described);
            let Record {
                write,
                change,
                same,
                outward: _,
                round: _,
            } = record(&fields, |f| quote!(&self.#f), |f| quote!(&was.#f));
            let Record { outward, round, .. } =
                record(&fields, |f| quote!(&mut self.#f), |f| quote!(&was.#f));
            quote! {
                fn describe(schema: &mut crate::wire::Schema) -> crate::wire::Type {
                    schema.record(#label, ::core::any::type_name::<Self>(), |schema| ::std::vec![#(#described),*])
                }
                fn write(&self, out: &mut crate::bytes::Bytes) { #write }
                fn write_change(&self, was: &Self, out: &mut crate::bytes::Bytes) { #change }
                fn same(&self, was: &Self) -> bool { #same }
                fn outward(&mut self, ids: &crate::ids::WireIds) { #outward }
                fn round(&mut self) { #round }
            }
        }
        Data::Enum(data)
            if data
                .variants
                .iter()
                .all(|v| matches!(v.fields, Fields::Unit)) =>
        {
            let names = data
                .variants
                .iter()
                .map(|v| variant_name(&v.ident.to_string(), separator));
            let numbers = data.variants.iter().enumerate().map(|(i, v)| {
                let (ident, number) = (&v.ident, i as u8);
                quote!(Self::#ident => #number)
            });
            quote! {
                fn describe(schema: &mut crate::wire::Schema) -> crate::wire::Type {
                    schema.table(#label, ::core::any::type_name::<Self>(), ::std::vec![#(#names.into()),*])
                }
                fn write(&self, out: &mut crate::bytes::Bytes) { out.byte(match self { #(#numbers),* }); }
                fn same(&self, was: &Self) -> bool { self == was }
            }
        }
        Data::Enum(data) => {
            let mut variants = Vec::new();
            let (mut write, mut change, mut same) = (vec![], vec![], vec![]);
            let (mut outward, mut round) = (vec![], vec![]);
            for (i, variant) in data.variants.iter().enumerate() {
                let (ident, number) = (&variant.ident, i as u8);
                let named = variant_name(&ident.to_string(), separator);
                let described = match &variant.fields {
                    Fields::Unnamed(inner) if inner.unnamed.len() == 1 => {
                        let ty = &inner.unnamed[0].ty;
                        write.push(quote!(Self::#ident(now) => { out.byte(#number); #wire::write(now, out); }));
                        change.push(quote!((Self::#ident(now), Self::#ident(was)) => {
                            out.byte(#number); #wire::write_change(now, was, out);
                        }));
                        same.push(
                            quote!((Self::#ident(now), Self::#ident(was)) => #wire::same(now, was)),
                        );
                        outward.push(quote!(Self::#ident(now) => #wire::outward(now, ids)));
                        round.push(quote!(Self::#ident(now) => #wire::round(now)));
                        quote!(<#ty as crate::wire::Wire>::describe(schema))
                    }
                    Fields::Named(_) => {
                        let fields = fields(&variant.fields)?;
                        let names: Vec<_> = fields.iter().map(|f| f.ident).collect();
                        let olds: Vec<_> = names
                            .iter()
                            .map(|name| format_ident!("was_{name}"))
                            .collect();
                        let of = record(
                            &fields,
                            |f| quote!(#f),
                            |f| {
                                let was = format_ident!("was_{f}");
                                quote!(#was)
                            },
                        );
                        let Record {
                            write: whole,
                            change: changes,
                            same: alike,
                            outward: mapped,
                            round: rounded,
                        } = of;
                        let both = quote!((Self::#ident { #(#names),* }, Self::#ident { #(#names: #olds),* }));
                        write.push(
                            quote!(Self::#ident { #(#names),* } => { out.byte(#number); #whole }),
                        );
                        change.push(quote!(#both => { out.byte(#number); #changes }));
                        same.push(quote!(#both => #alike));
                        outward.push(quote!(Self::#ident { #(#names),* } => { #mapped }));
                        round.push(quote!(#[allow(unused_variables)] Self::#ident { #(#names),* } => { #rounded }));
                        let record = format!("{label}{ident}");
                        let described = fields.iter().map(described);
                        quote!(schema.record(#record, ::core::any::type_name::<Self>(), |schema| ::std::vec![#(#described),*]))
                    }
                    _ => {
                        return Err(Error::new_spanned(
                            variant,
                            "a union's variant takes one record or named fields",
                        ));
                    }
                };
                variants.push(quote!((#named.into(), #described.record_name())));
            }
            // Another variant's changes are the value whole, which starts with its tag as they do.
            let other = (variants.len() > 1).then(|| quote!(_ => #wire::write(self, out),));
            let differ = (variants.len() > 1).then(|| quote!(_ => false,));
            let tag = tag.unwrap_or_else(|| "kind".into());
            quote! {
                fn describe(schema: &mut crate::wire::Schema) -> crate::wire::Type {
                    crate::wire::Type::Union(#tag, ::std::vec![#(#variants),*])
                }
                fn write(&self, out: &mut crate::bytes::Bytes) { match self { #(#write),* } }
                fn write_change(&self, was: &Self, out: &mut crate::bytes::Bytes) {
                    match (self, was) { #(#change,)* #other }
                }
                fn same(&self, was: &Self) -> bool { match (self, was) { #(#same,)* #differ } }
                fn outward(&mut self, ids: &crate::ids::WireIds) { match self { #(#outward),* } }
                fn round(&mut self) { match self { #(#round),* } }
            }
        }
        Data::Union(_) => return Err(Error::new_spanned(name, "Wire does not take unions")),
    };
    Ok(quote! {
        #[automatically_derived]
        impl crate::wire::Wire for #name { #methods }
    })
}
