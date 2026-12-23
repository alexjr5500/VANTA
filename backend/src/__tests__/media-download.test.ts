import { prepareDownload, downloadPreference } from '../controllers/media-download.controller';
import { prisma } from '../prisma';
jest.mock('../prisma', () => ({ prisma: {
  video: { findFirst: jest.fn() }, blockedUser: { findFirst: jest.fn() },
  uploadedFile: { findFirst: jest.fn() }, userSettings: { upsert: jest.fn() },
} }));
jest.mock('../services/sensitive-content.service', () => ({
  hideSensitiveForViewer: () => true, sensitiveFilter: () => ({ sensitiveContent: false }),
}));
const db = prisma as any;
const res: any = { set: jest.fn(), sendStatus: jest.fn(), json: jest.fn(), status: jest.fn().mockReturnThis() };
const req: any = { user: { userId: 'viewer' }, params: { kind: 'reel', id: 'one' } };
const owner = { id: 'creator', status: 'ACTIVE', username: 'alex', userSettings: { accountType: 'PUBLIC', privacyProfile: 'public', allowVideoDownloads: true } };
beforeEach(() => {
  jest.clearAllMocks();
  db.video.findFirst.mockResolvedValue({ creator: owner, videoUrl: 'https://example.test/1.mp4' });
  db.blockedUser.findFirst.mockResolvedValue(null);
});
it('rejects disabled downloads before accessing upload metadata', async () => {
  db.video.findFirst.mockResolvedValue({ creator: { ...owner, userSettings: { ...owner.userSettings, allowVideoDownloads: false } } });
  await prepareDownload(req,res);
  expect(res.status).toHaveBeenCalledWith(403);
  expect(db.uploadedFile.findFirst).not.toHaveBeenCalled();
});
it('rejects blocked users', async () => {
  db.blockedUser.findFirst.mockResolvedValue({ id: 'block' });
  await prepareDownload(req,res);
  expect(res.sendStatus).toHaveBeenCalledWith(404);
  expect(db.uploadedFile.findFirst).not.toHaveBeenCalled();
});
it('checks publication, moderation and sensitivity and returns the canonical local source', async () => {
  db.uploadedFile.findFirst.mockResolvedValue(null);
  await prepareDownload(req,res);
  expect(db.video.findFirst.mock.calls[0][0].where).toEqual({ id:'one', publishStatus:'PUBLISHED', moderationRemovedAt:null, sensitiveContent:false });
  expect(res.json).toHaveBeenCalledWith({ prepared:null, source:'https://example.test/1.mp4', handle:'alex' });
});
it('only changes the authenticated creator preference and rejects strings', async () => {
  await downloadPreference({ ...req, method:'POST', body:{allowVideoDownloads:'false'} }, res);
  expect(res.sendStatus).toHaveBeenCalledWith(400);
  expect(db.userSettings.upsert).not.toHaveBeenCalled();
  await downloadPreference({ ...req, method:'POST', body:{allowVideoDownloads:false,userId:'other'} }, res);
  expect(db.userSettings.upsert.mock.calls[0][0].where).toEqual({userId:'viewer'});
});
it('signs a branded transform only for a linked creator upload', async () => {
  const old = process.env;
  process.env = { ...old, CLOUDINARY_API_SECRET:'test-only', CLOUDINARY_CLOUD_NAME:'test-only' };
  try {
    db.video.findFirst.mockResolvedValue({ creator: { ...owner, userSettings: { ...owner.userSettings, accountType:'CREATOR' } }, videoUrl:'https://example.test/1.mp4' });
    db.uploadedFile.findFirst.mockResolvedValue({ path:'cloudinary:video:vanta/clip', url:'https://example.test/1.mp4' });
    await prepareDownload(req,res);
    const output = res.json.mock.calls[0][0];
    expect(output.prepared).toMatch(/^https:\/\/res.cloudinary.com\/test-only\/video\/upload\/s--/);
    expect(output.prepared).toContain('VANTA');
    expect(output.prepared).toContain('alex');
    expect(output.prepared).toContain('vanta/clip.mp4');
    expect(output.prepared).not.toContain('api_secret');
    expect(db.uploadedFile.findFirst.mock.calls[0][0].where).toMatchObject({ recordId:'one', recordType:'Video', userId:'creator', deletedAt:null });
  } finally { process.env = old; }
});
