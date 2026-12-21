/** Owner-scoped post drafts; never infer ownership of legacy global drafts. */
export function postDraftStorageKey(userId: string): string {
  if (!userId || !userId.trim()) throw new Error('Draft owner required');
  return 'vanta_drafts:owner:' + encodeURIComponent(userId);
}
