import { createHash } from 'node:crypto';

const repository = 'alexjr5500/VANTA';
const repositoryId = 1355312671;
const api = 'https://api.github.com/repos/' + repository;
const sha40 = /^[a-f0-9]{40}$/;
const sha256 = /^[a-f0-9]{64}$/;
const requireApproval = value => { if (!value) throw Error('Media release approval refused'); };
const workflows = [
  { id:401683163, path:'.github/workflows/vanta-pr-checks.yml', pin:'VANTA_MEDIA_BACKUP_CI_WORKFLOW_SHA256', jobs:[
    'Frontend lint, tests and production build',
    'Backend security regression tests',
    'Backend TypeScript production build',
    'Durable queue PostgreSQL integration and concurrency',
    'Durable media handlers and real FFmpeg integration',
    'Redis cache adapter integration',
    'Staging load harness safety tests (no external traffic)',
    'Disposable PostgreSQL streaming replica and fenced failover',
    'Disposable VANTA schema backup and media restore',
    'Backup runtime dependency lock and image',
    'Disposable backup maintenance and volume rollback rehearsal',
    'Production API image build and runtime contract',
  ]},
  { id:410380566, path:'.github/workflows/secret-scan.yml', pin:'VANTA_MEDIA_BACKUP_SECURITY_WORKFLOW_SHA256', jobs:[
    'Scan all reachable Git history', 'Audit frontend and backend dependencies',
  ]},
];

export function mediaRevisionMode(env) {
  const mode = env.VANTA_MEDIA_BACKUP_REVISION_MODE ?? 'manual';
  requireApproval(sha40.test(env.RAILWAY_GIT_COMMIT_SHA || ''));
  if (mode === 'manual') {
    requireApproval(sha40.test(env.VANTA_MEDIA_BACKUP_EXPECTED_SHA || '') &&
      env.RAILWAY_GIT_COMMIT_SHA === env.VANTA_MEDIA_BACKUP_EXPECTED_SHA);
  } else {
    requireApproval(mode === 'github-ci' &&
      typeof env.VANTA_MEDIA_BACKUP_RELEASE_READ_TOKEN === 'string' &&
      env.VANTA_MEDIA_BACKUP_RELEASE_READ_TOKEN.length > 0 &&
      env.VANTA_MEDIA_BACKUP_RELEASE_READ_TOKEN.length <= 2048 &&
      workflows.every(w => sha256.test(env[w.pin] || '')));
  }
  return mode;
}

// Query only the fixed GitHub API origin. No caller-supplied URL, redirects,
// cached approval, or fallback to the manual pin in github-ci mode.
export async function authorizeMediaRevision(env, { request = globalThis.fetch } = {}) {
  const mode = mediaRevisionMode(env), revision = env.RAILWAY_GIT_COMMIT_SHA;
  if (mode === 'manual') return { mode, revision };
  const signal = AbortSignal.timeout(45000);
  async function get(path) {
    const response = await request(api + path, {
      method:'GET', redirect:'error', cache:'no-store', signal,
      headers: { Accept:'application/vnd.github+json',
        Authorization:'Bearer ' + env.VANTA_MEDIA_BACKUP_RELEASE_READ_TOKEN,
        'X-GitHub-Api-Version':'2022-11-28', 'Cache-Control':'no-cache' },
    });
    requireApproval(response.ok && response.body);
    const reader = response.body.getReader();
    const chunks = []; let bytes = 0;
    try {
      while (true) {
        const {done,value} = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        requireApproval(bytes <= 4 * 1024 * 1024);
        chunks.push(Buffer.from(value));
      }
    } finally { await reader.cancel().catch(()=>{}); }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }
  const [repo, branch] = await Promise.all([get(''),get('/branches/main')]);
  requireApproval(repo.id === repositoryId && repo.full_name === repository && repo.default_branch === 'main');
  requireApproval(branch.name === 'main' && branch.protected === true && sha40.test(branch.commit?.sha || ''));
  // Compare to the immutable main tip observed above, not a moving ref.
  if (branch.commit.sha !== revision) {
    const ancestry = await get('/compare/' + revision + '...' + branch.commit.sha + '?per_page=1');
    requireApproval(ancestry.status === 'ahead' && ancestry.merge_base_commit?.sha === revision);
  }
  const runIds = await Promise.all(workflows.map(async w => {
    const definition = await get('/contents/' + w.path + '?ref=' + revision);
    requireApproval(definition.type === 'file' && definition.path === w.path && definition.encoding === 'base64' &&
      typeof definition.content === 'string' && Number.isSafeInteger(definition.size) && definition.size > 0 && definition.size <= 128 * 1024);
    const raw = Buffer.from(definition.content, 'base64');
    requireApproval(raw.length === definition.size && createHash('sha256').update(raw).digest('hex') === env[w.pin]);
    const list = await get('/actions/workflows/' + w.id + '/runs?event=push&branch=main&head_sha=' + revision + '&per_page=10');
    requireApproval(Number.isSafeInteger(list.total_count) && list.total_count >= 1 && list.total_count <= 10 &&
      Array.isArray(list.workflow_runs) && list.workflow_runs.length === list.total_count);
    const ordered = [...list.workflow_runs].sort((a,b)=>b.id-a.id);
    const run = ordered[0];
    requireApproval(Number.isSafeInteger(run.id) && run.id > 0 && Number.isSafeInteger(run.run_attempt) && run.run_attempt >= 1 &&
      run.workflow_id === w.id && run.path === w.path && run.event === 'push' && run.head_branch === 'main' &&
      run.head_sha === revision && run.repository?.id === repositoryId && run.head_repository?.id === repositoryId &&
      run.status === 'completed' && run.conclusion === 'success');
    const result = await get('/actions/runs/' + run.id + '/attempts/' + run.run_attempt + '/jobs?per_page=100');
    requireApproval(result.total_count === w.jobs.length && Array.isArray(result.jobs) && result.jobs.length === w.jobs.length &&
      w.jobs.every(name=>result.jobs.filter(j=>j.name===name && j.run_id===run.id && j.head_sha===revision &&
        j.status==='completed' && j.conclusion==='success').length===1));
    return run.id;
  }));
  return { mode, revision, runIds };
}
