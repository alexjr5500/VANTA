import { countStatusChars, countStatusLines, STATUS_MAX_CHARS, STATUS_MAX_LINES } from './statusLimits';

export function statusTextFits(value: string): boolean {
  return countStatusChars(value) <= STATUS_MAX_CHARS && countStatusLines(value) <= STATUS_MAX_LINES;
}

/** Native textarea selection offsets are UTF-16, not Unicode code points. */
export function replaceTextSelection(value: string, start: number, end: number, insertion: string, maxUnits = Infinity) {
  const left = value.slice(0, start);
  const right = value.slice(end);
  let accepted = '';
  for (const point of insertion) {
    if (left.length + accepted.length + point.length + right.length > maxUnits) break;
    accepted += point;
  }
  return { value: left + accepted + right, caret: left.length + accepted.length };
}

/** When a browser edit exceeds Status limits, trim only the inserted segment.
 * Preserve the unchanged suffix and use the actual native caret to disambiguate
 * repeated text. Normal in-limit edits, including undo and deletion, are untouched. */
export function boundStatusEdit(previous: string, proposed: string, caret: number) {
  if (statusTextFits(proposed)) return { value: proposed, caret };
  const right = proposed.slice(caret);
  if (!previous.endsWith(right)) return { value: previous, caret: Math.min(caret, previous.length) };
  const oldHead = previous.slice(0, previous.length - right.length);
  const newHead = proposed.slice(0, caret);
  const oldPoints = Array.from(oldHead);
  const newPoints = Array.from(newHead);
  let common = 0;
  while (common < oldPoints.length && common < newPoints.length && oldPoints[common] === newPoints[common]) common++;
  const left = newPoints.slice(0, common).join('');
  if (!statusTextFits(left + right)) return { value: previous, caret: Math.min(caret, previous.length) };
  let accepted = '';
  for (const point of newPoints.slice(common)) {
    if (!statusTextFits(left + accepted + point + right)) break;
    accepted += point;
  }
  return { value: left + accepted + right, caret: left.length + accepted.length };
}
