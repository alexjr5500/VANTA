/**
 * Phase 2 — fail-closed startup security configuration.
 * In production, missing critical secrets OR known development defaults must
 * abort server startup (never boot with forgeable/guessable credentials).
 */
import { enforceSecretPolicy, validateProductionSecrets } from '../security/startupValidation';
import { describe, expect, test, jest } from '@jest/globals';

const PROD_GOOD = {
  NODE_ENV: 'production',
  JWT_SECRET: 'str0ng-access-secret-0123456789abcdef',
  JWT_REFRESH_SECRET: 'str0ng-refresh-secret-0123456789abcdef',
  ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef',
  ENCRYPTION_SALT: 'a1b2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0fedcba9876543210',
};

describe('enforceSecretPolicy (fail closed)', () => {
  test('aborts production startup when JWT_SECRET is missing', () => {
    expect(() => enforceSecretPolicy({ ...PROD_GOOD, JWT_SECRET: undefined })).toThrow('missing required secrets: JWT_SECRET');
  });

  test('aborts production startup when a development default JWT_SECRET is used', () => {
    expect(() => enforceSecretPolicy({ ...PROD_GOOD, JWT_SECRET: 'change-this-to-a-strong-random-secret-in-production' })).toThrow(/must never be used in production/);
    expect(() => enforceSecretPolicy({ ...PROD_GOOD, JWT_SECRET: 'fallback_secret' })).toThrow(/must never be used in production/);
  });

  test('aborts production startup when JWT_REFRESH_SECRET is missing', () => {
    expect(() => enforceSecretPolicy({ ...PROD_GOOD, JWT_REFRESH_SECRET: undefined })).toThrow('missing required secrets: JWT_REFRESH_SECRET');
  });

  test('aborts production startup when ENCRYPTION_KEY is missing', () => {
    expect(() => enforceSecretPolicy({ ...PROD_GOOD, ENCRYPTION_KEY: undefined })).toThrow('missing required secrets: ENCRYPTION_KEY');
  });

  test('returns ok=true when all production secrets are strong', () => {
    const result = validateProductionSecrets(PROD_GOOD);
    expect(result.ok).toBe(true);
    expect(result.missing).toHaveLength(0);
    expect(result.weak).toHaveLength(0);
  });

  test('development mode has ok=true even with missing secrets', () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const result = validateProductionSecrets({ NODE_ENV: 'development' });
      expect(result.isProduction).toBe(false);
      expect(result.ok).toBe(true);
      expect(() => enforceSecretPolicy({ NODE_ENV: 'development' })).not.toThrow();
    } finally {
      warnSpy.mockRestore();
    }
  });
  test('aborts production startup when ENCRYPTION_SALT is missing', () => {
    expect(() => enforceSecretPolicy({ ...PROD_GOOD, ENCRYPTION_SALT: undefined })).toThrow('missing required secrets: ENCRYPTION_SALT');
  });
  test('aborts production startup when ENCRYPTION_SALT is weak', () => {
    expect(() => enforceSecretPolicy({ ...PROD_GOOD, ENCRYPTION_SALT: 'vanta-encryption-salt' })).toThrow('development/default secrets');
  });
  test('rejects short or low-diversity JWT and encryption secrets', () => {
    expect(validateProductionSecrets({ ...PROD_GOOD, JWT_SECRET: 'short-secret' }).weak).toContain('JWT_SECRET');
    expect(validateProductionSecrets({ ...PROD_GOOD, JWT_REFRESH_SECRET: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }).weak).toContain('JWT_REFRESH_SECRET');
    expect(validateProductionSecrets({ ...PROD_GOOD, ENCRYPTION_KEY: 'weak-key' }).weak).toContain('ENCRYPTION_KEY');
  });

  test('rejects reuse of the same secret across authentication and encryption purposes', () => {
    const reused = 'distinct-looking-random-secret-0123456789abcdef';
    const result = validateProductionSecrets({
      ...PROD_GOOD,
      JWT_SECRET: reused,
      JWT_REFRESH_SECRET: reused,
    });
    expect(result.weak).toEqual(expect.arrayContaining(['JWT_SECRET', 'JWT_REFRESH_SECRET']));
  });

});

import { buildAllowedOrigins, isOriginAllowed, FALLBACK_FRONTEND_ORIGIN, PRODUCTION_FRONTEND_ORIGIN } from '../security/cors';

test('production fallback allows only the exact first-party origin', () => {
  const allowed = buildAllowedOrigins({});
  expect(isOriginAllowed(FALLBACK_FRONTEND_ORIGIN, allowed, true)).toBe(true);
  expect(isOriginAllowed(PRODUCTION_FRONTEND_ORIGIN, allowed, true)).toBe(true);
  expect(isOriginAllowed(FALLBACK_FRONTEND_ORIGIN + '.evil.example', allowed, true)).toBe(false);
  expect(isOriginAllowed('https://unrelated.up.railway.app', allowed, true)).toBe(false);
});
