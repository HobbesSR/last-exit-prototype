/** Omit the filename to honour Content-Disposition on a server download. */
export function downloadUrl(url, name = '') {
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
}

/** @param {string} name @param {string | Uint8Array} body @param {string} type */
export function download(name, body, type) {
  const url = URL.createObjectURL(new Blob([body], { type }));
  try {
    downloadUrl(url, name);
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export function downloadJson(name, data, space) {
  download(name, JSON.stringify(data, null, space), 'application/json');
}
