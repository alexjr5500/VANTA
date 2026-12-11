import { describe, expect, test } from '@jest/globals';
import { FundingLot, planFundedGift } from '../services/funding-allocation.model';

const purchase = (coins=100, backingCents=100): FundingLot => ({id:'purchase',kind:'SETTLED_PURCHASE',coins,backingCents,disputed:false});
const promo: FundingLot = {id:'promo',kind:'PROMOTIONAL',coins:100,backingCents:0,disputed:false};
const legacy: FundingLot = {id:'legacy',kind:'LEGACY_UNKNOWN',coins:100,backingCents:0,disputed:false};

describe('proposed funded gift allocation', () => {
  test('existing gift rates are preserved for fully funded coins without copying cash backing', () => {
    const plan=planFundedGift([purchase()],[{lotId:'purchase',coins:100}],100);
    expect(plan).toMatchObject({eligibleCoins:100,creatorEarningsCents:66,recycledGiftCoins:70,recycledGiftBackingCents:0,consumedBackingCents:100,unallocatedConsumedBackingCents:34,remainingLots:[]});
  });
  test('promotional and unknown balances yield no cash earnings', () => {
    const plan=planFundedGift([promo,legacy],[{lotId:'promo',coins:40},{lotId:'legacy',coins:60}],100);
    expect(plan).toMatchObject({eligibleCoins:0,creatorEarningsCents:0,recycledGiftCoins:70});
  });
  test('mixed spending credits only eligible coins and floors the existing cash rule per gift', () => {
    const plan=planFundedGift([purchase(),promo],[{lotId:'purchase',coins:32},{lotId:'promo',coins:68}],100);
    expect(plan).toMatchObject({eligibleCoins:32,creatorEarningsCents:20,recycledGiftCoins:70});
    expect(plan.remainingLots).toEqual([{...purchase(),coins:68,backingCents:68},{...promo,coins:32}]);
  });
  test('multi-account recycling cannot generate new cash credits', () => {
    let coins=planFundedGift([purchase()],[{lotId:'purchase',coins:100}],100).recycledGiftCoins;
    let credits=0;
    for(let i=0;i<20 && coins>0;i++){
      const recycled:FundingLot={id:'recycled-'+i,kind:'RECYCLED_GIFT',coins,backingCents:0,disputed:false};
      const plan=planFundedGift([recycled],[{lotId:recycled.id,coins}],coins);
      credits+=plan.creatorEarningsCents;coins=plan.recycledGiftCoins;
    }
    expect(credits).toBe(0);
  });
  test('partial consumption conserves integer backing and does not mutate its inputs', () => {
    const lot=Object.freeze(purchase(7,9));
    const first=planFundedGift([lot],[{lotId:'purchase',coins:3}],3);
    const second=planFundedGift(first.remainingLots,[{lotId:'purchase',coins:4}],4);
    expect(first.consumedBackingCents+second.consumedBackingCents).toBe(9);
    expect(first.creatorEarningsCents+second.creatorEarningsCents).toBeLessThanOrEqual(9);
    expect(second.remainingLots).toEqual([]);
    expect(lot.coins).toBe(7);
    expect(lot.backingCents).toBe(9);
  });
  test('a fully consumed source cannot be used again in the returned state', () => {
    const plan=planFundedGift([purchase()],[{lotId:'purchase',coins:100}],100);
    expect(()=>planFundedGift(plan.remainingLots,[{lotId:'purchase',coins:100}],100)).toThrow('Unavailable');
  });
  test('disputed backing and insufficient cash backing fail closed', () => {
    expect(()=>planFundedGift([{...purchase(),disputed:true}],[{lotId:'purchase',coins:100}],100)).toThrow('disputed');
    expect(()=>planFundedGift([purchase(100,60)],[{lotId:'purchase',coins:100}],100)).toThrow('Insufficient verified cash backing');
  });
  test('rejects duplicate lots and allocations, overdraw, forged nonpurchase backing and mismatched cost', () => {
    expect(()=>planFundedGift([purchase(),purchase()],[{lotId:'purchase',coins:100}],100)).toThrow('duplicate funding lot');
    expect(()=>planFundedGift([purchase()],[{lotId:'purchase',coins:50},{lotId:'purchase',coins:50}],100)).toThrow('duplicate funding allocation');
    expect(()=>planFundedGift([purchase()],[{lotId:'purchase',coins:101}],101)).toThrow('Unavailable');
    expect(()=>planFundedGift([{...promo,backingCents:100}],[{lotId:'promo',coins:100}],100)).toThrow('Invalid');
    expect(()=>planFundedGift([purchase()],[{lotId:'purchase',coins:10}],100)).toThrow('match gift cost');
  });
  test('rejects fractional, negative, nonfinite and overflowing amounts', () => {
    for(const bad of [0,-1,1.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1]){
      expect(()=>planFundedGift([purchase()],[{lotId:'purchase',coins:bad}],100)).toThrow();
      expect(()=>planFundedGift([purchase(bad)],[{lotId:'purchase',coins:100}],100)).toThrow();
    }
    expect(()=>planFundedGift([purchase(100,-1)],[{lotId:'purchase',coins:100}],100)).toThrow();
    expect(()=>planFundedGift([purchase(Number.MAX_SAFE_INTEGER),{...promo,coins:1}],[{lotId:'purchase',coins:Number.MAX_SAFE_INTEGER},{lotId:'promo',coins:1}],Number.MAX_SAFE_INTEGER)).toThrow('overflow');
  });
});
