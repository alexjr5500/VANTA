import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ChannelManagementHub, ChannelSubscribers, filterChannelMembers, type ChannelMember } from './ChannelManagement';

const members: ChannelMember[] = [
  {userId:'owner',role:'OWNER',user:{username:'chief',fullName:'Channel Owner'}},
  {userId:'admin',role:'ADMIN',user:{username:'manager',fullName:'Admin User'}},
  {userId:'person',role:'MEMBER',user:{username:'reader',fullName:'Ordinary Reader'}},
];
describe('channel management presentation',()=>{
  it('filters existing subscribers by name, handle or role and retains the owner in admin filter',()=>{
    expect(filterChannelMembers(members,'owner',' READER ',false).map(m=>m.userId)).toEqual(['person']);
    expect(filterChannelMembers(members,'owner','',true).map(m=>m.userId)).toEqual(['owner','admin']);
    expect(filterChannelMembers(members,'owner','missing',false)).toEqual([]);
  });
  it('only offers authorized management destinations',()=>{
    const html=renderToStaticMarkup(<ChannelManagementHub name="News" count={3} allowed={['people']} onSelect={()=>{}}/>);
    expect(html).toContain('Subscribers');
    expect(html).not.toContain('Transfer ownership');
    expect(html).not.toContain('Permissions');
  });
  it('renders actual subscriber counts, search and role labels',()=>{
    const html=renderToStaticMarkup(<ChannelSubscribers members={members} ownerId="owner" currentUserId="admin" count={3} busy={false} canChangeRole={false} canRemove={false} onRole={()=>{}} onRemove={()=>{}}/>);
    expect(html).toContain('Search existing subscribers');
    expect(html).toContain('Ordinary Reader');
    expect(html).toContain('Channel Owner');
    expect(html).not.toContain('Promote to administrator');
  });
});
