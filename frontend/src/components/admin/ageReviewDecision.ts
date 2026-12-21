import { ApiError } from '../../lib/api';

// Preserve rejection-only behavior across rolling frontend/backend deployments.
export function isSyntheticAgeReview(review: { id: string; syntheticPilot?: boolean }): boolean {
  return review.syntheticPilot === true || review.id.startsWith('synthetic-pilot-');
}

// Only display controlled messages: never render raw API errors or evidence.
export function ageReviewDecisionError(cause: unknown): string {
  if (cause instanceof ApiError) {
    if (cause.statusCode === 400 && (cause.data?.code === 'AGE_REVIEW_SYNTHETIC_REJECT_ONLY' || cause.message === 'Synthetic pilot cases can only be rejected.')) return 'Synthetic QA reviews can only be rejected. They cannot restore account eligibility.';
    if (cause.statusCode === 400) return 'Confirm the evidence review and check the verified date of birth.';
    if (cause.statusCode === 401 || cause.statusCode === 403) return 'Review decision not authorized. Verify your admin session, permissions and MFA.';
    if (cause.statusCode === 409 || cause.statusCode === 404) return 'Review is no longer eligible or evidence has changed. Refresh the queue and reopen the evidence before retrying.';
    if (cause.statusCode === 503) return 'Review service unavailable. Refresh the queue before retrying.';
  }
  return 'Unable to confirm the review decision. Refresh the queue before retrying.';
}
