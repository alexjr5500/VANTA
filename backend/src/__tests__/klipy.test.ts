import { boundedBody, catalog, downloadGif, grantMedia, readGrant, parseCatalogInput, safeKlipyUrl } from '../services/klipy';

const url = 'https://static.klipy.com/ii/example.gif';
describe('KLIPY expression catalog', () => {
  it('allows only the exact HTTPS media host', () => {
    expect(safeKlipyUrl(url)).toBe(url);
    for (const bad of ['http://static.klipy.com/a.gif', 'https://static.klipy.com.evil.example/a.gif', 'https://user@static.klipy.com/a.gif', 'https://static.klipy.com:444/a.gif', 'https://static.klipy.com/a.gif?key=x', 'https://127.0.0.1/a.gif']) expect(safeKlipyUrl(bad)).toBeUndefined();
  });
  it('binds media grants to the account and expiry and detects tampering', () => {
    const token = grantMedia('test-key', 'a', url, 1000);
    expect(readGrant('test-key', 'a', token, 1001)).toBe(url);
    expect(readGrant('test-key', 'b', token, 1001)).toBeUndefined();
    expect(readGrant('test-key', 'a', token + 'x', 1001)).toBeUndefined();
    expect(readGrant('test-key', 'a', token, 601000)).toBeUndefined();
  });
  it('validates catalog kind, search and pagination', () => {
    expect(parseCatalogInput({kind:'gif',query:' hello ',page:2})).toEqual({kind:'gif',query:'hello',page:2});
    for(const body of [{kind:'invalid'},{kind:'gif',page:11},{kind:'gif',query:'x'.repeat(81)},{kind:'gif',query:['x']}]) expect(parseCatalogInput(body)).toBeUndefined();
  });
  it('uses strict safety, pseudonymous customer ids and strips non-media and untrusted URL entries', async () => {
    let requested = '';
    const response = {result:true,data:{has_next:true,data:[
      {id:1,title:'Happy',file:{hd:{gif:{url,width:240,height:240,size:3000}}}},
      {id:2,title:'Advertisement',type:'ad',file:{hd:{gif:{url,width:240,height:240,size:3000}}}},
      {id:3,title:'Bad',file:{hd:{gif:{url:'https://evil.example/a.gif',width:240,height:240,size:3000}}}}
    ]}};
    const mock = (async (input: string | URL | Request) => { requested = String(input); return new Response(JSON.stringify(response)); }) as typeof fetch;
    const result = await catalog('key-for-test', 'private-account-id', {kind:'sticker',query:'love',page:1}, mock);
    const request = new URL(requested);
    expect(request.pathname).toBe('/api/v1/key-for-test/stickers/search');
    expect(request.searchParams.get('content_filter')).toBe('high');
    expect(requested).not.toContain('private-account-id');
    expect(result.items).toHaveLength(1);
    expect(result.items[0].preview).toBe(url);
    expect(readGrant('key-for-test','private-account-id',result.items[0].grant)).toBe(url);
    expect(result.hasMore).toBe(true);
  });
  it('rejects oversized response bodies and non-GIF downloads', async () => {
    await expect(boundedBody(new Response('12345'), 4)).rejects.toThrow();
    const mock = (async () => new Response('not a gif', {headers:{'content-type':'image/gif'}})) as typeof fetch;
    await expect(downloadGif(url,mock)).rejects.toThrow();
  });
});
