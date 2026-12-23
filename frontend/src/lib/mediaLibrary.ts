export type Entry = { path: string; at: number; position?: number };
export type Library = {
  watched: Entry[]; downloads: Entry[]; collections: Record<string, string[]>;
  hidden: string[]; dismissed: string[]; seen: string[]; scores: Record<string, number>;
};
const key = (id: string) => 'vanta.media.v1.' + id;
export function library(id: string): Library {
  const empty: Library = { watched: [], downloads: [], collections: {}, hidden: [], dismissed: [], seen: [], scores: {} };
  if (!id || typeof window === 'undefined') return empty;
  try { return { ...empty, ...JSON.parse(localStorage.getItem(key(id)) || '{}') }; } catch { return empty; }
}
export function changeLibrary(id: string, update: (data: Library) => void) {
  if (!id) return;
  const data = library(id);
  update(data);
  try { localStorage.setItem(key(id), JSON.stringify(data)); } catch { return; }
  window.dispatchEvent(new Event('vanta-media-change'));
}
export function remember(id: string, kind: 'watched' | 'downloads', path: string, position?: number) {
  changeLibrary(id, data => {
    data[kind] = [{ path, at: Date.now(), position }, ...data[kind].filter(row => row.path !== path)].slice(0, 100);
  });
}
export function signal(id: string, path: string, creator: string, weight: number, seen = false) {
  changeLibrary(id, data => {
    if (seen) data.seen = [path, ...data.seen.filter(p => p !== path)].slice(0, 500);
    if (creator) {
      const score = Math.max(-5, Math.min(5, (data.scores[creator] || 0) + weight));
      delete data.scores[creator];
      data.scores[creator] = score;
      data.scores = Object.fromEntries(Object.entries(data.scores).slice(-200));
    }
  });
}
export function rankPage<T>(items: T[], data: Library, path: (item: T) => string, author: (item: T) => string) {
  const value = (item: T) => (data.seen.includes(path(item)) ? -20 : 0) + (data.scores[author(item)] || 0);
  const pool = [...items].sort((a,b) => value(b) - value(a));
  const result: T[] = [];
  while (pool.length) {
    const seen = data.seen.includes(path(pool[0]));
    const index = pool.findIndex(item => data.seen.includes(path(item)) === seen &&
      (!result.length || author(item) !== author(result[result.length-1])));
    result.push(pool.splice(Math.max(0, index), 1)[0]);
  }
  return result;
}
