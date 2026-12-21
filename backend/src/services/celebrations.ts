// Calendar windows are explicit UTC instants, including lunar/religious events
// whose dates may vary by region or year. No recurrence or religious inference.
export const CELEBRATION_KINDS = [
  'christmas', 'ramadan', 'eid', 'lunar-new-year', 'halloween',
  'valentines', 'diwali', 'new-year', 'easter', 'other',
] as const;
export type CelebrationKind = typeof CELEBRATION_KINDS[number];
export interface Celebration {
  id: string;
  kind: CelebrationKind;
  title: string;
  greeting: string;
  startsAt: string;
  endsAt: string;
  countries: string[];
  enabled: boolean;
}
export interface CelebrationConfig {
  revision: number;
  enabled: boolean;
  celebrations: Celebration[];
}
export const EMPTY_CELEBRATIONS: CelebrationConfig = { revision: 0, enabled: false, celebrations: [] };
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
function boundedText(value: unknown, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max ||
      /[\u0000-\u001f\u007f]/.test(value)) throw new Error('Invalid celebration text');
  return value.trim();
}
function utcInstant(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) throw new Error('Dates must be UTC ISO timestamps');
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== value) throw new Error('Invalid celebration date');
  return value;
}
export function parseCelebrationConfig(input: unknown): CelebrationConfig {
  if (!isRecord(input) || typeof input.revision !== 'number' ||
      !Number.isSafeInteger(input.revision) || input.revision < 0 || input.revision >= Number.MAX_SAFE_INTEGER ||
      typeof input.enabled !== 'boolean' || !Array.isArray(input.celebrations) ||
      input.celebrations.length > 50) throw new Error('Invalid celebration configuration (maximum 50 events)');
  const ids = new Set<string>();
  const celebrations = input.celebrations.map((row: unknown): Celebration => {
    if (!isRecord(row) || typeof row.id !== 'string' || !/^[a-zA-Z0-9-]{1,64}$/.test(row.id) ||
        ids.has(row.id) || typeof row.enabled !== 'boolean' ||
        !CELEBRATION_KINDS.includes(row.kind as CelebrationKind) ||
        !Array.isArray(row.countries) || row.countries.length > 50) throw new Error('Invalid celebration event');
    ids.add(row.id);
    const startsAt = utcInstant(row.startsAt);
    const endsAt = utcInstant(row.endsAt);
    const duration = Date.parse(endsAt) - Date.parse(startsAt);
    if (duration <= 0 || duration > 366 * 86400000) throw new Error('End must follow start by no more than 366 days');
    return {
      id: row.id, kind: row.kind as CelebrationKind, enabled: row.enabled,
      title: boundedText(row.title, 80), greeting: boundedText(row.greeting, 240),
      startsAt, endsAt,
      countries: Array.from(new Set(row.countries.map((country: unknown) => boundedText(country, 80)))),
    };
  });
  return { revision: input.revision, enabled: input.enabled, celebrations };
}
function countryKey(country: string): string {
  const normalized = country.trim().normalize('NFKC').toLowerCase();
  if (/^[a-z]{2}$/.test(normalized)) {
    try { return new (Intl as typeof Intl & { DisplayNames: new (locales: string[], options: { type: 'region'; fallback: 'code' }) => { of: (value: string) => string } }).DisplayNames(['en'], { type: 'region', fallback: 'code' }).of(normalized.toUpperCase()).toLowerCase(); }
    catch { return normalized; }
  }
  return normalized;
}
export function activeCelebrations(config: CelebrationConfig, country: string | null | undefined, now: number) {
  if (!config.enabled) return [];
  const region = country ? countryKey(country) : '';
  return config.celebrations
    .filter(event => event.enabled && Date.parse(event.startsAt) <= now && now < Date.parse(event.endsAt) &&
      (event.countries.length === 0 || (!!region && event.countries.some(item => countryKey(item) === region))))
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id))
    .map(({ id, kind, title, greeting, endsAt }) => ({ id, kind, title, greeting, endsAt }));
}
