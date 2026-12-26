import { API_BASE_URL, authHeaders } from './api';
export type KlipyReference = {kind:'gif'|'sticker';id:string;slug:string};
export type RemoteExpression = KlipyReference & {name:string;preview:string;media:string;attribution?:string;query:string};
export type ExpressionCatalog = {items:RemoteExpression[];hasMore:boolean};
type Config = {appKey:string;customerId:string};
const HOSTS = new Set(['static.klipy.com','static1.klipy.com','static2.klipy.com']);
const slugFormat = /^[a-zA-Z0-9_-]{1,200}$/;
export function safeKlipyUrl(raw:unknown): string | undefined {
  if (typeof raw !== 'string' || raw.length > 4096 || /[\x00-\x20\x7f]/.test(raw)) return;
  try { const u = new URL(raw); if (u.protocol==='https:' && HOSTS.has(u.hostname) && !u.username && !u.password && !u.port && !u.hash) return raw; } catch {}
}
export function parseKlipyReference(raw:unknown):KlipyReference|undefined {
  if(typeof raw !== 'string' || raw.length>512) return;
  try { const o=JSON.parse(raw); if(o && Object.keys(o).sort().join(',')==='id,kind,slug' && (o.kind==='gif'||o.kind==='sticker') && typeof o.id==='string' && /^[1-9][0-9]{0,19}$/.test(o.id) && typeof o.slug==='string' && slugFormat.test(o.slug)) return {kind:o.kind,id:o.id,slug:o.slug}; } catch {}
}
export const referenceOf = (item:KlipyReference):KlipyReference => ({kind:item.kind,id:item.id,slug:item.slug});
async function clientConfig(token:string, signal:AbortSignal):Promise<Config|null> {
  const r=await fetch(API_BASE_URL+'/api/expressions/config',{headers:authHeaders(token),cache:'no-store',signal});
  if(r.status===404) return null;
  if(!r.ok) throw Error('KLIPY unavailable');
  const c=await r.json();
  if(!c || typeof c.appKey!=='string' || !/^[a-zA-Z0-9_-]{8,200}$/.test(c.appKey) || typeof c.customerId!=='string' || !/^[a-f0-9]{64}$/.test(c.customerId)) throw Error('Invalid KLIPY configuration');
  return c;
}
const endpoint=(c:Config,kind:KlipyReference['kind'],method:string)=>'https://api.klipy.com/api/v1/'+encodeURIComponent(c.appKey)+'/'+(kind==='gif'?'gifs':'stickers')+'/'+method;
async function providerJson(url:string,signal:AbortSignal) {
  const r=await fetch(url,{credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',signal});
  if(!r.ok) throw Error('KLIPY unavailable');
  const data=await r.json();
  if(data?.result!==true) throw Error('Invalid KLIPY response');
  return data.data;
}
export function normalizeCatalogItems(raw:unknown,kind:KlipyReference['kind'],query=''):RemoteExpression[] {
  if(!Array.isArray(raw)) return [];
  const seen=new Set<string>();
  return raw.slice(0,50).flatMap(item=>{
    if(!item || (item.type && item.type!==kind) || !Number.isSafeInteger(item.id) || item.id<1 || typeof item.slug!=='string' || !slugFormat.test(item.slug) || seen.has(String(item.id))) return [];
    const variants=['hd','md','sm','xs'].flatMap(size=>['gif','webp','jpg'].map(format=>item.file?.[size]?.[format])).filter(m=>m && safeKlipyUrl(m.url) && Number.isSafeInteger(m.size) && m.size>0 && m.size<=8*1024*1024 && m.width>0 && m.height>0 && m.width<=2048 && m.height<=2048);
    if(!variants.length) return [];
    seen.add(String(item.id));
    const attribution=typeof item.username==='string'?item.username.slice(0,100):typeof item.source==='string'?item.source.slice(0,100):undefined;
    return [{kind,id:String(item.id),slug:item.slug,name:typeof item.title==='string'?item.title.slice(0,120):'KLIPY '+kind,media:variants[0].url,preview:variants[variants.length-1].url,attribution,query}];
  });
}
export async function fetchExpressionCatalog(token:string,kind:KlipyReference['kind'],query:string,page:number,signal:AbortSignal):Promise<ExpressionCatalog|null> {
  if(!Number.isInteger(page)||page<1||page>10||query.length>80||/[\x00-\x1f\x7f]/.test(query)) throw Error('Invalid search');
  const c=await clientConfig(token,signal);if(!c) return null;
  const params=new URLSearchParams({page:String(page),per_page:'24',customer_id:c.customerId,content_filter:'high',format_filter:'gif,webp,jpg'});
  if(query.trim()) params.set('q',query.trim());
  const data=await providerJson(endpoint(c,kind,query.trim()?'search':'trending')+'?'+params,signal);
  if(!Array.isArray(data?.data)) throw Error('Invalid catalog');
  return {items:normalizeCatalogItems(data.data,kind,query.trim()),hasMore:page<10&&data.has_next===true};
}
export async function resolveKlipyReference(token:string,ref:KlipyReference,signal:AbortSignal) {
  if(!parseKlipyReference(JSON.stringify(ref))) throw Error('Invalid reference');
  const c=await clientConfig(token,signal);if(!c) return null;
  const data=await providerJson(endpoint(c,ref.kind,'items')+'?'+new URLSearchParams({slugs:ref.slug,content_filter:'high',format_filter:'gif,webp,jpg'}),signal);
  const items=normalizeCatalogItems(Array.isArray(data)?data:data?.data,ref.kind);
  return items.find(item=>item.id===ref.id&&item.slug===ref.slug)||null;
}
export async function notifyKlipyShare(token:string,item:RemoteExpression) {
  const signal=AbortSignal.timeout(8000);
  const c=await clientConfig(token,signal);if(!c) return;
  // No VANTA token, account ID, chat ID, recipient or media bytes leave VANTA.
  await fetch(endpoint(c,item.kind,'share/'+encodeURIComponent(item.slug)),{method:'POST',credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',headers:{'Content-Type':'application/json'},body:JSON.stringify({customer_id:c.customerId,q:item.query}),signal});
}
