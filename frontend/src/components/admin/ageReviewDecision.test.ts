import { describe, expect, it } from 'vitest';
import { ApiError } from '../../lib/api';
import { isSyntheticAgeReview, ageReviewDecisionError } from './ageReviewDecision';

describe('age review decision feedback', () => {
  it('identifies server-marked and legacy synthetic rows, never treating them as eligible', () => {
    expect(isSyntheticAgeReview({id:'ordinary',syntheticPilot:true})).toBe(true);
    expect(isSyntheticAgeReview({id:'synthetic-pilot-legacy'})).toBe(true);
    expect(isSyntheticAgeReview({id:'synthetic-pilot-legacy',syntheticPilot:false})).toBe(true);
    expect(isSyntheticAgeReview({id:'ordinary',syntheticPilot:false})).toBe(false);
  });
  it('explains rejection-only behavior for both API versions', () => {
    expect(ageReviewDecisionError(new ApiError(400,'anything',{code:'AGE_REVIEW_SYNTHETIC_REJECT_ONLY'}))).toContain('only be rejected');
    expect(ageReviewDecisionError(new ApiError(400,'Synthetic pilot cases can only be rejected.'))).toContain('only be rejected');
  });
  it('distinguishes permission, stale state and service errors without echoing sensitive server data', () => {
    expect(ageReviewDecisionError(new ApiError(403,'private detail'))).toContain('MFA');
    expect(ageReviewDecisionError(new ApiError(409,'private detail'))).toContain('Refresh');
    expect(ageReviewDecisionError(new ApiError(503,'private detail'))).toContain('unavailable');
    expect(ageReviewDecisionError(new Error('private detail'))).not.toContain('private detail');
  });
});
