interface JsonText {
  readonly json: string;
  readonly bytes: number;
}

const utf8 = new TextEncoder();
const lists = new WeakMap<readonly object[], JsonText>();
const records = new WeakMap<object, JsonText>();

export function wholeListText(list: readonly object[]): JsonText {
  const json = JSON.stringify(list);
  if (json === undefined) throw new TypeError('Expected JSON text for a frame list');
  return { json, bytes: utf8.encode(json).byteLength };
}

/** Publication owners certify dense lists of plain records with array-equivalent serialization. */
export function publishedListText(list: readonly object[], keepList = true): JsonText {
  const cached = keepList ? lists.get(list) : undefined;
  if (cached !== undefined) return cached;

  let bytes = 2 + Math.max(0, list.length - 1); // Brackets and commas are one byte each.
  const entries = list.map(entry => {
    let text = records.get(entry);
    if (text === undefined) {
      const json = JSON.stringify(entry);
      text = { json, bytes: utf8.encode(json).byteLength };
      if (Object.isFrozen(entry)) records.set(entry, text);
    }
    bytes += text.bytes;
    return text.json;
  });
  const text = { json: `[${entries.join(',')}]`, bytes };
  if (keepList) lists.set(list, text);
  return text;
}
