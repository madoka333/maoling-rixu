// Native and web builds must also work offline under a file:// origin.
// Encode once during the build so selecting a language requires no network,
// storage API, dynamic code or separate script element.
export function pack(messages) {
  const columns = [[], [], [], [], []];
  const tokens = text => (text.match(/\{\d+\}/g) || []).sort().join();
  for (const [key, row] of Object.entries(messages)) {
    if (!key || /[\r\n]/.test(key) || row.length !== 4) throw new Error('Invalid message row: ' + key);
    columns[0].push(key);
    row.forEach((value, index) => {
      if (typeof value !== 'string' || !value.trim() || /[<>&"\u0000-\u001f]/u.test(value) || tokens(key) !== tokens(value)) {
        throw new Error('Invalid message translation: ' + key);
      }
      columns[index + 1].push(value);
    });
  }
  return columns.map(column => column.join('\n'));
}
