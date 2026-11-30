const DAY = 86_400_000;
export const MILESTONE_SWEEP_INTERVAL = 15 * 60_000;
export const MILESTONE_RECOVERY_DAYS = 3;
export type MilestonePhase = 'reminder' | 'birthday' | 'belated' | 'anniversary';
export type MilestoneEvent = { kind: 'birthday' | 'anniversary'; phase: MilestonePhase; year: number; daysUntil?: number; years?: number; referenceKey: string };

export function validMilestoneTimeZone(value: unknown): value is string {
  if (typeof value !== 'string' || !value || value.length > 100) return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: value }); return true; } catch { return false; }
}
export function localCalendarDay(now: Date, zone: string): Date {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: validMilestoneTimeZone(zone) ? zone : 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const value = (type: string) => Number(parts.find(p => p.type === type)?.value);
  return new Date(Date.UTC(value('year'), value('month') - 1, value('day')));
}
function observedDate(source: Date, year: number): Date {
  const month = source.getUTCMonth(), day = source.getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(day, new Date(Date.UTC(year, month + 1, 0)).getUTCDate())));
}
export function eligibleAdult(dob: Date | null, now: Date): boolean {
  if (!dob || !Number.isFinite(dob.getTime()) || dob.getUTCFullYear() < 1900) return false;
  const year = now.getUTCFullYear() - 18, month = now.getUTCMonth();
  const cutoff = new Date(Date.UTC(year, month, Math.min(now.getUTCDate(), new Date(Date.UTC(year, month + 1, 0)).getUTCDate())));
  return dob.toISOString().slice(0,10) <= cutoff.toISOString().slice(0,10);
}
export function planMilestones(input: { dateOfBirth: Date | null; createdAt: Date; zone: string; birthdayAlerts: boolean; anniversaryAlerts: boolean }, now: Date): MilestoneEvent[] {
  if (!eligibleAdult(input.dateOfBirth, now)) return [];
  const day = localCalendarDay(now, input.zone), year = day.getUTCFullYear();
  const result: MilestoneEvent[] = [];
  for (const occurrenceYear of [year - 1, year, year + 1]) {
    if (input.birthdayAlerts) {
      const diff = Math.round((observedDate(input.dateOfBirth!, occurrenceYear).getTime() - day.getTime()) / DAY);
      if ([7, 3, 1].includes(diff)) result.push({ kind: 'birthday', phase: 'reminder', year: occurrenceYear, daysUntil: diff, referenceKey: 'birthday:' + occurrenceYear + ':reminder:' + diff });
      if (diff <= 0 && diff >= -MILESTONE_RECOVERY_DAYS) result.push({ kind: 'birthday', phase: diff === 0 ? 'birthday' : 'belated', year: occurrenceYear, referenceKey: 'birthday:' + occurrenceYear });
    }
    if (input.anniversaryAlerts) {
      const years = occurrenceYear - input.createdAt.getUTCFullYear();
      const diff = Math.round((observedDate(input.createdAt, occurrenceYear).getTime() - day.getTime()) / DAY);
      if (years > 0 && diff <= 0 && diff >= -MILESTONE_RECOVERY_DAYS) result.push({ kind: 'anniversary', phase: 'anniversary', year: occurrenceYear, years, referenceKey: 'anniversary:' + occurrenceYear });
    }
  }
  return result;
}
// Local dates anywhere on earth differ from UTC by no more than one day.
// Include leap-day candidates when February 28 is observed in a non-leap year.
export function candidateMonthDays(now: Date): number[] {
  const date = localCalendarDay(now, 'UTC'), keys = new Set<number>();
  for (let offset = -MILESTONE_RECOVERY_DAYS - 1; offset <= 8; offset++) {
    const d = new Date(date.getTime() + offset * DAY);
    const key = (d.getUTCMonth() + 1) * 100 + d.getUTCDate();
    keys.add(key); if (key === 228) keys.add(229);
  }
  return [...keys];
}
