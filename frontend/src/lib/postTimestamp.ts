type PublicationDate = Date | string | number | null | undefined;

function validDate(value: PublicationDate): Date | null {
  if (value == null || value === '') return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

/** Relative only during the first 24 hours, then a fixed local calendar date.
 * Include the year whenever the publication was in a different calendar year. */
export function formatPostTimestamp(value: PublicationDate, now = Date.now()): string {
  const date = validDate(value);
  if (!date || !Number.isFinite(now)) return '';
  const elapsed = Math.max(0, now - date.getTime());
  const seconds = Math.floor(elapsed / 1000);
  if (seconds < 5) return 'Now';
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`;
  return date.toLocaleDateString('en-US', {
    month: 'short', day: 'numeric',
    ...(date.getFullYear() !== new Date(now).getFullYear() ? { year: 'numeric' } : {}),
  });
}

export function fullPostTimestamp(value: PublicationDate): string {
  const date = validDate(value);
  return date ? date.toLocaleString(undefined, {
    hour: 'numeric', minute: '2-digit', month: 'short', day: 'numeric', year: 'numeric',
  }) : '';
}

export function postTimestampISO(value: PublicationDate): string | undefined {
  return validDate(value)?.toISOString();
}

/** Schedule at the next actual label boundary rather than ticking every old card. */
export function nextPostTimestampDelay(value: PublicationDate, now = Date.now()): number | null {
  const date = validDate(value);
  if (!date || !Number.isFinite(now)) return null;
  const elapsed = Math.max(0, now - date.getTime());
  if (elapsed < 5000) return Math.min(5000, Math.max(1, date.getTime() + 5000 - now));
  const unit = elapsed < 60_000 ? 1000 : elapsed < 3_600_000 ? 60_000 : elapsed < 86_400_000 ? 3_600_000 : null;
  if (unit) return unit - elapsed % unit;
  // Calendar year (and local timezone) can change while a feed is left open.
  const tomorrow = new Date(now);
  tomorrow.setHours(24, 0, 0, 0);
  return Math.max(1, tomorrow.getTime() - now);
}
