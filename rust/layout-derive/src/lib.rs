//! `#[derive(Layout)]` for the records that cross between the core and JavaScript (docs/27.5 stage 1).
//!
//! The Rust declaration is the layout. A struct's words are its fields in declaration order. An enum's are a tag, its
//! variant's position, then that variant's fields. `tools/generate-layouts.mjs` writes the TypeScript half from what
//! `describe` returns, so neither side restates a field.
//!
//! Attributes, all under `#[layout(...)]`:
//! - on a type, `check = path`: a `fn(&Self) -> Option<&'static str>` run after decoding, whose message refuses the value;
//! - on a field, `skip`: not carried. Decoding fills it with `Default::default()`;
//! - on a field, `optional`: its TypeScript key may be left out or null. An `Option` is then `None`, and a number or bool is zero;
//! - on a field, `flatten`: its type's own fields stand in its place in TypeScript, as a content file has them;
//! - on a field, `name = "text"`: its TypeScript name, by default its own in camel case, or its variant's when unnamed;
//! - on an enum, `ids = "FactId"`: TypeScript carries a variant's number in place of its name, from the generated constant
//!   of that name. Enums may share a constant when they agree on every number they both have;
//! - on an enum, `kebab` or `snake`: its variants' TypeScript names are in that case, by default camel case;
//! - on an enum, `value = "id"`: the TypeScript name of each variant's one unnamed field;
//! - on a variant, `tag = 9`: its number, by default its position.
//!
//! A struct of one unnamed field is that field, so an ID type is its number.
//!
//! `wire.rs` holds `#[derive(Wire)]`, the same idea for what a room sends its viewers, and `json.rs` `#[derive(Json)]`, a
//! record's JSON text.

mod json;
mod wire;

use proc_macro::TokenStream;
use proc_macro2::TokenStream as Tokens;
use quote::quote;
use syn::{
    Attribute, Data, DeriveInput, Error, Fields, Ident, LitInt, LitStr, Path, Result,
    parse_macro_input,
};

#[proc_macro_derive(Layout, attributes(layout))]
pub fn derive(input: TokenStream) -> TokenStream {
    let input = parse_macro_input!(input as DeriveInput);
    expand(&input)
        .unwrap_or_else(Error::into_compile_error)
        .into()
}

/// `#[derive(Json)]` for the room crate's JSON (`rust/room/src/json.rs` documents the attributes).
#[proc_macro_derive(Json, attributes(wire))]
pub fn derive_json(input: TokenStream) -> TokenStream {
    let input = parse_macro_input!(input as DeriveInput);
    json::expand(&input)
        .unwrap_or_else(Error::into_compile_error)
        .into()
}

/// `#[derive(Wire)]` for the room crate's wire schema and its bytes (`rust/room/src/wire.rs` documents the attributes).
#[proc_macro_derive(Wire, attributes(wire))]
pub fn derive_wire(input: TokenStream) -> TokenStream {
    let input = parse_macro_input!(input as DeriveInput);
    wire::expand(&input)
        .unwrap_or_else(Error::into_compile_error)
        .into()
}

#[derive(Default)]
struct Options {
    check: Option<Path>,
    skip: bool,
    optional: bool,
    flatten: bool,
    separator: Option<char>,
    name: Option<String>,
    ids: Option<String>,
    value: Option<String>,
    tag: Option<u32>,
}

/// The options in `attributes`, refusing one that means nothing in this position.
fn options(attributes: &[Attribute], known: &[&str]) -> Result<Options> {
    let mut found = Options::default();
    for attribute in attributes.iter().filter(|a| a.path().is_ident("layout")) {
        attribute.parse_nested_meta(|meta| {
            if !known.iter().any(|name| meta.path.is_ident(name)) {
                return Err(meta.error("not a layout option here"));
            }
            if meta.path.is_ident("check") {
                found.check = Some(meta.value()?.parse()?);
            } else if meta.path.is_ident("skip") {
                found.skip = true;
            } else if meta.path.is_ident("optional") {
                found.optional = true;
            } else if meta.path.is_ident("flatten") {
                found.flatten = true;
            } else if meta.path.is_ident("kebab") {
                found.separator = Some('-');
            } else if meta.path.is_ident("snake") {
                found.separator = Some('_');
            } else if meta.path.is_ident("name") {
                found.name = Some(meta.value()?.parse::<LitStr>()?.value());
            } else if meta.path.is_ident("ids") {
                found.ids = Some(meta.value()?.parse::<LitStr>()?.value());
            } else if meta.path.is_ident("value") {
                found.value = Some(meta.value()?.parse::<LitStr>()?.value());
            } else {
                found.tag = Some(meta.value()?.parse::<LitInt>()?.base10_parse()?);
            }
            Ok(())
        })?;
    }
    Ok(found)
}

/// One set of named fields: how to write, read and describe those that are carried.
struct Carried<'a> {
    kept: Vec<&'a Ident>,
    read: Vec<Tokens>,
    describe: Vec<Tokens>,
}

fn carried(fields: &Fields) -> Result<Carried<'_>> {
    let mut out = Carried {
        kept: Vec::new(),
        read: Vec::new(),
        describe: Vec::new(),
    };
    for field in fields {
        let Some(name) = &field.ident else {
            return Err(Error::new_spanned(field, "Layout needs named fields"));
        };
        let Options {
            skip,
            optional,
            flatten,
            name: named,
            ..
        } = options(&field.attrs, &["skip", "optional", "flatten", "name"])?;
        if skip && (optional || flatten || named.is_some())
            || flatten && (optional || named.is_some())
        {
            return Err(Error::new_spanned(
                field,
                "`skip` and `flatten` stand alone",
            ));
        }
        if skip {
            out.read
                .push(quote!(#name: ::core::default::Default::default()));
            continue;
        }
        let ty = &field.ty;
        let label = named.unwrap_or_else(|| camel(&name.to_string()));
        out.kept.push(name);
        out.read
            .push(quote!(#name: <#ty as crate::layout::Layout>::get(r)?));
        out.describe.push(described(ty, &label, optional, flatten));
    }
    Ok(out)
}

/// A field's TypeScript name and type. A flattened field has no name.
fn described(ty: &syn::Type, label: &str, optional: bool, flatten: bool) -> Tokens {
    let label = if flatten { "" } else { label };
    let described = quote!(<#ty as crate::layout::Layout>::describe(types));
    if optional {
        quote!((#label, #described.optional()))
    } else {
        quote!((#label, #described))
    }
}

fn expand(input: &DeriveInput) -> Result<Tokens> {
    if !input.generics.params.is_empty() {
        return Err(Error::new_spanned(
            &input.generics,
            "Layout takes no generics",
        ));
    }
    let (name, label) = (&input.ident, input.ident.to_string());
    let Options {
        check,
        ids,
        separator,
        value: value_name,
        ..
    } = options(&input.attrs, &["check", "ids", "kebab", "snake", "value"])?;
    let (put, get, describe) = match &input.data {
        Data::Struct(data) if matches!(&data.fields, Fields::Unnamed(f) if f.unnamed.len() == 1) => {
            let ty = &data.fields.iter().next().expect("one field").ty;
            (
                quote!(crate::layout::Layout::put(&self.0, w)),
                quote!(Self(<#ty as crate::layout::Layout>::get(r)?)),
                quote!(<#ty as crate::layout::Layout>::describe(types)),
            )
        }
        Data::Struct(data) => {
            let Carried {
                kept,
                read,
                describe,
            } = carried(&data.fields)?;
            (
                quote!(#(crate::layout::Layout::put(&self.#kept, w);)*),
                quote!(Self { #(#read,)* }),
                quote!(types.record::<Self>(#label, |types| ::std::vec![#(#describe),*])),
            )
        }
        Data::Enum(data) => {
            let (mut puts, mut gets, mut describes) = (Vec::new(), Vec::new(), Vec::new());
            for (position, variant) in data.variants.iter().enumerate() {
                let ident = &variant.ident;
                let tag = options(&variant.attrs, &["tag"])?
                    .tag
                    .unwrap_or(position as u32);
                let named = variant_name(&ident.to_string(), separator);
                match &variant.fields {
                    Fields::Unit => {
                        puts.push(quote!(Self::#ident => crate::layout::Layout::put(&#tag, w)));
                        gets.push(quote!(#tag => Self::#ident));
                        describes.push(quote!((#named, #tag, ::std::vec![])));
                    }
                    Fields::Named(_) => {
                        let Carried {
                            kept,
                            read,
                            describe,
                        } = carried(&variant.fields)?;
                        puts.push(quote!(Self::#ident { #(#kept,)* .. } => {
                            crate::layout::Layout::put(&#tag, w);
                            #(crate::layout::Layout::put(#kept, w);)*
                        }));
                        gets.push(quote!(#tag => Self::#ident { #(#read,)* }));
                        describes.push(quote!((#named, #tag, ::std::vec![#(#describe),*])));
                    }
                    Fields::Unnamed(fields) if fields.unnamed.len() == 1 => {
                        let ty = &fields.unnamed[0].ty;
                        let Options { name, flatten, .. } =
                            options(&fields.unnamed[0].attrs, &["name", "flatten"])?;
                        if flatten && name.is_some() {
                            return Err(Error::new_spanned(fields, "`flatten` stands alone"));
                        }
                        let field = name
                            .or_else(|| value_name.clone())
                            .unwrap_or_else(|| variant_name(&ident.to_string(), None));
                        puts.push(quote!(Self::#ident(value) => {
                            crate::layout::Layout::put(&#tag, w);
                            crate::layout::Layout::put(value, w);
                        }));
                        gets.push(
                            quote!(#tag => Self::#ident(<#ty as crate::layout::Layout>::get(r)?)),
                        );
                        let value = described(ty, &field, false, flatten);
                        describes.push(quote!((#named, #tag, ::std::vec![#value])));
                    }
                    Fields::Unnamed(fields) => {
                        return Err(Error::new_spanned(
                            fields,
                            "a Layout variant takes one value or named fields",
                        ));
                    }
                }
            }
            let ids = match ids {
                Some(ids) => quote!(Some(#ids)),
                None => quote!(None),
            };
            (
                quote!(match self { #(#puts,)* }),
                quote!(match r.tag()? { #(#gets,)* _ => return r.refuse_tag() }),
                quote!(types.choice::<Self>(#label, #ids, |types| ::std::vec![#(#describes),*])),
            )
        }
        Data::Union(_) => return Err(Error::new_spanned(name, "Layout does not take unions")),
    };
    let get = match check {
        Some(check) => quote!({
            let value = #get;
            match #check(&value) {
                Some(why) => r.fail(why),
                None => Ok(value),
            }
        }),
        None => quote!(Ok(#get)),
    };
    Ok(quote! {
        #[automatically_derived]
        impl crate::layout::Layout for #name {
            fn put(&self, w: &mut ::std::vec::Vec<f64>) { #put }
            fn get(r: &mut crate::layout::Reader) -> crate::layout::Result<Self> { #get }
            #[allow(unused_variables)]
            fn describe(types: &mut crate::layout::Types) -> crate::layout::Type { #describe }
        }
    })
}

/// `max_force` to `maxForce`.
fn camel(name: &str) -> String {
    let mut out = String::new();
    let mut upper = false;
    for c in name.trim_start_matches("r#").chars() {
        match c {
            '_' => upper = true,
            c if upper => {
                out.extend(c.to_uppercase());
                upper = false;
            }
            c => out.push(c),
        }
    }
    out
}

/// `ShotFired` to `shotFired`, or in lower case with its words apart, as in `shot-fired`.
fn variant_name(name: &str, separator: Option<char>) -> String {
    let mut out = String::new();
    for (i, c) in name.chars().enumerate() {
        if i > 0 && c.is_uppercase() {
            out.extend(separator);
        }
        if i == 0 || separator.is_some() {
            out.extend(c.to_lowercase());
        } else {
            out.push(c);
        }
    }
    out
}
