import { describe, expect, it } from 'vitest';
import { normalizeViewerLink, ViewerQualityPolicy } from './viewerQualityPolicy';

describe('viewer quality cap policy', () => {
  it('starts at medium and requires four spaced healthy observations for high', () => {
    const p = new ViewerQualityPolicy();
    expect(p.current()).toBe('medium');
    for (const t of [0,2000,4000]) expect(p.sample('good',t)).toBe('medium');
    expect(p.sample('excellent',6000)).toBe('high');
  });
  it('drops promptly after repeated poor observations or reported loss', () => {
    const p = new ViewerQualityPolicy();
    for (const t of [0,2000,4000,6000]) p.sample('excellent',t);
    expect(p.sample('poor',8000)).toBe('high');
    expect(p.sample('poor',10000)).toBe('low');
    expect(p.reset()).toBe('medium');
    expect(p.sample('lost',12000)).toBe('low');
  });
  it('restores one level at a time', () => {
    const p = new ViewerQualityPolicy();
    p.sample('lost',0);
    for (const t of [2000,4000,6000]) expect(p.sample('good',t)).toBe('low');
    expect(p.sample('good',8000)).toBe('medium');
    for (const t of [10000,12000,14000]) expect(p.sample('excellent',t)).toBe('medium');
    expect(p.sample('excellent',16000)).toBe('high');
  });
  it('rejects rapid repeated samples, unknown values and stale evidence', () => {
    const p = new ViewerQualityPolicy();
    p.sample('good',0);
    for (let i=1;i<2000;i+=10) p.sample('good',i);
    expect(p.sample('good',2000)).toBe('medium');
    expect(p.sample('good',10000)).toBe('medium');
    expect(p.sample('good',12000)).toBe('medium');
    expect(p.sample('unknown',14000)).toBe('medium');
    expect(p.sample('good',16000)).toBe('medium');
    expect(p.sample('good',NaN)).toBe('medium');
    expect(normalizeViewerLink('not-an-sdk-value')).toBe('unknown');
    expect(normalizeViewerLink('lost')).toBe('lost');
  });
  it('does not downgrade after a single brief poor sample', () => {
    const p = new ViewerQualityPolicy();
    expect(p.sample('poor',0)).toBe('medium');
    expect(p.sample('good',2000)).toBe('medium');
    expect(p.sample('poor',4000)).toBe('medium');
    expect(p.sample('unknown',6000)).toBe('medium');
    expect(p.sample('poor',8000)).toBe('medium');
  });
});
