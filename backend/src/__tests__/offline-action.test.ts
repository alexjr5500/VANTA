jest.mock('../prisma', () => ({
  prisma: {
    user: { findUnique: jest.fn() },
    post: { findFirst: jest.fn(), findMany: jest.fn() },
    video: { findFirst: jest.fn(), findMany: jest.fn() },
    videoLike: { createMany: jest.fn(), deleteMany: jest.fn(), count: jest.fn() },
    videoSave: { createMany: jest.fn(), deleteMany: jest.fn() },
    reelRepost: { createMany: jest.fn(), deleteMany: jest.fn(), count: jest.fn() },
  },
}));
jest.mock('../services/feed.service', () => ({ feedService: { likePost: jest.fn() } }));
jest.mock('../services/post.service', () => ({ postService: { savePost: jest.fn(), unsavePost: jest.fn(), repostPost: jest.fn() } }));
import { prisma } from '../prisma';
import { feedService } from '../services/feed.service';
import { postService } from '../services/post.service';
import { offlinePostAction, offlineReelAction } from '../controllers/offline-action.controller';
import { buildOfflineFeedPreview, buildOfflineFeedPreviewRefs } from '../services/offline-feed-preview';

const req = (action: string, active: unknown) => ({ user: { userId: 'viewer' }, params: { id: 'target', action }, body: { active } }) as any;
const response = () => { const res: any = { status: jest.fn(), json: jest.fn() }; res.status.mockReturnValue(res); return res; };
beforeEach(() => {
  jest.clearAllMocks();
  (prisma.user.findUnique as jest.Mock).mockResolvedValue({status:'ACTIVE'});
  (prisma.post.findFirst as jest.Mock).mockResolvedValue({id:'target'});
  (prisma.video.findFirst as jest.Mock).mockResolvedValue({id:'target'});
});
describe('offline actions', () => {
  it('rejects invalid state and targets that are no longer public', async () => {
    const invalid = response(); await offlinePostAction(req('like', 'true'), invalid);
    expect(invalid.status).toHaveBeenCalledWith(400);
    (prisma.post.findFirst as jest.Mock).mockResolvedValue(null);
    const denied = response(); await offlinePostAction(req('like', true), denied);
    expect(denied.status).toHaveBeenCalledWith(404);
    expect(feedService.likePost).not.toHaveBeenCalled();
    expect(prisma.post.findFirst).toHaveBeenCalledWith(expect.objectContaining({where:expect.objectContaining({moderationRemovedAt:null,sensitiveContent:false,author:expect.objectContaining({blockedUsers:{none:{targetId:'viewer'}},blockedBy:{none:{userId:'viewer'}},userSettings:{is:expect.objectContaining({accountType:'PUBLIC',privacyProfile:'public'})}})})}));
  });
  it('delegates post actions as desired state and never as toggle', async () => {
    await offlinePostAction(req('like', true), response());
    await offlinePostAction(req('like', false), response());
    await offlinePostAction(req('save', true), response());
    await offlinePostAction(req('save', false), response());
    await offlinePostAction(req('repost', true), response());
    await offlinePostAction(req('repost', false), response());
    expect(feedService.likePost).toHaveBeenNthCalledWith(1,'target','viewer',true,false);
    expect(feedService.likePost).toHaveBeenNthCalledWith(2,'target','viewer',false,true);
    expect(postService.savePost).toHaveBeenCalledWith('viewer','target',true);
    expect(postService.unsavePost).toHaveBeenCalledWith('viewer','target');
    expect(postService.repostPost).toHaveBeenNthCalledWith(1,'target','viewer',true,false);
    expect(postService.repostPost).toHaveBeenNthCalledWith(2,'target','viewer',false,true);
  });
  it('uses unique inserts and idempotent deletes for repeated reel operations', async () => {
    (prisma.videoLike.count as jest.Mock).mockResolvedValue(1);
    await offlineReelAction(req('like', true), response());
    await offlineReelAction(req('like', true), response());
    expect(prisma.videoLike.createMany).toHaveBeenCalledTimes(2);
    expect(prisma.videoLike.createMany).toHaveBeenCalledWith({data:[{userId:'viewer',videoId:'target'}],skipDuplicates:true});
    await offlineReelAction(req('save', false), response());
    await offlineReelAction(req('repost', true), response());
    expect(prisma.videoSave.deleteMany).toHaveBeenCalledWith({where:{userId:'viewer',videoId:'target'}});
    expect(prisma.reelRepost.createMany).toHaveBeenCalledWith({data:[{userId:'viewer',videoId:'target'}],skipDuplicates:true});
  });
  it('only returns explicitly whitelisted data from current eligible rows', async () => {
    (prisma.post.findMany as jest.Mock).mockResolvedValue([{id:'target',content:'public',author:{id:'creator',username:'name',email:'secret'},likes:[],saves:[{id:'s'}],reposts:[],attachment:'secret'}]);
    const preview = await buildOfflineFeedPreview('viewer',[{id:'target',type:'post'},{id:'private',type:'post'},{id:'room',type:'live'}]);
    expect(preview).toEqual([{id:'target',kind:'post',authorId:'creator',username:'name',text:'public',liked:false,saved:true,reposted:false}]);
  });
  it('only references freshly authorized matching text and authors; flags come from the DB', async () => {
    (prisma.post.findMany as jest.Mock).mockResolvedValue([
      {id:'target',content:'public',author:{id:'creator',username:'name'},likes:[{id:'l'}],saves:[],reposts:[{id:'r'}]},
      {id:'edited',content:'new public text',author:{id:'creator',username:'name'},likes:[],saves:[],reposts:[]},
      {id:'renamed',content:'public',author:{id:'creator',username:'new-name'},likes:[],saves:[],reposts:[]},
    ]);
    (prisma.video.findMany as jest.Mock).mockResolvedValue([{id:'reel1',description:'caption',title:'title',creator:{id:'creator',username:'name'},likes:[],saves:[{id:'s'}],reposts:[]}]);
    const author = { id:'creator', username:'name' };
    const refs = await buildOfflineFeedPreviewRefs('viewer', [
      {id:'target',type:'post',content:'public',author},
      {id:'private',type:'post',content:'private',author},
      {id:'edited',type:'post',content:'stale text',author},
      {id:'renamed',content:'public',author},
      {id:'video-reel1',type:'reel',content:'caption',author},
      {id:'live',type:'live',content:'public',author},
    ]);
    expect(refs).toEqual([[0,5],[4,2]]);
    expect(prisma.post.findMany).toHaveBeenCalledWith(expect.objectContaining({where:expect.objectContaining({moderationRemovedAt:null,sensitiveContent:false,author:expect.objectContaining({blockedUsers:{none:{targetId:'viewer'}},blockedBy:{none:{userId:'viewer'}},userSettings:{is:expect.objectContaining({accountType:'PUBLIC',privacyProfile:'public'})}})})}));
    expect(prisma.video.findMany).toHaveBeenCalledWith(expect.objectContaining({where:expect.objectContaining({publishStatus:'PUBLISHED',sensitiveContent:false})}));
  });
  it('fails closed if offline eligibility queries are unavailable', async () => {
    (prisma.post.findMany as jest.Mock).mockRejectedValueOnce(new Error('unavailable'));
    expect(await buildOfflineFeedPreviewRefs('viewer',[{id:'target',content:'public',author:{id:'creator',username:'name'}}])).toEqual([]);
  });
});
