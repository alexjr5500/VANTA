import { createHash, KeyObject, verify } from 'node:crypto';

/** Candidate internal reconciler envelope, NOT a payment-provider API
 * signature or evidence that funds settled. The deployment must pin a
 * separately trusted Ed25519 public key; no key supplied by a report caller.
 * A real reconciler must independently fetch/authenticate provider evidence
 * before signing. No production config, endpoint or key is installed. */
export type FundingReportPurpose = 'COIN_SETTLEMENT' | 'SETTLEMENT_ADJUSTMENT';
export type FundingReportEnvelope = Readonly<{version:1;purpose:FundingReportPurpose;keyId:string;payload:string;signature:string}>;
export type FundingReportTrust = Readonly<{keyId:string;publicKey:KeyObject}>;
export function fundingReportSigningBytes(purpose:FundingReportPurpose,keyId:string,payload:string) {
  if(!['COIN_SETTLEMENT','SETTLEMENT_ADJUSTMENT'].includes(purpose) || !/^[A-Za-z0-9._-]{1,80}$/.test(keyId) ||
      typeof payload!=='string' || Buffer.byteLength(payload,'utf8')>16384 || !payload.length) throw new Error('Invalid funding report envelope');
  return Buffer.from('VANTA-FUNDING-REPORT/v1\n'+purpose+'\n'+keyId+'\n'+payload,'utf8');
}
export function authenticateFundingReport(envelope:FundingReportEnvelope,purpose:FundingReportPurpose,trust:FundingReportTrust) {
  if(envelope.version!==1 || envelope.purpose!==purpose || envelope.keyId!==trust.keyId ||
      trust.publicKey.type!=='public' || trust.publicKey.asymmetricKeyType!=='ed25519' ||
      typeof envelope.signature!=='string' || !/^[A-Za-z0-9_-]{86}$/.test(envelope.signature)) {
    throw new Error('Untrusted funding report signature or purpose');
  }
  const bytes=fundingReportSigningBytes(purpose,envelope.keyId,envelope.payload);
  const signature=Buffer.from(envelope.signature,'base64url');
  if(signature.length!==64 || signature.toString('base64url')!==envelope.signature || !verify(null,bytes,trust.publicKey,signature)) {
    throw new Error('Untrusted funding report signature');
  }
  const parsed:unknown=JSON.parse(envelope.payload);
  if(!parsed || typeof parsed!=='object' || Array.isArray(parsed)) throw new Error('Invalid funding report payload');
  return {payload:parsed as Record<string,unknown>,keyId:envelope.keyId,payloadDigest:createHash('sha256').update(bytes).digest('hex')};
}
