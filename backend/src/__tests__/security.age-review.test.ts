import { describe, expect, test } from '@jest/globals';
import { randomBytes } from 'crypto';
import sharp from 'sharp';
import { encryptAgeEvidence, decryptAgeEvidence, normalizeAgeEvidence, verifiedAdultDob } from '../services/age-review.service';
import { isAgeRecoveryRequest } from '../security/ageEligibility';

describe('private age review controls', () => {
  test('only exact owner age-review endpoints are added to restricted recovery', () => {
    expect(isAgeRecoveryRequest('GET','/api/auth/age-review','underage')).toBe(true);
    expect(isAgeRecoveryRequest('POST','/api/auth/age-review','underage')).toBe(true);
    expect(isAgeRecoveryRequest('POST','/api/auth/age-review','required')).toBe(false);
    expect(isAgeRecoveryRequest('POST','/api/auth/age-review/extra','underage')).toBe(false);
    expect(isAgeRecoveryRequest('POST','/api/auth/age-review/evidence-copy','underage')).toBe(true);
    expect(isAgeRecoveryRequest('GET','/api/auth/age-review/evidence-copy','underage')).toBe(false);
    expect(isAgeRecoveryRequest('POST','/api/auth/age-review/evidence-copy/extra','underage')).toBe(false);
    expect(isAgeRecoveryRequest('POST','/api/auth/age-review/evidence-copy','required')).toBe(false);
    expect(isAgeRecoveryRequest('POST','/api/uploads','underage')).toBe(false);
    expect(isAgeRecoveryRequest('POST','/api/admin/age-reviews/test/decision','underage')).toBe(false);
    expect(isAgeRecoveryRequest('POST','/api/auth/age-declaration','underage')).toBe(false);
  });
  test('approval requires matching valid adult DOB', () => {
    const adult = new Date('1990-01-02T00:00:00Z');
    expect(verifiedAdultDob(adult,'1990-01-02')).toEqual(adult);
    expect(verifiedAdultDob(adult,'1990-01-03')).toBeNull();
    expect(verifiedAdultDob(adult,'1990-02-30')).toBeNull();
    const child = new Date(); child.setUTCFullYear(child.getUTCFullYear()-10);
    const date = child.toISOString().slice(0,10);
    expect(verifiedAdultDob(new Date(date+'T00:00:00Z'),date)).toBeNull();
  });
  test('evidence is authenticated and bound to case and purpose', () => {
    const key = randomBytes(32);
    const bytes = Buffer.from('synthetic evidence');
    const sealed = encryptAgeEvidence(bytes,key,'case:selfie');
    expect(sealed.includes(bytes)).toBe(false);
    expect(decryptAgeEvidence(sealed,key,'case:selfie')).toEqual(bytes);
    expect(() => decryptAgeEvidence(sealed,key,'case:id')).toThrow();
    expect(() => decryptAgeEvidence(sealed,randomBytes(32),'case:selfie')).toThrow();
    sealed[sealed.length-1] ^= 1;
    expect(() => decryptAgeEvidence(sealed,key,'case:selfie')).toThrow();
  });
  test('normalizes bounded raster inputs and rejects malformed files', async () => {
    const png = await sharp({create:{width:320,height:320,channels:3,background:'#ffffff'}}).png().toBuffer();
    const output = await normalizeAgeEvidence(png);
    expect((await sharp(output).metadata()).format).toBe('jpeg');
    await expect(normalizeAgeEvidence(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="500" height="500"/>'))).rejects.toThrow();
    await expect(normalizeAgeEvidence(Buffer.alloc(5*1024*1024+1))).rejects.toThrow();
  });
});
