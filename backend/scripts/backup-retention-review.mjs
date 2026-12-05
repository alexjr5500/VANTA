// Automatic review, not deletion authorization. Remote metadata alone cannot
// prove provenance, independent restore, legal holds or provider retention.
export function reviewRetention({nowMs,sets,retainDays=7}){
  if(!Number.isSafeInteger(nowMs)||nowMs<0||!Number.isInteger(retainDays)||retainDays<7||retainDays>365||!Array.isArray(sets))throw Error('Invalid retention review');
  const seen=new Set(),counts={};
  for(const s of sets){
    if(!s||!['production','production-db','production-media'].includes(s.scope)||typeof s.id!=='string'||!Number.isSafeInteger(s.completedAtMs)||s.completedAtMs<=0||s.completedAtMs>nowMs||seen.has(s.scope+'/'+s.id))throw Error('Invalid retention inventory');
    seen.add(s.scope+'/'+s.id);
    const group=counts[s.scope]??={total:0,olderThanPolicy:0,protected:0};
    group.total++;group.protected++;
    if(s.completedAtMs<nowMs-retainDays*86400000)group.olderThanPolicy++;
  }
  return {retainDays,scopes:counts,deletionAuthorized:false,deleteCandidates:[],reason:'independent_restore_and_hold_evidence_required'};
}

// Restore publication is separate from backup retention. A recovered copy may
// contain accounts erased after the snapshot. Never authorize public exposure
// from successful decryption/restore alone. These are required independently
// verified inputs, not an implementation of the erasure journal.
export function assessPrivacyRestoreRelease(evidence = {}) {
  const required = [
    ['isolatedRestoreVerified','isolated_restore_required'],
    ['postSnapshotErasureInventoryVerified','post_snapshot_erasure_inventory_required'],
    ['accountDeletionReplayVerified','account_deletion_replay_required'],
    ['mediaSuppressionVerified','media_suppression_required'],
    ['consentReplayVerified','consent_replay_required'],
    ['independentPrivacyVerification','independent_privacy_verification_required'],
  ];
  const issues = required.filter(([key]) => evidence[key] !== true).map(([,issue]) => issue);
  return { allowed: issues.length === 0, issues };
}
