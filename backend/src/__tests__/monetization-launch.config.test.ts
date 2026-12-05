import { assertNewMonetizationAllowed, monetizationPaused } from '../config/monetization-launch.config';

describe('monetization admission switch', () => {
  const original = process.env.VANTA_MONETIZATION_PAUSED;
  afterEach(() => {
    if (original === undefined) delete process.env.VANTA_MONETIZATION_PAUSED;
    else process.env.VANTA_MONETIZATION_PAUSED = original;
  });
  test.each(['true', '', 'TRUE', 'invalid'])('rejects admissions when configured as %j', value => {
    process.env.VANTA_MONETIZATION_PAUSED = value;
    expect(monetizationPaused()).toBe(true);
    expect(() => assertNewMonetizationAllowed()).toThrow('Monetization is temporarily paused');
  });
  test('explicit false allows existing provider-specific controls to decide', () => {
    process.env.VANTA_MONETIZATION_PAUSED = 'false';
    expect(monetizationPaused()).toBe(false);
    expect(() => assertNewMonetizationAllowed()).not.toThrow();
  });
  test('unset preserves existing deployments until explicitly activated', () => {
    delete process.env.VANTA_MONETIZATION_PAUSED;
    expect(monetizationPaused()).toBe(false);
  });
});
