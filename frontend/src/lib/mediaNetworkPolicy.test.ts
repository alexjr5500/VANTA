import {describe,it,expect} from 'vitest';
import {networkPolicyAllows,mediaAutoplay,reducedPublicMedia} from './mediaNetworkPolicy';
describe('network policies',()=>{
  it('preserves existing behavior until configured',()=>{expect(networkPolicyAllows('legacy',false,true)).toBe(true);expect(networkPolicyAllows('invalid',true,false)).toBe(false);});
  it('requires a confirmed wifi connection and respects never',()=>{expect(networkPolicyAllows('wifi',false,true)).toBe(false);expect(networkPolicyAllows('wifi',true,false)).toBe(true);expect(networkPolicyAllows('never',true,true)).toBe(false);expect(networkPolicyAllows('always',false,false)).toBe(true);});
  it('data saver takes precedence over autoplay',()=>{expect(mediaAutoplay('always',true,true,true)).toBe(false);expect(mediaAutoplay('always',false,false,false)).toBe(true);});
  it('only derives reduced public versioned media',()=>{expect(reducedPublicMedia('https://res.cloudinary.com/demo/image/upload/v123/photo.jpg','image')).toContain('/c_limit,w_640,q_auto:low/v123/');for(const url of ['https://res.cloudinary.com/demo/image/authenticated/v123/photo.jpg','https://res.cloudinary.com/demo/image/upload/s--abc--/v123/photo.jpg','https://res.cloudinary.com/demo/image/upload/v123/photo.jpg?token=abc','https://example.org/image/upload/v123/photo.jpg'])expect(reducedPublicMedia(url,'image')).toBe(url);});
});
