import { describe, expect, it } from 'vitest';
import { creatorMonetizationMetrics, displayMonetizationValue, creatorAdmissionSummary } from './creatorMonetization';

describe('creator monetization presentation', () => {
  it('preserves genuine zeros and separates total, spendable and USD values', () => {
    expect(creatorMonetizationMetrics({
      earningsBalance: 0, lifetimeEarnings: 12.34, coinBalance: 100,
      availableCoins: 60, isFrozen: false,
    }, { stats: { giftsReceived: 0, coins: 999, earnings: 999 } })).toEqual({
      recordedEarnings: 0, lifetimeEarnings: 12.34, totalCoins: 100,
      availableCoins: 60, giftsReceived: 0, frozen: false,
    });
    expect(displayMonetizationValue(0, 'usd')).toBe('$0.00');
    expect(displayMonetizationValue(0, 'count')).toBe('0');
  });
  it('does not invent balances or backfill money from creator analytics when wallet data fails', () => {
    expect(creatorMonetizationMetrics(null, { stats: { coins: 999, earnings: 999, earningsBalance: 999, giftsReceived: 4 } })).toEqual({
      recordedEarnings: null, lifetimeEarnings: null, totalCoins: null,
      availableCoins: null, giftsReceived: 4, frozen: null,
    });
    expect(displayMonetizationValue(null, 'usd')).toBe('Unavailable');
  });
  it.each([undefined, null, NaN, Infinity, -5, '0', false, {}, []])('rejects malformed values %j', value => {
    expect(creatorMonetizationMetrics({
      earningsBalance: value, lifetimeEarnings: value, coinBalance: value,
      availableCoins: value, isFrozen: value,
    }, { stats: { giftsReceived: value } })).toMatchObject({
      recordedEarnings: null, lifetimeEarnings: null, totalCoins: null, availableCoins: null, giftsReceived: null,
    });
  });
  it('rejects fractional coin and gift counts', () => {
    expect(creatorMonetizationMetrics({ coinBalance: 1.5, availableCoins: 0.5 }, { stats: { giftsReceived: 1.2 } })).toMatchObject({
      totalCoins: null, availableCoins: null, giftsReceived: null,
    });
  });
  it('never equates global admission with payment or payout eligibility', () => {
    expect(creatorAdmissionSummary('paused', false).title).toBe('New monetization paused');
    expect(creatorAdmissionSummary('unavailable', false).title).toBe('Availability unverified');
    expect(creatorAdmissionSummary('checking', false).title).toBe('Checking availability');
    expect(creatorAdmissionSummary('allowed', true).title).toBe('Wallet restricted');
    expect(creatorAdmissionSummary('allowed', null).title).toBe('Wallet status unverified');
    expect(creatorAdmissionSummary('allowed', false).detail).toContain('its own eligibility');
  });
});
