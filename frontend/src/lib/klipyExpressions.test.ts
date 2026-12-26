import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchExpressionCatalog, normalizeCatalogItems, parseKlipyReference, referenceOf, resolveKlipyReference, safeKlipyUrl } from './klipyExpressions';
const url='https://static1.klipy.com/test.gif?delivery=abc%2Bxyz';
const fixture={type:'gif',id:7,slug:'happy-7',title:'Happy',file:{hd:{gif:{url,width:160,height:160,size:1000}}}};
const conf={appKey:'test-client-key',customerId:'a'.repeat(64)};
afterEach(()=>vi.unstubAllGlobals());
describe('free KLIPY client requests',()=>{
 it('preserves exact URLs and rejects untrusted hosts, ads and invalid media',()=>{
   expect(safeKlipyUrl(url)).toBe(url);
   for(const invalid of ['http://static1.klipy.com/a.gif','https://static1.klipy.com.evil.example/a.gif','https://username@static.klipy.com/a.gif','https://static.klipy.com:444/a.gif']) expect(safeKlipyUrl(invalid)).toBeUndefined();
   expect(normalizeCatalogItems([fixture,{...fixture,type:'ad',id:8},{...fixture,id:9,file:{hd:{gif:{url:'https://evil.test/a',width:100,height:100,size:100}}}}],'gif')).toHaveLength(1);
 });
 it('direct catalog does not send VANTA credentials to provider; references have no bytes or URLs',async()=>{
   const fetcher=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify(conf))).mockResolvedValueOnce(new Response(JSON.stringify({result:true,data:{data:[fixture],has_next:true}})));
   vi.stubGlobal('fetch',fetcher);
   const result=await fetchExpressionCatalog('private-auth-token','gif','happy',1,new AbortController().signal);
   expect(result?.items[0].media).toBe(url);
   expect(referenceOf(result!.items[0])).toEqual({kind:'gif',id:'7',slug:'happy-7'});
   const [provider,opts]=fetcher.mock.calls[1];
   expect(new URL(provider).origin).toBe('https://api.klipy.com');
   expect(new URL(provider).searchParams.get('content_filter')).toBe('high');
   expect(JSON.stringify([provider,opts])).not.toContain('private-auth-token');
   expect(opts.credentials).toBe('omit');expect(opts.cache).toBe('no-store');
 });
 it('returns disabled without contacting provider; lookup rejects switched ID',async()=>{
   const f=vi.fn().mockResolvedValueOnce(new Response(null,{status:404}));
   vi.stubGlobal('fetch',f);
   expect(await fetchExpressionCatalog('private','gif','',1,new AbortController().signal)).toBeNull();
   expect(f).toHaveBeenCalledTimes(1);
   f.mockResolvedValueOnce(new Response(JSON.stringify(conf))).mockResolvedValueOnce(new Response(JSON.stringify({result:true,data:[{...fixture,id:8}]})));
   expect(await resolveKlipyReference('private',{kind:'gif',id:'7',slug:'happy-7'},new AbortController().signal)).toBeNull();
   expect(parseKlipyReference(JSON.stringify({kind:'gif',id:'7',slug:'happy-7',url}))).toBeUndefined();
 });
});
