import { assertNewMonetizationAllowed, monetizationPaused } from '../config/monetization-launch.config';

describe('monetization admission switch', () => {
  const original = process.env.VANTA_MONETIZATION_PAUSED;
  const originalNodeEnv = process.env.NODE_ENV;
  afterEach(() => {
    if (original === undefined) delete process.env.VANTA_MONETIZATION_PAUSED;
    else process.env.VANTA_MONETIZATION_PAUSED = original;
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
  });
  test.each(['true', '', 'TRUE', 'invalid'])('rejects admissions when configured as %j', value => {
    process.env.VANTA_MONETIZATION_PAUSED = value;
    expect(monetizationPaused()).toBe(true);
    expect(() => assertNewMonetizationAllowed()).toThrow('Monetization is temporarily paused');
  });
  test.each(['production', 'development', 'test', 'staging'])('explicit false allows provider-specific controls in %s', env => {
    process.env.NODE_ENV = env;
    process.env.VANTA_MONETIZATION_PAUSED = 'false';
    expect(monetizationPaused()).toBe(false);
    expect(() => assertNewMonetizationAllowed()).not.toThrow();
  });
  test.each(['production', 'staging', '', undefined])('missing setting fails closed in %s', env => {
    delete process.env.VANTA_MONETIZATION_PAUSED;
    if (env === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = env;
    expect(monetizationPaused()).toBe(true);
    expect(() => assertNewMonetizationAllowed()).toThrow('Monetization is temporarily paused');
  });
  test.each(['development', 'test'])('unset preserves local development behavior in %s', env => {
    process.env.NODE_ENV = env;
    delete process.env.VANTA_MONETIZATION_PAUSED;
    expect(monetizationPaused()).toBe(false);
  });
  test.each(['development', 'test'])('explicit pause also blocks %s', env => {
    process.env.NODE_ENV = env;
    process.env.VANTA_MONETIZATION_PAUSED = 'true';
    expect(monetizationPaused()).toBe(true);
  });
});
