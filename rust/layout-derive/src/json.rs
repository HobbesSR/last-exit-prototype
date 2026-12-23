//! `#[derive(Json)]`: a record's JSON text, as `JSON.stringify` writes it. `rust/room/src/json.rs` documents the attributes.
//!
//! It reads the `#[wire(...)]` names, so a record that derives both says each once, and leaves the options that concern the
//! binary form to `wire.rs`.

use proc_macro2::TokenStream as Tokens;
use quote::quote;
use syn::{Attribute, Data, DeriveInput, Error, Expr, Fields, Result};

use crate::{camel, variant_name};

#[derive(Default)]
struct Options {
    separator: Option<char>,
    tag: Option<String>,
    name: Option<String>,
    null: bool,
    flatten: bool,
}

fn options(attributes: &[Attribute]) -> Result<Options> {
    let mut found = Options::default();
    for attribute in attributes.iter().filter(|a| a.path().is_ident("wire")) {
        attribute.parse_nested_meta(|meta| {
            let text = || Ok::<_, Error>(Some(meta.value()?.parse::<syn::LitStr>()?.value()));
            if meta.path.is_ident("kebab") {
                found.separator = Some('-');
            } else if meta.path.is_ident("snake") {
                found.separator = Some('_');
            } else if meta.path.is_ident("null") {
                found.null = true;
            } else if meta.path.is_ident("flatten") {
                found.flatten = true;
            } else if meta.path.is_ident("tag") {
                found.tag = text()?;
            } else if meta.path.is_ident("name") {
                found.name = text()?;
            } else if meta.input.peek(syn::Token![=]) {
                meta.value()?.parse::<Expr>()?;
            }
            Ok(())
        })?;
    }
    Ok(found)
}

/// Statements that write each field, read through `place`.
fn members(fields: &Fields, place: impl Fn(&syn::Ident) -> Tokens) -> Result<Vec<Tokens>> {
    let member = |field: &syn::Field| {
        let Some(name) = &field.ident else {
            return Err(Error::new_spanned(field, "Json needs named fields"));
        };
        let Options {
            name: named,
            null,
            flatten,
            ..
        } = options(&field.attrs)?;
        let (value, label) = (
            place(name),
            named.unwrap_or_else(|| camel(&name.to_string())),
        );
        let write =
            quote!({ crate::json::key(out, #label); crate::json::Json::json(#value, out); });
        Ok(if flatten {
            quote!(crate::json::Json::members(#value, out);)
        } else if null {
            write
        } else {
            quote!(if !crate::json::Json::absent(#value) #write)
        })
    };
    fields.iter().map(member).collect()
}

pub fn expand(input: &DeriveInput) -> Result<Tokens> {
    let name = &input.ident;
    let Options { separator, tag, .. } = options(&input.attrs)?;
    let body = match &input.data {
        Data::Struct(data) => {
            let members = members(&data.fields, |field| quote!(&self.#field))?;
            quote! {
                fn json(&self, out: &mut String) { crate::json::object(out, |out| self.members(out)); }
                fn members(&self, out: &mut String) { #(#members)* }
            }
        }
        Data::Enum(data) => {
            let plain = data
                .variants
                .iter()
                .all(|v| matches!(v.fields, Fields::Unit));
            let tag = tag.unwrap_or_else(|| "kind".into());
            let mut arms = Vec::new();
            for variant in &data.variants {
                let ident = &variant.ident;
                let named = variant_name(&ident.to_string(), separator);
                let quoted = format!("\"{named}\"");
                arms.push(match &variant.fields {
                    Fields::Unit if plain => quote!(Self::#ident => out.push_str(#quoted)),
                    Fields::Unit => quote!(Self::#ident => { crate::json::key(out, #tag); out.push_str(#quoted); }),
                    Fields::Named(fields) => {
                        let names = fields.named.iter().map(|f| &f.ident);
                        let members = members(&variant.fields, |field| quote!(#field))?;
                        quote!(Self::#ident { #(#names),* } => {
                            crate::json::key(out, #tag); out.push_str(#quoted); #(#members)*
                        })
                    }
                    Fields::Unnamed(fields) if fields.unnamed.len() == 1 => quote!(Self::#ident(value) => {
                        crate::json::key(out, #tag); out.push_str(#quoted); crate::json::Json::members(value, out);
                    }),
                    Fields::Unnamed(_) => {
                        return Err(Error::new_spanned(variant, "a Json variant takes one record or named fields"));
                    }
                });
            }
            let arms = quote!(match self { #(#arms),* });
            if plain {
                quote!(fn json(&self, out: &mut String) { #arms })
            } else {
                quote! {
                    fn json(&self, out: &mut String) { crate::json::object(out, |out| self.members(out)); }
                    fn members(&self, out: &mut String) { #arms }
                }
            }
        }
        Data::Union(_) => return Err(Error::new_spanned(name, "Json does not take unions")),
    };
    Ok(quote! {
        #[automatically_derived]
        impl crate::json::Json for #name { #body }
    })
}
