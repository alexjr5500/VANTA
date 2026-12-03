export type ComposerToken = { kind: 'hashtag' | 'mention'; start: number; end: number; query: string };

export function composerTokenAtCaret(value: string, start: number, end = start): ComposerToken | null {
  if (start !== end || start < 0 || start > value.length) return null;
  const match = /(?:^|[\s([{])([@#])([a-zA-Z0-9_]{0,30})$/.exec(value.slice(0, start));
  if (!match) return null;
  const tokenStart = start - match[2].length - 1;
  const suffix = /^[a-zA-Z0-9_]*/.exec(value.slice(start))?.[0] || '';
  if (match[2].length + suffix.length > 30) return null;
  return { kind: match[1] === '#' ? 'hashtag' : 'mention', start: tokenStart, end: start + suffix.length, query: match[2].toLowerCase() };
}

export function insertComposerToken(value: string, active: ComposerToken, name: string, maxLength: number) {
  if (!/^[a-zA-Z0-9_]{2,30}$/.test(name)) return null;
  const marker = active.kind === 'hashtag' ? '#' : '@';
  const token = marker + name;
  const tail = value.slice(active.end);
  const separator = /^\s/.test(tail) ? '' : ' ';
  const next = value.slice(0, active.start) + token + separator + tail;
  if (next.length > maxLength) return null;
  return { value: next, caret: active.start + token.length + (separator || /^\s/.test(tail) ? 1 : 0) };
}
