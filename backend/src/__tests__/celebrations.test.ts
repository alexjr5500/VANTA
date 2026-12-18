import { activeCelebrations, EMPTY_CELEBRATIONS, parseCelebrationConfig } from '../services/celebrations';

const startsAt = '2026-12-20T00:00:00.000Z';
const endsAt = '2026-12-27T00:00:00.000Z';
const event = { id: 'christmas', kind: 'christmas', title: 'Christmas', greeting: 'Happy holidays!', startsAt, endsAt, enabled: true, countries: [] };
const config = (rows: unknown[] = [event], enabled = true) => parseCelebrationConfig({ revision: 0, enabled, celebrations: rows });
describe('celebration scheduling', () => {
  test('disabled by default and exact half-open UTC boundaries', () => {
    expect(activeCelebrations(EMPTY_CELEBRATIONS, null, Date.parse(startsAt))).toEqual([]);
    expect(activeCelebrations(config(), null, Date.parse(startsAt) - 1)).toEqual([]);
    expect(activeCelebrations(config(), null, Date.parse(startsAt))).toHaveLength(1);
    expect(activeCelebrations(config(), null, Date.parse(endsAt))).toEqual([]);
    expect(activeCelebrations(config([event], false), null, Date.parse(startsAt))).toEqual([]);
    expect(activeCelebrations(config([{ ...event, enabled: false }]), null, Date.parse(startsAt))).toEqual([]);
  });
  test('multiple events and explicit regional eligibility, no private audience in response', () => {
    const regional = { ...event, id: 'regional', countries: ['NG'], kind: 'other' };
    expect(activeCelebrations(config([event, regional]), 'Nigeria', Date.parse(startsAt))).toHaveLength(2);
    expect(activeCelebrations(config([regional]), 'ng', Date.parse(startsAt))[0]).toEqual({
      id: 'regional', kind: 'other', title: event.title, greeting: event.greeting, endsAt,
    });
    expect(activeCelebrations(config([regional]), null, Date.parse(startsAt))).toEqual([]);
    expect(activeCelebrations(config([regional]), 'China', Date.parse(startsAt))).toEqual([]);
  });
  test('rejects duplicate IDs, bad dates, reversed windows, arbitrary kinds and oversize content', () => {
    for (const rows of [[event, event], [{ ...event, endsAt: startsAt }], [{ ...event, startsAt: '2026-02-30T00:00:00.000Z' }],
      [{ ...event, kind: 'script' }], [{ ...event, greeting: 'a'.repeat(241) }], [{ ...event, countries: [123] }]]) {
      expect(() => config(rows)).toThrow();
    }
  });
});
