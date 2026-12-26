import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import { prisma } from '../prisma';
import { assertDirectMessageAllowed } from '../services/chat.service';
import { assertChatContactApproved } from '../services/chat-contact.service';
import { shareIds, prepareMessageShare, validateForwardDestination, saveChatPosts, listChatPosts, removeChatPost, shareMediaFile, type CollectionKind } from '../services/message-share.service';

jest.mock('../prisma', () => ({
  prisma: {
    message: { findMany: jest.fn() },
    uploadedFile: { findMany: jest.fn(), findFirst: jest.fn() },
    conversation: { findUnique: jest.fn(), findMany: jest.fn() },
    savedChatPost: { createMany: jest.fn(), findMany: jest.fn(), deleteMany: jest.fn() },
  },
}));
jest.mock('../services/chat.service', () => ({ assertDirectMessageAllowed: jest.fn() }));
jest.mock('../services/chat-contact.service', () => ({ assertChatContactApproved: jest.fn() }));
const db = prisma as any;
const post = (extra: Record<string, unknown> = {}) => ({
  id:'post', conversationId:'source', content:'Public news', type:'TEXT',
  createdAt:new Date(), deletedAt:null, moderationRemovedAt:null, hiddenBy:[],
  conversation:{type:'CHANNEL',name:'News',visibility:'PUBLIC',permissions:null,participants:[{userId:'viewer'}]},
  attachments:[], ...extra,
});
const file = {id:'asset', recordId:'post', url:'private-storage', originalName:'photo.jpg', mimeType:'image/jpeg', fileType:'IMAGE', size:1000};
const mediaPost = () => post({type:'IMAGE',attachments:[{url:'private-storage'}]});

describe('message sharing security', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    db.message.findMany.mockResolvedValue([post()]);
    db.uploadedFile.findMany.mockResolvedValue([]);
  });
  it('bounds distinct selection IDs', () => {
    expect(shareIds(['post'])).toEqual(['post']);
    expect(() => shareIds(['post','post'])).toThrow();
    expect(() => shareIds(Array.from({length:11},(_,i)=>String(i)))).toThrow();
  });
  it('rejects hidden, deleted, moderated, expired or inaccessible source posts', async () => {
    for (const candidate of [
      post({hiddenBy:[{userId:'viewer'}]}),
      post({deletedAt:new Date()}),
      post({moderationRemovedAt:new Date()}),
      post({conversation:{participants:[]}}),
      post({createdAt:new Date(0),conversation:{participants:[{userId:'viewer'}],permissions:'{"autoDeleteSeconds":60}'}}),
    ]) {
      db.message.findMany.mockResolvedValue([candidate]);
      await expect(prepareMessageShare('viewer',['post'],'forward')).rejects.toThrow('unauthorized');
    }
    expect(db.uploadedFile.findMany).not.toHaveBeenCalled();
  });
  it('rejects private source for public repost and provider processing', async () => {
    db.message.findMany.mockResolvedValue([post({conversation:{type:'CHANNEL',visibility:'PRIVATE',participants:[{userId:'viewer'}]}})]);
    await expect(prepareMessageShare('viewer',['post'],'story')).rejects.toThrow('public channel');
    await expect(prepareMessageShare('viewer',['post'],'ai')).rejects.toThrow('public channel');
  });
  it('returns metadata, never raw private storage URLs, and denies unmapped media', async () => {
    db.message.findMany.mockResolvedValue([mediaPost()]);
    await expect(prepareMessageShare('viewer',['post'],'forward')).rejects.toThrow('attachment');
    db.uploadedFile.findMany.mockResolvedValue([file]);
    const result = await prepareMessageShare('viewer',['post'],'forward');
    expect(result[0].media[0]).toEqual({id:'asset',name:'photo.jpg',type:'IMAGE',mimeType:'image/jpeg',size:1000});
    expect(JSON.stringify(result)).not.toContain('private-storage');
    await expect(shareMediaFile('viewer','post','other','forward')).rejects.toThrow('Attachment unavailable');
    expect(db.uploadedFile.findFirst).not.toHaveBeenCalled();
  });
  it('forwards only KLIPY references, respects media permissions and blocks legacy copies', async () => {
    const content=JSON.stringify({kind:'gif',id:'7',slug:'example-gif'});
    db.message.findMany.mockResolvedValue([post({type:'KLIPY',content})]);
    const refs=await prepareMessageShare('viewer',['post'],'forward');
    expect(refs[0]).toMatchObject({content,type:'KLIPY',media:[]});
    await expect(prepareMessageShare('viewer',['post'],'story')).rejects.toThrow('cannot be shared');
    db.conversation.findUnique.mockResolvedValue({type:'GROUP',permissions:'{"sendMedia":false}',participants:[{userId:'viewer',role:'MEMBER'}]});
    await expect(validateForwardDestination('viewer','dest',refs)).rejects.toThrow('cannot send media');
    db.message.findMany.mockResolvedValue([mediaPost()]);
    db.uploadedFile.findMany.mockResolvedValue([{...file,originalName:'vanta-klipy-gif-7.gif'}]);
    await expect(prepareMessageShare('viewer',['post'],'forward')).rejects.toThrow('Legacy KLIPY');
  });
  it('validates destination posting permission and direct-contact restrictions before upload', async () => {
    const posts = await prepareMessageShare('viewer',['post'],'forward');
    db.conversation.findUnique.mockResolvedValue({type:'CHANNEL',participants:[{userId:'viewer',role:'MEMBER'}]});
    await expect(validateForwardDestination('viewer','dest',posts)).rejects.toThrow('administrators');
    db.conversation.findUnique.mockResolvedValue({type:'DIRECT',isGroup:false,participants:[{userId:'viewer',role:'MEMBER'},{userId:'peer',role:'MEMBER'}]});
    await validateForwardDestination('viewer','dest',posts);
    expect(assertDirectMessageAllowed).toHaveBeenCalledWith('viewer','peer');
    expect(assertChatContactApproved).toHaveBeenCalledWith('viewer','peer','dest');
  });
  it('stores idempotent account-specific references and hides lost-access items', async () => {
    const kind:CollectionKind='BOOKMARK';
    await saveChatPosts('viewer',['post'],kind);
    expect(db.savedChatPost.createMany).toHaveBeenCalledWith({data:[{userId:'viewer',messageId:'post',kind}],skipDuplicates:true});
    db.savedChatPost.findMany.mockResolvedValue([
      {id:'saved-1',messageId:'post',createdAt:new Date(),message:post()},
      {id:'saved-2',messageId:'lost',createdAt:new Date(),message:post({id:'lost',conversation:{participants:[]}})},
    ]);
    const result = await listChatPosts('viewer',kind);
    expect(result.items.map(item=>item.messageId)).toEqual(['post']);
    await removeChatPost('viewer','post',kind);
    expect(db.savedChatPost.deleteMany).toHaveBeenCalledWith({where:{userId:'viewer',messageId:'post',kind}});
  });
});
