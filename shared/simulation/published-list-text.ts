const lists = new WeakMap<readonly object[], string>();
const records = new WeakMap<object, string>();

/** The JSON of a list its owner certifies as dense, of plain records, and never edited: kept per list and per frozen record. */
export function publishedListText(list: readonly object[]): string {
  const cached = lists.get(list);
  if (cached !== undefined) return cached;
  const text = `[${list.map(entry => {
    let json = records.get(entry);
    if (json === undefined) {
      json = JSON.stringify(entry);
      if (Object.isFrozen(entry)) records.set(entry, json);
    }
    return json;
  }).join(',')}]`;
  lists.set(list, text);
  return text;
}
