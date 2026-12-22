import { replyExtras, scheduleTime } from '../services/reply-tools';

describe('Reply options', () => {
  it('keeps ordinary replies free of optional metadata and ignores coordinates', () => {
    expect(replyExtras({ latitude: 5, longitude: 6 })).toEqual({});
    expect(replyExtras({ place: '  Lagos   Island ' }).place).toBe('Lagos Island');
    expect(() => replyExtras({ place: 'x'.repeat(81) })).toThrow();
  });
  it('requires distinct options and supported durations', () => {
    expect(replyExtras({ pollOptions: ['One', 'Two'], pollHours: 24 }).pollOptions).toEqual(['One', 'Two']);
    for (const pollOptions of [['One'], ['A',' a '], ['a','b','c','d','e'], ['a',''], ['a',null]]) {
      expect(() => replyExtras({ pollOptions, pollHours: 1 })).toThrow();
    }
    expect(() => replyExtras({ pollOptions: ['a','b'], pollHours: -1 })).toThrow();
  });
  it('requires an unambiguous future time within thirty days', () => {
    const now = Date.parse('2026-12-22T10:00:00Z');
    expect(scheduleTime('2026-12-22T10:30:00Z', now).getTime()).toBe(now + 1800000);
    for (const time of ['2026-12-22T10:30','invalid','2026-12-22T09:59:59Z','2027-01-22T10:00:00Z']) {
      expect(() => scheduleTime(time, now)).toThrow();
    }
  });
});
