import {describe,it,expect} from 'vitest';
import {networkPolicyAllows,mediaAutoplay,reducedPublicMedia,compactPostImagePreview} from './mediaNetworkPolicy';
describe('network policies',()=>{
  it('preserves existing behavior until configured',()=>{expect(networkPolicyAllows('legacy',false,true)).toBe(true);expect(networkPolicyAllows('invalid',true,false)).toBe(false);});
  it('requires a confirmed wifi connection and respects never',()=>{expect(networkPolicyAllows('wifi',false,true)).toBe(false);expect(networkPolicyAllows('wifi',true,false)).toBe(true);expect(networkPolicyAllows('never',true,true)).toBe(false);expect(networkPolicyAllows('always',false,false)).toBe(true);});
  it('data saver takes precedence over autoplay',()=>{expect(mediaAutoplay('always',true,true,true)).toBe(false);expect(mediaAutoplay('always',false,false,false)).toBe(true);});
  it('only derives reduced public versioned media',()=>{expect(reducedPublicMedia('https://res.cloudinary.com/demo/image/upload/v123/photo.jpg','image')).toContain('/c_limit,w_640,q_auto:low/v123/');for(const url of ['https://res.cloudinary.com/demo/image/authenticated/v123/photo.jpg','https://res.cloudinary.com/demo/image/upload/s--abc--/v123/photo.jpg','https://res.cloudinary.com/demo/image/upload/v123/photo.jpg?token=abc','https://example.org/image/upload/v123/photo.jpg'])expect(reducedPublicMedia(url,'image')).toBe(url);});
});


describe('compact post previews', () => {
  const photo = 'https://res.cloudinary.com/demo/image/upload/v123/vanta/post-image/sample.jpg';
  it('only derives a bounded preview for eligible public VANTA post photos', () => {
    expect(compactPostImagePreview(photo, true)).toBe('https://res.cloudinary.com/demo/image/upload/c_limit,w_32,h_32,q_30,f_webp/v123/vanta/post-image/sample.jpg');
    expect(compactPostImagePreview(photo, false)).toBe('');
  });
  it.each([
    photo + '?token=abc', photo + '#fragment',
    photo.replace('/upload/', '/authenticated/'),
    photo.replace('/upload/', '/upload/s--signature--/'),
    photo.replace('/upload/', '/upload/c_scale,w_100/'),
    photo.replace('/post-image/', '/message/'),
    photo.replace('/post-image/', '/post-image/../post-image/'),
    photo.replace('/post-image/', '/post-image/%2e%2e/'),
    photo.replace('res.cloudinary.com', 'res.cloudinary.com.evil.example'),
    photo.replace('https:', 'http:'), photo.replace('.jpg', '.gif'),
    'blob:photo', '/uploads/photo.jpg', 'data:image/png;base64,abc',
  ])('does not derive a preview from %s', source => {
    expect(compactPostImagePreview(source, true)).toBe('');
  });
});
