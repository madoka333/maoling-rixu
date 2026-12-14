// Encode plain text at the boundary of a trusted HTML template.
const escapeCodes = new Map([
  [34, '&quot;'], [39, '&#39;'], [38, '&amp;'], [60, '&lt;'], [62, '&gt;']
]);
export function escapeHtml(value) {
  return String(value).replace(/["'&<>]/gu, match => escapeCodes.get(match.charCodeAt(0)));
}
