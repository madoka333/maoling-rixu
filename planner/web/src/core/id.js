export function id(prefix) {
  const crypto = globalThis.crypto;
  if (crypto.randomUUID) return `${prefix}_${crypto.randomUUID()}`;
  // getRandomValues also works in WebViews where file:// lacks randomUUID.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return `${prefix}_${Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')}`;
}
