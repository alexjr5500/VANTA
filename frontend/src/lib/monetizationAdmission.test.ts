import { describe, expect, it } from 'vitest';
import { admissionStatus } from './monetizationAdmission';
describe('monetization admission capabilities', () => {
  it('requires an explicit false from the backend before offering new monetary activity', () => {
    expect(admissionStatus({ monetizationPaused: false })).toBe('allowed');
    expect(admissionStatus({ monetizationPaused: true })).toBe('paused');
  });
  it.each([null, undefined, {}, { monetizationPaused: 'false' }, { monetizationPaused: 0 }])('fails closed for %j', value => expect(admissionStatus(value)).toBe('unavailable'));
});
