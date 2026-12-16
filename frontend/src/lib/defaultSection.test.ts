import {describe,it,expect} from 'vitest';
import {parseDefaultSection, SECTION_OPTIONS} from './defaultSection';
describe('default section preferences', () => {
  it('keeps timeline tab order independent of the default', () => {
    expect(SECTION_OPTIONS.timeline.map(item => item.value)).toEqual(['latest','forYou','following']);
  });
  it('allows only sections supported by the selected surface', () => {
    expect(parseDefaultSection('timeline','latest')).toBe('latest');
    expect(parseDefaultSection('timeline','following')).toBe('following');
    expect(parseDefaultSection('timeline','forYou')).toBe('forYou');
    expect(parseDefaultSection('timeline',null)).toBe('forYou');
    expect(parseDefaultSection('explore','homes')).toBe('homes');
    expect(parseDefaultSection('live','popular')).toBe('popular');
    expect(parseDefaultSection('timeline','popular')).toBe('forYou');
    expect(parseDefaultSection('live',null)).toBe('forYou');
  });
});
