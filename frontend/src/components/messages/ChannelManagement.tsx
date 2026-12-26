'use client';

import React, { useEffect, useState } from 'react';
import { ArrowLeft, BarChart3, ChevronRight, Crown, Info, MoreVertical, Shield, Smile, UserMinus, Users } from 'lucide-react';
import Avatar from '@/components/ui/Avatar';
import SubscriberSearch from './SubscriberSearch';
import { ChannelIdentity } from './ChannelPresentation';

export type ChannelManagementTab = 'info' | 'people' | 'permissions' | 'engagement' | 'ownership' | 'insights';
const destinations = [
  {id:'people', title:'Subscribers', description:'Search and manage your audience', icon:Users, group:'Growth & insights'},
  {id:'insights', title:'Statistics', description:'Recorded engagement and activity', icon:BarChart3, group:'Growth & insights'},
  {id:'engagement', title:'Reactions & welcome', description:'Comments, reactions and greetings', icon:Smile, group:'Growth & insights'},
  {id:'info', title:'Edit channel', description:'Identity, handle and visibility', icon:Info, group:'Channel control'},
  {id:'permissions', title:'Permissions', description:'Publishing and administrative access', icon:Shield, group:'Channel control'},
  {id:'ownership', title:'Transfer ownership', description:'Pass control to another member', icon:Crown, group:'Sensitive operations'},
] as const;

export function ChannelManagementHub({name, avatar, description, count, allowed, onSelect}: {name:string;avatar?:string|null;description?:string|null;count?:number;allowed:ChannelManagementTab[];onSelect:(tab:ChannelManagementTab)=>void}) {
  return <div className="space-y-4 py-3">
    <ChannelIdentity name={name} avatar={avatar} description={description} count={count}/>
    {['Growth & insights','Channel control','Sensitive operations'].map(group=>{
      const items=destinations.filter(item=>item.group===group&&allowed.includes(item.id));
      return items.length>0&&<div key={group}><h3 className="vanta-channel-accent mb-2 px-1 text-xs font-semibold">{group}</h3><div className="vanta-channel-panel divide-y divide-[var(--border)] overflow-hidden rounded-2xl border">{items.map(item=><button key={item.id} type="button" onClick={()=>onSelect(item.id)} className="flex min-h-16 w-full items-center gap-3 px-3 py-3 text-left hover:bg-[var(--surface-hover)]"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[var(--active-soft)] text-[var(--active)]"><item.icon size={19}/></span><span className="min-w-0 flex-1"><span className="block text-sm font-semibold">{item.title}</span><span className="vanta-channel-muted mt-1 block text-xs">{item.description}</span></span><ChevronRight size={16} className="vanta-channel-muted shrink-0"/></button>)}</div></div>;
    })}
  </div>;
}

export type ChannelMember = { userId:string; role?:string; user?:{username?:string;fullName?:string;avatar?:string|null} };
export function filterChannelMembers(members:ChannelMember[], ownerId:string|undefined, query:string, adminsOnly:boolean) {
  const q=query.trim().toLowerCase().replace(/^@/, '');
  return members.filter(member=>(!adminsOnly||member.userId===ownerId||['OWNER','ADMIN','MODERATOR'].includes(member.role||''))&&(!q||[member.user?.fullName,member.user?.username,member.role].some(value=>value?.toLowerCase().includes(q))));
}
export function ChannelSubscribers({members,ownerId,currentUserId,count,busy,canChangeRole,canRemove,onRole,onRemove,onDetailChange}: {members:ChannelMember[];ownerId?:string;currentUserId?:string;count?:number;busy:boolean;canChangeRole:boolean;canRemove:boolean;onRole:(member:ChannelMember,role:string)=>void;onRemove:(member:ChannelMember)=>void;onDetailChange?:(open:boolean)=>void}) {
  const [query,setQuery]=useState('');
  const [adminsOnly,setAdminsOnly]=useState(false);
  const [selected,setSelected]=useState<string|null>(null);
  const [visibleCount,setVisibleCount]=useState(50);
  const member=members.find(item=>item.userId===selected);
  const detailOpen = Boolean(member);
  useEffect(() => { onDetailChange?.(detailOpen); return () => onDetailChange?.(false); }, [detailOpen, onDetailChange]);
  const owner=member?.userId===ownerId||member?.role==='OWNER';
  const elevated=owner||['ADMIN','MODERATOR'].includes(member?.role||'');
  const editable=Boolean(member&&!owner&&member.userId!==currentUserId);
  if(member) return <div data-vanta-origin-menu className="space-y-3 py-3">
    <button type="button" onClick={()=>setSelected(null)} className="vanta-channel-accent flex min-h-11 items-center gap-2 text-sm"><ArrowLeft size={17}/>All subscribers</button>
    <div className="vanta-channel-panel flex min-w-0 items-center gap-3 rounded-2xl border p-4"><Avatar userId={member.user?.id || member.userId} name={member.user?.fullName || member.user?.username} src={member.user?.avatar} alt={member.user?.username||'Member'} size="xl"/><div className="min-w-0"><h3 className="break-words text-lg font-semibold">{member.user?.fullName||member.user?.username||'Member'}</h3>{member.user?.username&&<p className="vanta-channel-muted break-all text-sm">@{member.user.username}</p>}<p className="vanta-channel-accent mt-1 text-xs">{owner?'Channel owner':elevated?member.role==='MODERATOR'?'Moderator':'Administrator':'Subscriber'}</p></div></div>
    <div className="vanta-channel-panel space-y-2 rounded-2xl border p-3">
      <h3 className="text-sm font-semibold">Member actions</h3>
      {editable&&canChangeRole&&<button disabled={busy} type="button" onClick={()=>onRole(member,elevated?'MEMBER':'ADMIN')} className="flex min-h-12 w-full items-center gap-3 rounded-xl border border-[var(--active-border)] px-3 text-left text-sm disabled:opacity-50"><Shield size={17}/>{elevated?'Remove administrator rights':'Promote to administrator'}</button>}
      {editable&&canRemove&&(!elevated||canChangeRole)&&<button disabled={busy} type="button" onClick={()=>onRemove(member)} className="flex min-h-12 w-full items-center gap-3 rounded-xl border border-[var(--error-border)] px-3 text-left text-sm text-[var(--error)] disabled:opacity-50"><UserMinus size={17}/>Remove from channel</button>}
      {member.user?.username&&<a className="vanta-channel-accent flex min-h-11 items-center gap-2 text-sm" href={'/profile/'+encodeURIComponent(member.user.username)}>View profile <ChevronRight size={14}/></a>}
      {!editable&&<p className="vanta-channel-muted text-xs">This membership cannot be modified here.</p>}
    </div>
  </div>;
  const filtered=filterChannelMembers(members,ownerId,query,adminsOnly);
  return <div className="space-y-3 py-3">
    <div className="vanta-channel-panel rounded-2xl border p-4"><p className="vanta-channel-muted text-xs">Total subscribers</p><p className="vanta-channel-accent text-2xl font-semibold tabular-nums">{count===undefined?'Unavailable':count.toLocaleString()}</p></div>
    <SubscriberSearch label="Search existing subscribers" placeholder="Search subscribers" value={query} onChange={value=>{setQuery(value);setVisibleCount(50);}}/>
    <div className="flex gap-2">{[false,true].map(value=><button key={String(value)} type="button" aria-pressed={adminsOnly===value} onClick={()=>{setAdminsOnly(value);setVisibleCount(50);}} className={'vanta-channel-action min-h-11 rounded-xl border px-4 text-sm '+(adminsOnly===value?'vanta-channel-primary':'')}>{value?'Admins':'All'}</button>)}</div>
    <div className="vanta-channel-panel divide-y divide-[var(--border)] rounded-2xl border">{filtered.slice(0,visibleCount).map(item=>{const isOwner=item.userId===ownerId||item.role==='OWNER';const role=isOwner?'Owner':item.role==='ADMIN'?'Admin':item.role==='MODERATOR'?'Moderator':'Subscriber';return <button type="button" key={item.userId} onClick={()=>setSelected(item.userId)} className="flex min-h-16 w-full items-center gap-3 px-3 py-2 text-left"><Avatar userId={item.user?.id || item.userId} name={item.user?.fullName || item.user?.username} src={item.user?.avatar} alt={item.user?.username||'Member'} size="md"/><span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{item.user?.fullName||item.user?.username||'Member'}</span><span className="vanta-channel-muted block truncate text-xs">{item.user?.username?'@'+item.user.username:''}</span></span><span className={'shrink-0 text-xs '+(role==='Subscriber'?'vanta-channel-muted':'vanta-channel-accent')}>{role}</span><MoreVertical size={18} className="shrink-0"/></button>;})}{!filtered.length&&<p className="vanta-channel-muted p-6 text-center text-sm">No matching subscribers.</p>}{filtered.length>visibleCount&&<button type="button" onClick={()=>setVisibleCount(n=>n+50)} className="vanta-channel-accent min-h-12 w-full text-sm">Show more subscribers ({Math.min(visibleCount,filtered.length)} of {filtered.length})</button>}</div>
  </div>;
}
