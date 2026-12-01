import {randomUUID} from 'node:crypto';

const UPSTREAM='http://vanta-live-qa-backend.railway.internal:8080';
export function syntheticCredentials(env){
  if(env.QA_SYNTHETIC_PROVISION!=='required')return null;
  if(env.RAILWAY_PROJECT_ID!=='9351616a-94c7-463d-b72c-a37ad3e08204'||env.RAILWAY_ENVIRONMENT_ID!=='bd92d192-403d-48d5-96b9-43756cb8d91a'||env.QA_UPSTREAM!==UPSTREAM||env.QA_GATEWAY_MODE!=='locked')throw Error('Synthetic provisioning requires locked isolated QA');
  const host=env.QA_HOST_PASSWORD,viewer=env.QA_VIEWER_PASSWORD;
  const valid=p=>typeof p==='string'&&p.length>=24&&p.length<=64&&/[A-Z]/.test(p)&&/[a-z]/.test(p)&&/\d/.test(p)&&/[!@#$%^&*_-]/.test(p)&&!/(.)\1{2,}/.test(p)&&!/^(password|admin|12345|qwerty|letmein)/i.test(p);
  if(!valid(host)||!valid(viewer)||host===viewer||host===env.QA_ACCESS_SECRET||viewer===env.QA_ACCESS_SECRET)throw Error('Missing or invalid separate QA account passwords');
  return [
    {username:'vanta_qa_host',email:'vanta_qa_host@example.invalid',fullName:'VANTA QA Host',password:host},
    {username:'vanta_qa_viewer',email:'vanta_qa_viewer@example.invalid',fullName:'VANTA QA Viewer',password:viewer}
  ];
}
const assert=(condition)=>{if(!condition)throw Error('Synthetic acceptance condition failed')};
export async function provisionAndTest({config,accounts,base,cookie}){
  if(config.upstream!==UPSTREAM||!accounts||accounts.length!==2||!base.startsWith('http://127.0.0.1:'))throw Error('Invalid synthetic test scope');
  let stage='account provisioning',streamId,host,viewer;
  const tokens=[];
  async function call(url,method,payload,token,viaGateway=true){
    const response=await fetch(url,{method,headers:{Origin:config.origin,'Content-Type':'application/json',...(viaGateway?{Cookie:cookie}:{}),...(token?{Authorization:'Bearer '+token}:{})},...(payload!==undefined?{body:JSON.stringify(payload)}:{}),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)});
    let data=null;try{data=await response.json()}catch{}
    return {status:response.status,data};
  }
  const api=(path,method='GET',payload,token)=>call(base+path,method,payload,token);
  async function ensureAccount(account){
    // Registration is private only; public gateway still denies it. A duplicate
    // account must authenticate using the owner-supplied password; never reset it.
    const result=await call(config.upstream+'/api/auth/register','POST',{...account,dateOfBirth:'1995-01-01'},undefined,false);
    assert([201,409].includes(result.status));
    if(result.status===201){
      assert(result.data?.user?.username===account.username&&result.data?.user?.email===account.email&&typeof result.data?.token==='string');
      tokens.push(result.data.token);
    }
    const login=await api('/api/auth/login','POST',{identifier:account.username,password:account.password,rememberMe:false});
    assert(login.status===200&&typeof login.data?.token==='string'&&login.data?.user?.username===account.username&&login.data?.user?.email===account.email&&login.data?.user?.role==='USER'&&login.data?.user?.status==='ACTIVE'&&typeof login.data?.user?.id==='string');
    tokens.push(login.data.token);
    return {token:login.data.token,id:login.data.user.id};
  }
  try{
    host=await ensureAccount(accounts[0]);
    viewer=await ensureAccount(accounts[1]);assert(host.id!==viewer.id);
    console.log('QA_SYNTHETIC PASS two ordinary synthetic accounts and JWT login');
    stage='stream creation';
    const created=await api('/api/live/start','POST',{title:'Internal QA smoke '+randomUUID(),category:'QA Test',allowGifts:false,allowPK:false,allowGuests:false,recordingEnabled:false},host.token);
    assert(created.status===201&&typeof created.data?.stream?.id==='string');
    streamId=created.data.stream.id;
    assert(/^[a-zA-Z0-9_-]+$/.test(streamId)&&created.data.stream.hostId===host.id&&typeof created.data.stream.liveKitRoom==='string'&&created.data.stream.active===true);
    const room=created.data.stream.liveKitRoom;
    console.log('QA_SYNTHETIC PASS test LiveKit room creation via real VANTA API');
    stage='viewer join';
    const joined=await api('/api/live/'+streamId+'/join','POST',{},viewer.token);assert(joined.status===200);
    stage='media token roles';
    const ht=await api('/api/live/'+streamId+'/host-token','GET',undefined,host.token);
    const vt=await api('/api/live/'+streamId+'/viewer-token','GET',undefined,viewer.token);
    const denied=await api('/api/live/'+streamId+'/host-token','GET',undefined,viewer.token);
    const claims=t=>JSON.parse(Buffer.from(t.split('.')[1],'base64url').toString('utf8'));
    assert(ht.status===200&&vt.status===200&&[400,401,403].includes(denied.status));
    const h=claims(ht.data.token),v=claims(vt.data.token);
    assert(h.video?.room===room&&v.video?.room===room&&h.sub===host.id&&v.sub===viewer.id&&h.video?.canPublish===true&&v.video?.canPublish===false&&v.video?.canSubscribe===true);
    console.log('QA_SYNTHETIC PASS host/viewer LiveKit grants and privilege denial');
    stage='chat';
    const message='QA synthetic message '+randomUUID();
    const sent=await api('/api/live/'+streamId+'/message','POST',{message},viewer.token);
    assert(sent.status===201&&sent.data?.chatMessage);
    const read=await api('/api/live/'+streamId+'/chat','GET',undefined,host.token);
    assert(read.status===200&&JSON.stringify(read.data).includes(message));
    console.log('QA_SYNTHETIC PASS chat write/read through real backend');
    stage='leave';
    assert((await api('/api/live/'+streamId+'/leave','POST',{},viewer.token)).status===200);
    stage='stream teardown';
    assert((await api('/api/live/'+streamId+'/end','POST',{},host.token)).status===200);
    streamId=undefined;
    console.log('QA_SYNTHETIC PASS viewer leave and livestream end');
  }catch{
    console.error('QA_SYNTHETIC FAIL '+stage+' (details withheld)');
    throw Error('Synthetic QA acceptance failed');
  }finally{
    if(streamId&&host&&/^[a-zA-Z0-9_-]+$/.test(streamId)){
      try{if((await api('/api/live/'+streamId+'/end','POST',{},host.token)).status!==200)throw Error('cleanup');}catch{console.error('QA_SYNTHETIC cleanup not confirmed; backend stale-stream sweeper required');}
    }
    for(const token of tokens){try{await api('/api/auth/logout','POST',{},token)}catch{}}
  }
}
