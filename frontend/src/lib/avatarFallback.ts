/** Muted, flat, theme-independent colors with WCAG AA contrast against white. */
export const AVATAR_COLORS = [
  '#465B73', '#5B6279', '#356B60', '#80584D',
  '#71623F', '#4C6575', '#77535E', '#426B52',
] as const;

const NEUTRAL_AVATAR_COLOR = '#526071';

const INITIAL_CHARACTER = new RegExp('[\\p{L}\\p{N}]', 'u');

function firstInitial(word: string): string {
  return (word.match(INITIAL_CHARACTER)?.[0] || '').toUpperCase();
}

/** Display initials are Unicode-aware and never use private account identifiers. */
export function avatarInitials(name?: string | null): string {
  const words = (typeof name === 'string' ? name : '').normalize('NFC').trim().split(/\s+/u)
    .map(firstInitial).filter(Boolean);
  const initials = words.length > 1 ? words[0] + words[words.length - 1] : words[0] || '?';
  return Array.from(initials).slice(0, 2).join('');
}

/** Prefer an immutable account ID; name is only the fallback when no ID is available.
 * A stable hash avoids random colors on refresh, SSR, or theme changes. */
export function avatarColor(userId?: string | null, name?: string | null): string {
  const seed = String(userId ?? '').trim() || (typeof name === 'string' ? name.normalize('NFC').trim().replace(/^@/, '').toLowerCase() : '');
  if (!seed) return NEUTRAL_AVATAR_COLOR;
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash = Math.imul(hash ^ seed.charCodeAt(i), 16777619);
  }
  return AVATAR_COLORS[(hash >>> 0) % AVATAR_COLORS.length];
}
