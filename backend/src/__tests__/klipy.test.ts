import { klipyClientConfig, parseKlipyReference } from '../services/klipy';

describe('KLIPY reference-only integration', () => {
  const env = {NODE_ENV:'test',KLIPY_DIRECT_ENABLED:'true',KLIPY_CLIENT_APP_KEY:'synthetic-app-key',KLIPY_CUSTOMER_ID_SECRET:'a'.repeat(64),KLIPY_API_KEY:'old-backend-key'};
  it('requires separate client key, secret and explicit production approval', () => {
    expect(klipyClientConfig('user',{})).toBeUndefined();
    expect(klipyClientConfig('user',{...env,KLIPY_CLIENT_APP_KEY:undefined})).toBeUndefined();
    expect(klipyClientConfig('user',{...env,KLIPY_CUSTOMER_ID_SECRET:'bad'})).toBeUndefined();
    expect(klipyClientConfig('user',{...env,NODE_ENV:'production'})).toBeUndefined();
    expect(klipyClientConfig('user',{...env,NODE_ENV:'production',KLIPY_DIRECT_PRODUCTION_APPROVED:'true'})).toBeDefined();
  });
  it('never discloses original identity, old key or pseudonym secret', () => {
    const a=klipyClientConfig('real-private-user-id',env)!;
    expect(a).toEqual({appKey:'synthetic-app-key',customerId:expect.stringMatching(/^[a-f0-9]{64}$/)});
    expect(a).toEqual(klipyClientConfig('real-private-user-id',env));
    expect(a.customerId).not.toEqual(klipyClientConfig('user-b',env)?.customerId);
    expect(JSON.stringify(a)).not.toContain('real-private-user-id');
    expect(JSON.stringify(a)).not.toContain('old-backend-key');
  });
  it('persists IDs and slugs only; reject media URLs, bytes and malformed refs', () => {
    const ref={kind:'gif',id:'123',slug:'example-gif'};
    expect(parseKlipyReference(JSON.stringify(ref))).toEqual(ref);
    for(const invalid of [{...ref,url:'https://static.klipy.com/a.gif'},{...ref,id:'0'},{...ref,slug:'evil/slug'},{...ref,kind:'ad'},{...ref,file:'data:image/gif;base64,abc'},{...ref,id:123}]) expect(parseKlipyReference(JSON.stringify(invalid))).toBeUndefined();
  });
});
