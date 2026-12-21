import { describe, expect, it } from 'vitest';
import { resolveDeviceAccountOrigin } from './deviceAccountOrigin';
const railway='vanta-frontend-production-26cc360d.up.railway.app';
const vercel='vanta-nu.vercel.app';
const marker={'sec-fetch-site':'same-origin','x-vanta-device-request':'1','x-forwarded-proto':'https'};
describe('production device account proxy public authority',()=>{
  it('uses the exact Railway public host instead of the internal Next listener',()=>{
    expect(resolveDeviceAccountOrigin(new Headers({...marker,host:railway}),'https://localhost:3000','GET')).toBe('https://'+railway);
    expect(resolveDeviceAccountOrigin(new Headers({...marker,host:'localhost:3000','x-forwarded-host':railway}),'https://localhost:3000','GET')).toBe('https://'+railway);
  });
  it('retains exact Vercel origin and POST proof',()=>{
    expect(resolveDeviceAccountOrigin(new Headers({...marker,host:vercel,origin:'https://'+vercel}),'https://'+vercel,'POST')).toBe('https://'+vercel);
  });
  it('rejects unknown hosts, conflicting public hosts, untrusted origins and insecure requests',()=>{
    expect(resolveDeviceAccountOrigin(new Headers({...marker,host:'attacker.example'}),'https://localhost:3000','GET')).toBeNull();
    expect(resolveDeviceAccountOrigin(new Headers({...marker,host:railway,'x-forwarded-host':vercel}),'https://localhost:3000','GET')).toBeNull();
    expect(resolveDeviceAccountOrigin(new Headers({...marker,host:railway,origin:'https://evil.example'}),'https://localhost:3000','POST')).toBeNull();
    expect(resolveDeviceAccountOrigin(new Headers({...marker,host:railway}),'https://localhost:3000','POST')).toBeNull();
    expect(resolveDeviceAccountOrigin(new Headers({...marker,host:railway,'sec-fetch-site':'cross-site'}),'https://localhost:3000','GET')).toBeNull();
    expect(resolveDeviceAccountOrigin(new Headers({...marker,host:railway,'x-forwarded-proto':'http'}),'http://localhost:3000','GET')).toBeNull();
    expect(resolveDeviceAccountOrigin(new Headers({...marker,host:railway+', '+vercel}),'https://localhost:3000','GET')).toBeNull();
  });
});
