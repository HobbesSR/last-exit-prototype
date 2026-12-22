//! `#[derive(Wire)]`: a wire record, table or union from its Rust type. `rust/room/src/wire.rs` documents the attributes.

use proc_macro2::TokenStream as Tokens;
use quote::quote;
use syn::{Attribute, Data, DeriveInput, Error, Expr, Fields, LitStr, Result};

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

fn fields(fields: &Fields) -> Result<Vec<Tokens>> {
    let describe = |field: &syn::Field| {
        let Some(name) = &field.ident else {
            return Err(Error::new_spanned(field, "Wire needs named fields"));
        };
        let known = ["name", "raw", "slow", "envelope", "key", "counter", "grid"];
        let Options {
            name: named,
            raw,
            slow,
            envelope,
            key,
            counter,
            grid,
            ..
        } = options(&field.attrs, &known)?;
        let (label, ty) = (named.unwrap_or_else(|| camel(&name.to_string())), &field.ty);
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
        let (key, counter, grid) = (optional(key), optional(counter), optional(grid));
        Ok(quote!({
            let (ty, optional) = <#ty as crate::wire::Wire>::field(schema);
            #raw
            #rounds
            crate::wire::Field {
                name: #label, ty, optional, slow: #slow, envelope: #envelope, key: #key, grid: #grid, counter: #counter,
            }
        }))
    };
    fields.iter().map(describe).collect()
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
    let describe = match &input.data {
        Data::Struct(data) => {
            let fields = fields(&data.fields)?;
            quote!(schema.record(#label, ::core::any::type_name::<Self>(), |schema| ::std::vec![#(#fields),*]))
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
            quote!(schema.table(#label, ::core::any::type_name::<Self>(), ::std::vec![#(#names.into()),*]))
        }
        Data::Enum(data) => {
            let mut variants = Vec::new();
            for variant in &data.variants {
                let named = variant_name(&variant.ident.to_string(), separator);
                let record = match &variant.fields {
                    Fields::Unnamed(inner) if inner.unnamed.len() == 1 => {
                        let ty = &inner.unnamed[0].ty;
                        quote!(<#ty as crate::wire::Wire>::describe(schema))
                    }
                    Fields::Named(_) => {
                        let (record, fields) = (
                            format!("{label}{}", variant.ident),
                            fields(&variant.fields)?,
                        );
                        quote!(schema.record(#record, ::core::any::type_name::<Self>(), |schema| ::std::vec![#(#fields),*]))
                    }
                    _ => {
                        return Err(Error::new_spanned(
                            variant,
                            "a union's variant takes one record or named fields",
                        ));
                    }
                };
                variants.push(quote!((#named.into(), #record.record_name())));
            }
            let tag = tag.unwrap_or_else(|| "kind".into());
            quote!(crate::wire::Type::Union(#tag, ::std::vec![#(#variants),*]))
        }
        Data::Union(_) => return Err(Error::new_spanned(name, "Wire does not take unions")),
    };
    Ok(quote! {
        #[automatically_derived]
        impl crate::wire::Wire for #name {
            fn describe(schema: &mut crate::wire::Schema) -> crate::wire::Type { #describe }
        }
    })
}
