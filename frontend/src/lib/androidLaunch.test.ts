import { describe, it, expect } from 'vitest';
import { shouldOfferAndroidUpdate, shouldRecordAndroidLaunch } from './androidLaunch';
describe('Android release experience', () => {
  it('only offers a newer undismissed version', () => {
    expect(shouldOfferAndroidUpdate(10, 11, null)).toBe(true);
    expect(shouldOfferAndroidUpdate(10, 10, null)).toBe(false);
    expect(shouldOfferAndroidUpdate(11, 10, null)).toBe(false);
    expect(shouldOfferAndroidUpdate(10, 11, '11')).toBe(false);
    expect(shouldOfferAndroidUpdate(10, 12, '11')).toBe(true);
    expect(shouldOfferAndroidUpdate(10, '11', null)).toBe(false);
  });
  it('requires native app and consent; skips a recorded version', () => {
    expect(shouldRecordAndroidLaunch(false, true, 10, null, 'id')).toBe(false);
    expect(shouldRecordAndroidLaunch(true, false, 10, null, 'id')).toBe(false);
    expect(shouldRecordAndroidLaunch(true, true, 10, 'id:10', 'id')).toBe(false);
    expect(shouldRecordAndroidLaunch(true, true, 11, 'id:10', 'id')).toBe(true);
    expect(shouldRecordAndroidLaunch(true, true, 0, null, 'id')).toBe(false);
  });
});
