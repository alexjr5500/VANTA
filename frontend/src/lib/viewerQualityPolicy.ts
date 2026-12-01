/** Experimental receiver-side quality cap, independent of provider SDK.
 * A cap is a maximum, not a promise of a decoded resolution. Unknown/lost
 * signals never cause an upgrade; audio is outside this policy.
 */
export type ViewerQualityCap = 'low' | 'medium' | 'high';
export type ViewerLink = 'excellent' | 'good' | 'poor' | 'lost' | 'unknown';

export function normalizeViewerLink(value: unknown): ViewerLink {
  return value === 'excellent' || value === 'good' || value === 'poor' || value === 'lost' ? value : 'unknown';
}

export class ViewerQualityPolicy {
  private cap: ViewerQualityCap = 'medium';
  private healthy = 0;
  private poor = 0;
  private lastSample: number | null = null;

  current(): ViewerQualityCap { return this.cap; }

  reset(): ViewerQualityCap {
    this.cap = 'medium';
    this.healthy = 0;
    this.poor = 0;
    this.lastSample = null;
    return this.cap;
  }

  /** Call at most once every two seconds. Long gaps discard old evidence
   * (background suspension, network handoff, or scheduler stalls). */
  sample(link: ViewerLink, now: number): ViewerQualityCap {
    if (!Number.isFinite(now) || (this.lastSample !== null && now - this.lastSample < 2000)) return this.cap;
    if (this.lastSample !== null && now - this.lastSample > 6000) {
      this.healthy = 0;
      this.poor = 0;
    }
    this.lastSample = now;
    if (link === 'lost') {
      this.healthy = 0;
      this.poor = 0;
      this.cap = 'low';
    } else if (link === 'poor') {
      this.healthy = 0;
      if (++this.poor >= 2) {
        this.cap = 'low';
        this.poor = 0;
      }
    } else if (link === 'good' || link === 'excellent') {
      this.poor = 0;
      if (++this.healthy >= 4) {
        this.cap = this.cap === 'low' ? 'medium' : 'high';
        this.healthy = 0;
      }
    } else {
      this.poor = 0;
      this.healthy = 0;
    }
    return this.cap;
  }
}
