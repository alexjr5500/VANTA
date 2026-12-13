import {describe,it,expect} from 'vitest';
import {parseDefaultSection} from './defaultSection';
describe('default section preferences', () => {
  it('allows only sections supported by the selected surface', () => {
    expect(parseDefaultSection('timeline','latest')).toBe('latest');
    expect(parseDefaultSection('timeline','following')).toBe('following');
    expect(parseDefaultSection('timeline','forYou')).toBe('forYou');
    expect(parseDefaultSection('timeline',null)).toBe('latest');
    expect(parseDefaultSection('explore','homes')).toBe('homes');
    expect(parseDefaultSection('live','popular')).toBe('popular');
    expect(parseDefaultSection('timeline','popular')).toBe('latest');
    expect(parseDefaultSection('live',null)).toBe('forYou');
  });
});
