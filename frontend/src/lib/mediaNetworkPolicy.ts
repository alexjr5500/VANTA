export type NetworkPolicy = 'always'|'wifi'|'never'|'legacy';
export const NETWORK_POLICY_DEFAULTS = {imagePolicy:'legacy',videoPolicy:'legacy',autoplayPolicy:'legacy'};
export function parseNetworkPolicy(value:unknown):NetworkPolicy {
  return value==='always'||value==='wifi'||value==='never'?value:'legacy';
}
export function networkPolicyAllows(value:unknown,wifi:boolean,legacy:boolean):boolean {
  switch(parseNetworkPolicy(value)){
    case 'always':return true;
    case 'wifi':return wifi;
    case 'never':return false;
    default:return legacy;
  }
}
export function mediaAutoplay(value:unknown,wifi:boolean,legacy:boolean,saver:boolean):boolean{
  return !saver&&networkPolicyAllows(value,wifi,legacy);
}
/** Only rewrite untransformed, unsigned public Cloudinary uploads. Do not touch private or signed URLs. */
export function reducedPublicMedia(source:string,kind:'image'|'video'):string{
  try{
    const url=new URL(source);
    if(url.protocol!=='https:'||url.hostname!=='res.cloudinary.com'||url.port||url.username||url.password||url.search||url.hash)return source;
    const pattern=new RegExp('^/([A-Za-z0-9_-]+)/'+kind+'/upload/(v[0-9]+/[^?#]+)$');
    const match=url.pathname.match(pattern);
    if(!match)return source;
    return url.origin+'/'+match[1]+'/'+kind+'/upload/'+(kind==='image'?'c_limit,w_640,q_auto:low':'c_limit,w_640,q_auto:low')+'/'+match[2];
  }catch{return source;}
}

/** Tiny preview for a versioned, public VANTA post photo. Never send private,
 * signed, externally hosted or already-transformed URLs to a new CDN endpoint. */
export function compactPostImagePreview(source: string, eligible: boolean): string {
  if (!eligible) return '';
  const match = /^https:\/\/res\.cloudinary\.com\/([A-Za-z0-9_-]+)\/image\/upload\/(v\d+\/vanta\/post-image\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.(?:jpe?g|png|webp|avif))$/.exec(source);
  return match ? `https://res.cloudinary.com/${match[1]}/image/upload/c_limit,w_32,h_32,q_30,f_webp/${match[2]}` : '';
}
