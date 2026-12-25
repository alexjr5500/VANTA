'use client';
import {useEffect,useRef,useState} from 'react';
import {Archive,ArrowUp,AudioLines,Copy,FileText,Globe,Image,Menu,Pencil,Plus,RefreshCw,RotateCcw,Search,Sparkles,Square,Trash2,X} from 'lucide-react';
import {VAiFormattedText} from './format';
import {streamVAi} from '@/lib/vAiStream';
import {canGenerate,chatListPath,historyRequest,type ChatSummary,type SavedChat,type StoredMessage,type Memory} from '@/lib/vAiHistory';

const btn='vc-focus inline-flex min-h-11 items-center justify-center gap-1 rounded-lg px-2 text-sm text-console-text-2 hover:bg-console-bg2 disabled:opacity-40';
const field='vc-focus min-h-11 min-w-0 rounded-lg border border-console-border bg-console-bg2 px-3 text-sm';
const emptyMemory:Memory={enabled:false,notes:[]};
const err=(error:unknown)=>error instanceof Error?error.message:'V-Ai operation failed';
export default function PersistentVAiWorkspace({token,models}:{token:string;models:string[]}) {
  const [list,setList]=useState<ChatSummary[]>([]);
  const [chat,setChat]=useState<SavedChat|null>(null);
  const [query,setQuery]=useState('');
  const [archived,setArchived]=useState(false);
  const [sidebar,setSidebar]=useState(false);
  const [composer,setComposer]=useState('');
  const [editIndex,setEditIndex]=useState<number|null>(null);
  const [model,setModel]=useState('auto');
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  const [live,setLive]=useState<string|null>(null);
  const [unsaved,setUnsaved]=useState(false);
  const [rename,setRename]=useState<string|null>(null);
  const [confirm,setConfirm]=useState<'delete'|'clear'|'memory-off'|null>(null);
  const [memoryOpen,setMemoryOpen]=useState(false);
  const [memory,setMemory]=useState<Memory>(emptyMemory);
  const [memoryReady,setMemoryReady]=useState(false);
  const [note,setNote]=useState('');
  const [refreshKey,setRefreshKey]=useState(0);
  const operation=useRef(false);
  const stream=useRef<AbortController|null>(null);
  const alive=useRef(true);
  const input=useRef<HTMLTextAreaElement>(null);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;stream.current?.abort();};},[]);
  const refresh=()=>setRefreshKey(n=>n+1);
  const path=(id:string)=>'/conversations/'+encodeURIComponent(id);
  useEffect(()=>{
    const controller=new AbortController();
    void historyRequest<{conversations:ChatSummary[]}>(token,chatListPath(query,archived),'GET',undefined,controller.signal)
      .then(data=>{if(!controller.signal.aborted)setList(data.conversations);})
      .catch(e=>{if(!controller.signal.aborted)setNotice(err(e));});
    return()=>controller.abort();
  },[token,query,archived,refreshKey]);
  useEffect(()=>{
    // Refresh the sidebar when another device may have changed it. Never
    // replace an in-flight or unsaved transcript automatically.
    const focus=()=>{if(!operation.current)refresh();};
    window.addEventListener('focus',focus);
    return()=>window.removeEventListener('focus',focus);
  },[]);
  useEffect(()=>{
    if(!memoryOpen)return;
    const controller=new AbortController();
    setMemoryReady(false);
    void historyRequest<Memory>(token,'/memory','GET',undefined,controller.signal)
      .then(data=>{if(!controller.signal.aborted){setMemory(data);setMemoryReady(true);}})
      .catch(e=>{if(!controller.signal.aborted)setNotice(err(e));});
    return()=>controller.abort();
  },[token,memoryOpen,refreshKey]);
  const run=async(fn:()=>Promise<void>)=>{
    if(operation.current)return;
    operation.current=true;setBusy(true);setNotice('');
    try{await fn();}catch(e){if(alive.current)setNotice(err(e));}
    finally{operation.current=false;if(alive.current)setBusy(false);}
  };
  const reset=()=>{setComposer('');setEditIndex(null);setLive(null);setUnsaved(false);setRename(null);setConfirm(null);};
  const newChat=()=>{if(operation.current)return;if(unsaved){setNotice('Copy unsaved text before reloading or creating another chat.');return;}setChat(null);reset();setSidebar(false);setNotice('');};
  const openChat=(id:string)=>void run(async()=>{
    if(unsaved)throw new Error('Copy unsaved text, then use Reload to discard local changes.');
    const data=await historyRequest<SavedChat>(token,path(id));
    if(!alive.current)return;setChat(data);reset();setSidebar(false);
  });
  const reload=()=>void run(async()=>{
    if(chat){const data=await historyRequest<SavedChat>(token,path(chat.id));if(alive.current){setChat(data);reset();}}
    refresh();
  });
  const save=(target:SavedChat,messages:StoredMessage[])=>historyRequest<SavedChat>(token,path(target.id),'PUT',{revision:target.revision,messages});
  const generate=(again=false)=>void run(async()=>{
    if(unsaved)throw new Error('Reload this chat before continuing.');
    if(chat?.archived)throw new Error('Restore this chat before sending a message.');
    let messages=[...(chat?.messages??[])];
    if(again){if(messages.at(-1)?.role!=='assistant'||composer||editIndex!==null)return;messages=messages.slice(0,-1);}
    else{if(!composer.trim())return;if(editIndex!==null)messages=messages.slice(0,editIndex);messages.push({role:'user',content:composer,status:'complete'});}
    if(!canGenerate(messages))throw new Error('Chat context limit reached. Start a new chat.');
    let target=chat;
    if(!target){target=await historyRequest<SavedChat>(token,'/conversations','POST');if(!alive.current)return;setChat(target);}
    // Persist the user turn first, with compare-and-swap revision. A stale
    // edit from another device cannot overwrite a newer transcript.
    target=await save(target,messages);
    if(!alive.current)return;
    setChat(target);setComposer('');setEditIndex(null);setLive('');refresh();
    const controller=new AbortController();stream.current=controller;
    let output='',status:StoredMessage['status']='complete',failure='';
    try{
      await streamVAi(token,model,messages.filter(m=>m.status==='complete').map(m=>({role:m.role,content:m.content})),controller.signal,text=>{
        output+=text;if(alive.current)setLive(output);
      });
    }catch(e){status='interrupted';failure=controller.signal.aborted?'Response stopped.':err(e);}
    finally{stream.current=null;}
    if(!alive.current)return;
    const finalMessages=output.trim()?[...messages,{role:'assistant' as const,content:output,status}]:messages;
    setLive(null);
    if(output.trim()){
      try{const saved=await save(target,finalMessages);if(alive.current)setChat(saved);}
      catch(e){if(alive.current){setChat({...target,messages:finalMessages});setUnsaved(true);setNotice('Response is visible locally but was not saved. Copy it before reloading. '+err(e));}return;}
    }
    if(failure)setNotice(failure);refresh();
  });
  const updateChat=(change:{title?:string;archived?:boolean})=>void run(async()=>{
    if(!chat||unsaved)return;
    const saved=await historyRequest<SavedChat>(token,path(chat.id),'PATCH',{revision:chat.revision,...change});
    if(!alive.current)return;setChat(saved);setRename(null);refresh();
  });
  const erase=(all:boolean)=>void run(async()=>{
    if(!all&&!chat)return;
    await historyRequest<void>(token,all?'/conversations':path(chat!.id),'DELETE');
    if(!alive.current)return;setChat(null);reset();refresh();setNotice(all?'All saved chats deleted.':'Chat deleted.');
  });
  const changeMemory=(enabled:boolean)=>void run(async()=>{
    await historyRequest(token,'/memory','PUT',{enabled});
    if(!alive.current)return;setConfirm(null);setNote('');setMemoryReady(false);refresh();setNotice(enabled?'Memory enabled. Only notes you explicitly save will be used.':'Memory disabled and saved notes removed.');
  });
  const addMemory=()=>void run(async()=>{
    if(!note.trim()||!memory.enabled)return;
    await historyRequest(token,'/memory','POST',{content:note});
    if(alive.current){setNote('');refresh();}
  });
  const removeMemory=(id:string)=>void run(async()=>{
    await historyRequest(token,'/memory/'+encodeURIComponent(id),'DELETE');if(alive.current)refresh();
  });
  const copy=async(text:string)=>{try{await navigator.clipboard.writeText(text);setNotice('Copied.');}catch{setNotice('Select and copy the text manually.');}};
  return <div className="grid min-w-0 gap-3 min-[1200px]:grid-cols-[250px_minmax(0,1fr)]">
    <aside data-vanta-origin-menu aria-label="Conversation history" className={`vc-panel min-w-0 space-y-3 p-3 ${sidebar?'block':'hidden'} min-[1200px]:block`}>
      <div className="flex items-center justify-between"><h2 className="font-semibold">Chats</h2><button className={btn+' min-[1200px]:hidden'} onClick={()=>setSidebar(false)} aria-label="Close history"><X size={18}/></button></div>
      <button className="vc-focus flex min-h-11 w-full items-center gap-2 rounded-lg bg-console-gold-soft px-3 text-sm text-console-gold" disabled={busy||unsaved} onClick={newChat}><Plus size={18}/> New chat</button>
      <label className="flex items-center gap-2 rounded-lg border border-console-border px-2"><Search size={16}/><input className="min-h-11 min-w-0 flex-1 bg-transparent text-sm outline-none" maxLength={120} value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search chats" aria-label="Search saved conversations"/></label>
      <div className="flex gap-1"><button className={btn} aria-pressed={!archived} onClick={()=>setArchived(false)}>Recent</button><button className={btn} aria-pressed={archived} onClick={()=>setArchived(true)}>Archived</button><button className={btn} disabled={busy} onClick={refresh} aria-label="Refresh history"><RefreshCw size={16}/></button></div>
      <div className="max-h-[50vh] space-y-1 overflow-auto overscroll-contain">{list.length===0&&<p className="text-xs text-console-text-3">No matching saved chats.</p>}{list.map(c=><button key={c.id} disabled={busy||unsaved} aria-current={chat?.id===c.id?'true':undefined} className={`vc-focus block min-h-11 w-full truncate rounded-lg px-2 text-left text-sm ${chat?.id===c.id?'bg-console-gold-soft':''}`} onClick={()=>openChat(c.id)}>{c.title}</button>)}</div>
      <p className="text-xs text-console-text-3">Saved chats sync when you open or reload them. Chats expire after 90 days without a message update. Maximum 50 chats.</p>
      <button className={btn} disabled={busy} onClick={()=>setConfirm('clear')}><Trash2 size={15}/> Clear all chats</button>
      <button className={btn} disabled={busy} onClick={()=>setMemoryOpen(v=>!v)} aria-expanded={memoryOpen}>Memory &amp; privacy</button>
    </aside>
    <section className="vc-panel flex min-w-0 flex-col overflow-hidden">
      <header className="flex flex-wrap items-center gap-2 border-b border-console-border px-3 py-2">
        <button className={btn+' min-[1200px]:hidden'} aria-label="Toggle chat history" aria-expanded={sidebar} onClick={()=>setSidebar(v=>!v)}><Menu size={20}/></button>
        <Sparkles className="text-console-gold" size={22}/><span className="font-semibold">V-Ai</span>
        <select className={field+' ml-auto'} aria-label="Model" value={model} disabled={busy} onChange={e=>setModel(e.target.value)}><option value="auto">Auto</option><option value="reasoning" disabled={!models.includes('reasoning')}>Reasoning</option></select>
        <button className={btn} disabled={busy||unsaved} aria-label="New chat" onClick={newChat}><Plus size={20}/></button>
        <button className={btn} disabled={busy} aria-label="Reload saved chat" onClick={reload}><RefreshCw size={18}/></button>
      </header>
      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-4 px-4 py-6 sm:px-6">
        <p className="text-xs text-console-text-2">Your chats are saved to your VANTA account. Text and any enabled memory notes are sent to OpenAI when you ask V-Ai. Image, research, files and voice are not connected yet.</p>
        {chat&&<div className="flex flex-wrap items-center gap-1"><h2 className="min-w-0 flex-1 break-words font-semibold">{chat.title}</h2><button className={btn} disabled={busy||unsaved} aria-label="Rename chat" onClick={()=>setRename(chat.title)}><Pencil size={16}/></button><button className={btn} disabled={busy||unsaved} onClick={()=>updateChat({archived:!chat.archived})}><Archive size={16}/>{chat.archived?'Restore':'Archive'}</button><button className={btn} disabled={busy} aria-label="Delete chat" onClick={()=>setConfirm('delete')}><Trash2 size={16}/></button></div>}
        {rename!==null&&<div className="flex flex-wrap gap-2"><input className={field+' flex-1'} aria-label="New title" maxLength={80} value={rename} onChange={e=>setRename(e.target.value)}/><button className={btn} disabled={busy||!rename.trim()} onClick={()=>updateChat({title:rename})}>Save title</button><button className={btn} onClick={()=>setRename(null)}>Cancel</button></div>}
        {confirm&&<div role="alert" className="rounded-lg border border-console-border p-3"><p>{confirm==='clear'?'Permanently delete all saved conversations?':confirm==='delete'?'Permanently delete this saved conversation?':'Disable memory and permanently remove all saved notes?'}</p><div className="flex gap-2"><button className={btn} disabled={busy} onClick={()=>confirm==='memory-off'?changeMemory(false):erase(confirm==='clear')}>Confirm</button><button className={btn} onClick={()=>setConfirm(null)}>Cancel</button></div></div>}
        {memoryOpen&&<div className="space-y-2 rounded-lg border border-console-border p-3"><h3 className="font-semibold">Memory &amp; privacy</h3><p className="text-xs text-console-text-2">Off by default. Save only preferences you want V-Ai to reuse. Notes expire after 90 days; disabling memory deletes all notes. Deleting a chat does not delete separately saved memories. Previously sent prompts cannot be recalled.</p><button className={btn} disabled={busy||!memoryReady} onClick={()=>memory.enabled?setConfirm('memory-off'):changeMemory(true)}>{memory.enabled?'Disable memory':'Enable memory'}</button>{memory.enabled&&<><ul className="space-y-2">{memory.notes.map(n=><li key={n.id} className="flex items-center gap-2"><span className="min-w-0 flex-1 break-words text-sm">{n.content}</span><button className={btn} disabled={busy} aria-label="Delete saved memory" onClick={()=>removeMemory(n.id)}><Trash2 size={16}/></button></li>)}</ul><textarea aria-label="New memory note" className={field+' w-full py-2'} value={note} maxLength={500} onChange={e=>setNote(e.target.value)} placeholder="Example: I prefer short captions."/><button className={btn} disabled={busy||!memoryReady||!note.trim()||memory.notes.length>=10} onClick={addMemory}>Save memory note</button></>}</div>}
        {!chat?.messages.length&&live===null&&<div className="py-8 text-center"><Sparkles className="mx-auto mb-3 text-console-gold" size={42}/><h2 className="text-xl font-semibold">What can I help you create?</h2><div className="mt-4 flex flex-wrap justify-center gap-2"><button className={btn} disabled={busy} onClick={()=>setComposer('Help me write a caption for ')}><Pencil size={16}/> Write content</button><button className={btn} disabled><Image size={16}/> Image</button><button className={btn} disabled><Globe size={16}/> Research</button><button className={btn} disabled><FileText size={16}/> Files</button><button className={btn} disabled><AudioLines size={16}/> Voice</button></div></div>}
        {chat?.messages.map((m,i)=><div key={i} className={(m.role==='assistant'?'mr-auto ':'ml-auto ')+'max-w-[95%] rounded-2xl border border-console-border bg-console-bg2 p-3 sm:max-w-[85%]'}><p className="mb-2 text-xs text-console-text-3">{m.role==='assistant'?'V-Ai':'You'}{m.status==='interrupted'?' · Interrupted':''}</p><VAiFormattedText text={m.content}/><div className="flex justify-end gap-1"><button className={btn} aria-label="Copy message" onClick={()=>void copy(m.content)}><Copy size={16}/></button>{m.role==='user'&&<button className={btn} disabled={busy||unsaved||chat?.archived} aria-label="Edit message" onClick={()=>{setComposer(m.content);setEditIndex(i);input.current?.focus();}}><Pencil size={16}/></button>}</div></div>)}
        {live!==null&&<div className="mr-auto max-w-[95%] rounded-2xl border border-console-border bg-console-bg2 p-3"><p className="mb-2 text-xs text-console-text-3">V-Ai · Responding…</p><VAiFormattedText text={live||'Thinking…'}/></div>}
      </div>
      <div className="mx-auto w-full max-w-3xl px-3 pb-4 sm:px-6">
        <div className="rounded-2xl border border-console-border bg-console-bg2 p-3">
          {editIndex!==null&&<p className="text-xs">Editing this message replaces subsequent turns. <button className={btn} disabled={busy} onClick={()=>{setEditIndex(null);setComposer('');}}>Cancel</button></p>}
          <textarea ref={input} className="w-full resize-y bg-transparent px-1 py-2 text-sm outline-none" aria-label="Message" placeholder="Ask V-Ai anything…" rows={3} maxLength={20000} disabled={busy||unsaved||chat?.archived} value={composer} onChange={e=>setComposer(e.target.value)}/>
          <div className="flex justify-end gap-1"><button className={btn} disabled={busy||unsaved||chat?.archived||Boolean(composer)||chat?.messages.at(-1)?.role!=='assistant'} onClick={()=>generate(true)} aria-label="Regenerate response"><RotateCcw size={18}/></button><button className={btn} disabled={!busy||live===null} onClick={()=>stream.current?.abort()} aria-label="Stop response"><Square size={17}/></button><button className="grid h-11 w-11 place-items-center rounded-full bg-console-gold text-console-gold-fg disabled:opacity-40" disabled={busy||unsaved||chat?.archived||!composer.trim()} onClick={()=>generate()} aria-label="Send message"><ArrowUp size={22}/></button></div>
        </div>
        <p className="mt-2 text-center text-xs text-console-text-3">AI can make mistakes. Check important information.</p>{notice&&<p role="status" className="mt-2 text-sm text-console-text-2">{notice}</p>}
      </div>
    </section>
  </div>;
}
