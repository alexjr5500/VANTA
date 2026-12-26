// Only the small, initial recommendation set is excluded. Cursor size stays
// bounded regardless of how far the viewer scrolls.
export function postCursor(exclude: string[], last?: { id: string; createdAt: Date }) {
  return 'posts:' + Buffer.from(JSON.stringify([exclude, last?.createdAt.getTime(), last?.id])).toString('base64url');
}

export function readPostCursor(value?: string) {
  if (!value?.startsWith('posts:') || value.length > 4096) return;
  try {
    const [exclude, time, id] = JSON.parse(Buffer.from(value.slice(6), 'base64url').toString());
    const valid = (v: unknown) => typeof v === 'string' && /^[\w-]{1,128}$/.test(v);
    if (!Array.isArray(exclude) || exclude.length > 13 || !exclude.every(valid)) return;
    if (time === null && id === null) return { exclude: exclude as string[], before: undefined };
    if (valid(id) && Number.isSafeInteger(time) && Math.abs(time) < 8.64e15)
      return { exclude: exclude as string[], before: { createdAt: new Date(time), id: id as string } };
  } catch { return; }
}
