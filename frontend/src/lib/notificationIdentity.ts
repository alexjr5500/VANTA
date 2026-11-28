// Only deduplicate identical server IDs; equal text can be a legitimate new event.
export function rememberNotificationId(seen: Set<string>, id: string, limit = 512): boolean {
  if (!id || seen.has(id)) return false;
  seen.add(id);
  if (seen.size > limit) {
    const oldest = seen.values().next().value;
    if (oldest !== undefined) seen.delete(oldest);
  }
  return true;
}

export function mergeNotificationRows<T extends { id: string }>(previous: readonly T[], incoming: readonly T[]): T[] {
  const byId = new Map<string, T>();
  for (const row of [...previous, ...incoming]) if (row.id) byId.set(row.id, row);
  return [...byId.values()];
}
