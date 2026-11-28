import { describe, expect, it } from 'vitest';
import { describeActivity, describeDevice, displayNetwork, isLoginActivity, securityDate } from './securityActivity';
describe('account security presentation', () => {
  it('distinguishes the native Android application from a browser', () => {
    expect(describeDevice('Mozilla/5.0 Android Chrome/130 VANTAAndroid')).toBe('VANTA app on Android');
    expect(describeDevice('Mozilla/5.0 Android Chrome/130')).toBe('Chrome on Android');
    expect(describeDevice('Mozilla/5.0 iPhone CriOS/130 Safari/537')).toBe('Chrome on iPhone');
    expect(describeDevice(null)).toBe('Unknown device');
  });
  it('does not claim a private proxy IP is a public location', () => {
    for (const ip of ['10.0.0.1', '::ffff:192.168.0.2', 'fe80::1', 'fd00::1', null]) expect(displayNetwork(ip)).toBe('Network address unavailable');
    expect(displayNetwork('203.0.113.5')).toBe('203.0.113.5');
    expect(securityDate('invalid')).toBe('Time unavailable');
  });
  it('keeps genuine account events but excludes routine transport and rotation events', () => {
    for (const action of ['LOGIN_SUCCESS', 'SESSION_REVOKED_OTHERS', 'REFRESH_TOKEN_REUSE_DETECTED']) expect(isLoginActivity(action)).toBe(true);
    for (const action of ['SOCKET_CONNECT', 'SOCKET_DISCONNECT', 'TOKEN_REFRESHED']) expect(isLoginActivity(action)).toBe(false);
    expect(describeActivity('LOGIN_FAILED')).toBe('Failed sign-in attempt');
    expect(describeActivity('SESSION_REVOKED_OTHERS')).toBe('Other sessions ended');
  });
});
