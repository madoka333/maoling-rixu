import palettes from '../../../../shared/palettes.json' with { type: 'json' };

export { palettes };

// A new or unknown color preference must never make a schedule unreadable.
export function paletteFor(id) {
  return palettes.find(item => item.id === id) ?? palettes[0];
}
