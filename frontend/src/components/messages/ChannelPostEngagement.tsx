'use client';
import { useState, useEffect, useCallback, type ReactNode } from 'react';
import { Eye, MessageCircle, Trash2, Loader2, ChevronRight, ChevronDown } from 'lucide-react';
import { apiGet, apiPost, apiDelete } from '@/lib/apiClient';

type Comment = { id: string; userId: string; content: string; createdAt: string; user: {username:string} };
type Page = {comments:Comment[];nextCursor:string|null;count:number};
export default function ChannelPostEngagement({messageId, token, userId, views, initialComments, enabled, canModerate, timestamp, reactions}: {messageId:string;token:string;userId:string;views?:number;initialComments?:number;enabled:boolean;canModerate:boolean;timestamp:ReactNode;reactions?:ReactNode}) {
  const [open,setOpen]=useState(false);
  const [comments,setComments]=useState<Comment[]>([]);
  const [count,setCount]=useState<number|undefined>(initialComments);
  const [cursor,setCursor]=useState<string|null>(null);
  const [draft,setDraft]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const path='/api/messages/message/'+encodeURIComponent(messageId)+'/comments';
  const load=useCallback(async (next?:string)=>{
    setBusy(true);setError('');
    try {
      const result=await apiGet<Page>(path+(next?'?cursor='+encodeURIComponent(next):''),token,{skipCache:true});
      setComments(old=>next?[...old,...result.comments.filter(item=>!old.some(c=>c.id===item.id))]:result.comments);
      setCount(result.count);setCursor(result.nextCursor);
    } catch(err){setError(err instanceof Error?err.message:'Could not load comments');}
    finally{setBusy(false);}
  },[path,token]);
  useEffect(()=>{if(open&&enabled)void load();},[open,enabled,load]);
  const send=async()=>{
    if(!draft.trim()||busy)return;
    setBusy(true);setError('');
    try {await apiPost(path,{content:draft.trim()},token);setDraft('');await load();}
    catch(err){setError(err instanceof Error?err.message:'Could not post comment');}
    finally{setBusy(false);}
  };
  const remove=async(id:string)=>{
    if(busy||!window.confirm('Delete this comment?'))return;
    setBusy(true);setError('');
    try {await apiDelete(path+'/'+encodeURIComponent(id),token);await load();}
    catch(err){setError(err instanceof Error?err.message:'Could not delete comment');}
    finally{setBusy(false);}
  };
  return <div className="vanta-channel-engagement">
    <div className="vanta-channel-engagement-footer flex flex-wrap items-end justify-between gap-x-2 gap-y-1">
      <div className="min-w-0 flex-1">{reactions}</div>
      <div className="ml-auto flex shrink-0 items-center gap-2 text-[11px] tabular-nums vanta-channel-muted">
        <span className="inline-flex items-center gap-1" aria-label={views===undefined?'View count loading':views+' unique views'}><Eye size={13}/>{views===undefined?'—':views.toLocaleString()}</span>
        {timestamp}
      </div>
    </div>
    {enabled&&<button type="button" aria-expanded={open} onClick={()=>setOpen(v=>!v)} className="vanta-channel-discussion vanta-channel-comments-row flex min-h-10 w-full items-center gap-2 border-t text-left text-xs font-medium">{comments.length ? <span className="flex shrink-0 -space-x-1" aria-hidden="true">{Array.from(new Map(comments.map(comment=>[comment.userId,comment])).values()).slice(0,3).map(comment=><span key={comment.userId} className="vanta-channel-comment-initial">{comment.user.username.slice(0,1).toUpperCase()}</span>)}</span> : <MessageCircle size={17}/>}{count===undefined?'Comments':count===0?'Start discussion':count===1?'1 comment':count+' comments'}<span className="ml-auto" aria-hidden="true">{open?<ChevronDown size={16}/>:<ChevronRight size={16}/>}</span></button>}
    {enabled&&open&&<div className="vanta-channel-discussion space-y-2 border-t pt-2">
      {error&&<p role="alert" className="text-xs text-red-300">{error}</p>}
      <div className="flex justify-between"><span className="text-xs font-semibold">Discussion</span><button type="button" disabled={busy} onClick={()=>void load()} className="text-xs vanta-channel-accent">Refresh</button></div>
      {comments.map(comment=><div key={comment.id} className="vanta-channel-comment rounded-lg p-2"><div className="flex items-center justify-between"><span className="text-xs font-semibold vanta-channel-accent">@{comment.user.username}</span>{(canModerate||comment.userId===userId)&&<button type="button" aria-label="Delete comment" disabled={busy} onClick={()=>void remove(comment.id)} className="grid h-8 w-8 place-items-center vanta-channel-muted"><Trash2 size={14}/></button>}</div><p className="select-text whitespace-pre-wrap break-words text-sm">{comment.content}</p></div>)}
      {!busy&&!comments.length&&!error&&<p className="text-xs vanta-channel-muted">No comments yet.</p>}
      {cursor&&<button type="button" disabled={busy} onClick={()=>void load(cursor)} className="min-h-10 w-full text-xs vanta-channel-accent">Load older comments</button>}
      <form onSubmit={event=>{event.preventDefault();void send();}} className="flex items-end gap-2"><textarea aria-label="Write a comment" maxLength={1000} rows={2} value={draft} onChange={event=>setDraft(event.target.value)} placeholder="Write a comment" className="min-w-0 flex-1 resize-none vanta-channel-comment-input rounded-lg p-2 text-sm outline-none"/><button type="submit" disabled={busy||!draft.trim()} className="min-h-11 vanta-channel-comment-send rounded-lg px-3 text-xs font-semibold disabled:opacity-40">{busy?<Loader2 size={15} className="animate-spin"/>:'Send'}</button></form>
    </div>}
  </div>;
}
