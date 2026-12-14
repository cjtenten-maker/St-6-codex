/**
 * Drops one weapon or spell.
 * Two lines can share a name. Pass the row index when you have it, so a shared id
 * still removes that row. Otherwise the first line with this id goes.
 */
export function withoutId<T extends { id: string }>(items: readonly T[], id: string, index?: number): T[] {
  let at = index ?? -1;
  if (items[at]?.id !== id) at = items.findIndex((item) => item.id === id);
  if (at < 0) return items as T[];
  return [...items.slice(0, at), ...items.slice(at + 1)];
}
