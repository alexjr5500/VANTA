jest.mock('../prisma',()=>({prisma:{
  conversation:{findUnique:jest.fn()},message:{findUnique:jest.fn(),findFirst:jest.fn(),findMany:jest.fn()},
  channelPostView:{createMany:jest.fn(),groupBy:jest.fn()},
  channelPostComment:{findFirst:jest.fn(),findMany:jest.fn(),create:jest.fn(),deleteMany:jest.fn(),count:jest.fn()},
}}));
import {prisma} from '../prisma';
import {recordViews,addComment,removeComment} from '../services/channel-engagement.service';
const db=prisma as jest.Mocked<typeof prisma>;
describe('channel engagement',()=>{
  beforeEach(()=>{
    jest.clearAllMocks();
    (db.conversation.findUnique as jest.Mock).mockResolvedValue({type:'CHANNEL',permissions:'{"channelCommentsEnabled":true}',participants:[{role:'MEMBER'}]});
    (db.message.findUnique as jest.Mock).mockResolvedValue({conversationId:'c'});
    (db.message.findFirst as jest.Mock).mockResolvedValue({id:'p'});
  });
  it('deduplicates view IDs and counts only visible channel posts',async()=>{
    (db.message.findMany as jest.Mock).mockResolvedValue([{id:'p'}]);
    (db.channelPostView.groupBy as jest.Mock).mockResolvedValue([{messageId:'p',_count:{_all:1}}]);
    await expect(recordViews('c','u',['p','p','outside'])).resolves.toEqual({p:1});
    expect(db.channelPostView.createMany).toHaveBeenCalledWith({data:[{messageId:'p',userId:'u'}],skipDuplicates:true});
  });
  it('rejects nonmembers before writing views',async()=>{
    (db.conversation.findUnique as jest.Mock).mockResolvedValue({type:'CHANNEL',participants:[]});
    await expect(recordViews('c','u',['p'])).rejects.toThrow('unauthorized');
    expect(db.channelPostView.createMany).not.toHaveBeenCalled();
  });
  it('blocks comments when disabled',async()=>{
    (db.conversation.findUnique as jest.Mock).mockResolvedValue({type:'CHANNEL',permissions:'{}',participants:[{role:'MEMBER'}]});
    await expect(addComment('p','u','hello')).rejects.toThrow('disabled');
    expect(db.channelPostComment.create).not.toHaveBeenCalled();
  });
  it('allows members to discuss without publishing a channel message',async()=>{
    (db.channelPostComment.create as jest.Mock).mockResolvedValue({id:'comment'});
    await expect(addComment('p','u',' hello ')).resolves.toEqual({id:'comment'});
    expect(db.channelPostComment.create).toHaveBeenCalledWith(expect.objectContaining({data:{messageId:'p',userId:'u',content:'hello'}}));
  });
  it('blocks subscribers deleting another member’s comments',async()=>{
    (db.channelPostComment.findFirst as jest.Mock).mockResolvedValue({userId:'other'});
    await expect(removeComment('p','comment','u')).rejects.toThrow('unauthorized');
    expect(db.channelPostComment.deleteMany).not.toHaveBeenCalled();
  });
});
