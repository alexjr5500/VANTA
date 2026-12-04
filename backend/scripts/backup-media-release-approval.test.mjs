import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { authorizeMediaRevision, mediaRevisionMode } from './backup-media-release-approval.mjs';

const revision='a'.repeat(40),tip='b'.repeat(40),repoId=1355312671;
const names=[
  ['Frontend lint, tests and production build','Backend security regression tests','Backend TypeScript production build',
   'Durable queue PostgreSQL integration and concurrency','Durable media handlers and real FFmpeg integration',
   'Redis cache adapter integration','Staging load harness safety tests (no external traffic)',
   'Disposable PostgreSQL streaming replica and fenced failover','Disposable VANTA schema backup and media restore',
   'Backup runtime dependency lock and image','Disposable backup maintenance and volume rollback rehearsal','Production API image build and runtime contract'],
  ['Scan all reachable Git history','Audit frontend and backend dependencies'],
];
const paths=['.github/workflows/vanta-pr-checks.yml','.github/workflows/secret-scan.yml'];
const ids=[401683163,410380566];
const raw=Buffer.from('synthetic reviewed workflow');
const pin=createHash('sha256').update(raw).digest('hex');
const env={RAILWAY_GIT_COMMIT_SHA:revision,VANTA_MEDIA_BACKUP_EXPECTED_SHA:revision,
  VANTA_MEDIA_BACKUP_REVISION_MODE:'github-ci',VANTA_MEDIA_BACKUP_RELEASE_READ_TOKEN:'fixture',
  VANTA_MEDIA_BACKUP_CI_WORKFLOW_SHA256:pin,VANTA_MEDIA_BACKUP_SECURITY_WORKFLOW_SHA256:pin};
function fixture({ mutate=(path,value)=>value, branchSha=revision }={}){
  return async (url,options)=>{
    const u=new URL(url),p=u.pathname.replace('/repos/alexjr5500/VANTA','');
    assert.equal(u.origin,'https://api.github.com');
    assert.equal(options.method,'GET');assert.equal(options.redirect,'error');
    assert.equal(options.headers.Authorization,'Bearer fixture');
    let value;
    if(p==='')value={id:repoId,full_name:'alexjr5500/VANTA',default_branch:'main'};
    else if(p==='/branches/main')value={name:'main',protected:true,commit:{sha:branchSha}};
    else if(p.startsWith('/compare/')){assert.equal(p,'/compare/'+revision+'...'+tip);value={status:'ahead',merge_base_commit:{sha:revision}};}
    else if(p.startsWith('/contents/')){
      assert.equal(u.searchParams.get('ref'),revision);
      value={type:'file',path:p.slice(10),encoding:'base64',content:raw.toString('base64'),size:raw.length};
    } else if(p.startsWith('/actions/workflows/')){
      const i=ids.indexOf(Number(p.split('/')[3]));assert.ok(i>=0);
      assert.equal(u.searchParams.get('head_sha'),revision);
      assert.equal(u.searchParams.get('event'),'push');assert.equal(u.searchParams.get('branch'),'main');
      value={total_count:1,workflow_runs:[{id:100+i,run_attempt:1,workflow_id:ids[i],path:paths[i],
        event:'push',head_branch:'main',head_sha:revision,repository:{id:repoId},head_repository:{id:repoId},status:'completed',conclusion:'success'}]};
    } else if(p.startsWith('/actions/runs/')){
      const run=Number(p.split('/')[3]),i=run-100;assert.ok(i===0||i===1);
      assert.equal(p,'/actions/runs/'+run+'/attempts/1/jobs');
      value={total_count:names[i].length,jobs:names[i].map(name=>({name,run_id:run,head_sha:revision,status:'completed',conclusion:'success'}))};
    } else throw Error('unexpected route');
    const result=mutate(p,value);
    return result instanceof Response?result:Response.json(result);
  };
}
test('manual mode remains exact and default, and never requests GitHub',async()=>{
  const e={RAILWAY_GIT_COMMIT_SHA:revision,VANTA_MEDIA_BACKUP_EXPECTED_SHA:revision};
  assert.deepEqual(await authorizeMediaRevision(e,{request:()=>assert.fail()}),{mode:'manual',revision});
  assert.throws(()=>mediaRevisionMode({...e,VANTA_MEDIA_BACKUP_EXPECTED_SHA:tip}));
  assert.throws(()=>mediaRevisionMode({...e,VANTA_MEDIA_BACKUP_REVISION_MODE:'unknown'}));
});
test('exact main release and older protected-main ancestor pass independently validated CI',async()=>{
  assert.deepEqual(await authorizeMediaRevision(env,{request:fixture()}),{mode:'github-ci',revision,runIds:[100,101]});
  assert.deepEqual(await authorizeMediaRevision(env,{request:fixture({branchSha:tip})}),{mode:'github-ci',revision,runIds:[100,101]});
});
test('automated mode never falls back to manual approval',async()=>{
  await assert.rejects(authorizeMediaRevision({...env,VANTA_MEDIA_BACKUP_RELEASE_READ_TOKEN:''},{request:fixture()}));
  await assert.rejects(authorizeMediaRevision(env,{request:async()=>{throw Error('unavailable');}}));
  await assert.rejects(authorizeMediaRevision(env,{request:fixture({mutate:(p,v)=>p==='/branches/main'?new Response('',{status:403}):v})}));
});
test('reject altered policy, unprotected main, foreign repository and nonancestor',async()=>{
  for(const mutate of [
    (p,v)=>p==='/branches/main'?{...v,protected:false}:v,
    (p,v)=>p===''?{...v,id:42}:v,
    (p,v)=>p.startsWith('/contents/')?{...v,content:Buffer.from('other').toString('base64'),size:5}:v,
    (p,v)=>p.startsWith('/compare/')?{...v,status:'diverged'}:v,
  ])await assert.rejects(authorizeMediaRevision(env,{request:fixture({branchSha:tip,mutate})}));
});
test('reject missing, wrong SHA, fork, PR-only, pending or failing CI, skipped or missing jobs',async()=>{
  for(const changes of [{head_sha:tip},{head_repository:{id:42}},{event:'pull_request'},{status:'in_progress'},{conclusion:'failure'},{workflow_id:42},{path:'wrong'}]){
    await assert.rejects(authorizeMediaRevision(env,{request:fixture({mutate:(p,v)=>p.startsWith('/actions/workflows/')?{...v,workflow_runs:[{...v.workflow_runs[0],...changes}]}:v})}));
  }
  for(const mutate of [
    (p,v)=>p.startsWith('/actions/workflows/')?{total_count:0,workflow_runs:[]}:v,
    (p,v)=>p.startsWith('/actions/runs/')?{...v,jobs:v.jobs.slice(1)}:v,
    (p,v)=>p.startsWith('/actions/runs/')?{...v,jobs:v.jobs.map((j,i)=>i===0?{...j,conclusion:'skipped'}:j)}:v,
    (p,v)=>p.startsWith('/actions/workflows/')?{total_count:2,workflow_runs:[...v.workflow_runs,{...v.workflow_runs[0],id:200,status:'in_progress',conclusion:null}]}:v,
  ])await assert.rejects(authorizeMediaRevision(env,{request:fixture({mutate})}));
});
