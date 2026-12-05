'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowUp, AudioLines, Copy, FileText, Globe, Image, Menu, Mic, Paperclip, Pencil, Plus, RotateCcw, Search, Sparkles, Square, Trash2, X } from 'lucide-react';
import { VAiFormattedText } from './format';
import VAiModelManagerButton from './model-manager-button';
import { basicQuestions, fixtures, localModels, localReply, type LocalModel } from './local-chat';
import VAiVoiceWorkspace from './voice-workspace';
import VAiDocumentWorkspace from './document-workspace';
import { streamVAi, VAiRetryError, VAiRequestError } from '@/lib/vAiStream';
import { recentVAiContext } from '@/lib/vAiContext';
import { API_BASE_URL, authHeaders } from '@/lib/api';
import { imagePromptFromMessage, requestVAiImage } from '@/lib/vAiImage';

type PreviewMessage = { id: number; text: string; attachmentNames: string[]; imageUrl?: string; imageTurn?: boolean; role?: 'user' | 'assistant'; status?: 'streaming' | 'complete' | 'interrupted' };
type Draft = { id: number; text: string; files: File[]; messages: PreviewMessage[]; editId: number | null };
const emptyDraft = (id: number): Draft => ({ id, text: '', files: [], messages: [], editId: null });
const initialDraft = (): Draft => emptyDraft(1);
const iconButton = 'vc-focus inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-console-text-2 hover:bg-console-bg2 disabled:cursor-not-allowed disabled:opacity-40';
const tools = [
  { name: 'Write content', icon: Pencil, prompt: 'Help me write a caption for ' },
  { name: 'Creator insights', icon: Sparkles, prompt: 'Help me understand my audience growth.' },
  { name: 'Create image', icon: Image, prompt: '' },
  { name: 'Deep research', icon: Globe, prompt: '' },
  { name: 'Analyse file', icon: FileText, prompt: '' },
  { name: 'Voice mode', icon: AudioLines, prompt: '' },
];
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_FILES = 5;
export default function VAiWorkspace({ token = '', inference = false, models = [], provider, images = false, voice = false, documents = false, localMode = false }: { localMode?: boolean; token?: string; inference?: boolean; models?: string[]; provider?: 'groq' | 'openai'; images?: boolean; voice?:boolean; documents?:boolean }) {
  const groq = provider === 'groq' || localMode;
  const [drafts, setDrafts] = useState<Draft[]>(() => [initialDraft()]);
  const [activeId, setActiveId] = useState(1);
  const [query, setQuery] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const [preview, setPreview] = useState(false);
  const [notice, setNotice] = useState('');
  const [model, setModel] = useState(localMode ? 'lite' : 'auto');
  const [busy, setBusy] = useState(false);
  const [imageMode,setImageMode]=useState(false);
  const [tool,setTool]=useState<'document'|'dictation'|'voice'|null>(null);
  const imageUrls=useRef(new Set<string>());
  useEffect(()=>{
    const visible=new Set(drafts.flatMap(d=>d.messages.flatMap(m=>m.imageUrl?[m.imageUrl]:[])));
    for(const url of imageUrls.current)if(!visible.has(url)){URL.revokeObjectURL(url);imageUrls.current.delete(url);}
  },[drafts]);
  useEffect(()=>()=>{for(const url of imageUrls.current)URL.revokeObjectURL(url);imageUrls.current.clear();},[]);
  const activeStream = useRef<AbortController | null>(null);
  useEffect(() => () => activeStream.current?.abort(), []);
  const nextId = useRef(2);
  const nextMessageId = useRef(1);
  const input = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const draft = drafts.find(d => d.id === activeId) ?? drafts[0];
  const editId = draft.editId;
  const messageArea = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const drawer = useRef<HTMLElement>(null);
  const drawerToggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!groq || !input.current) return;
    const el = input.current;
    el.style.height = 'auto';
    el.style.height = Math.min(128, Math.max(44, el.scrollHeight)) + 'px';
  }, [groq, draft.text]);
  useEffect(() => { stickToBottom.current = true; if (messageArea.current) messageArea.current.scrollTop = messageArea.current.scrollHeight; }, [activeId]);
  useEffect(() => { if (groq && stickToBottom.current && messageArea.current) messageArea.current.scrollTop = messageArea.current.scrollHeight; }, [groq, draft.messages, notice]);
  useEffect(() => {
    if (!groq || !showHistory) return;
    const panel = drawer.current;
    panel?.querySelector<HTMLElement>('button')?.focus();
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); setShowHistory(false); }
      if (e.key !== 'Tab' || !panel) return;
      const controls = Array.from(panel.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled])'));
      const first = controls[0], last = controls.at(-1);
      if (!first || !last) return;
      if (e.shiftKey && (document.activeElement === first || !panel.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (document.activeElement === last || !panel.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', handler);
    return () => { document.removeEventListener('keydown',handler); drawerToggle.current?.focus({preventScroll:true}); };
  },[groq,showHistory]);
  const patch = (change: Partial<Draft>) => setDrafts(old => old.map(d => d.id === draft.id ? { ...d, ...change } : d));
  const newChat = () => {
    if (activeStream.current) return;
    if (drafts.length >= 30) { setNotice('Remove a draft before creating another.'); return; }
    const id = nextId.current++;
    setDrafts(old => [emptyDraft(id), ...old]);
    setActiveId(id); setImageMode(false); setPreview(false); setShowHistory(false); setNotice('');
  };
  const remove = (id: number) => {
    if (activeStream.current) return;
    const remaining = drafts.filter(d => d.id !== id);
    if (!remaining.length) {
      const replacement = emptyDraft(nextId.current++);
      setDrafts([replacement]); setActiveId(replacement.id);
    } else { setDrafts(remaining); if (activeId === id) setActiveId(remaining[0].id); }
    if (activeId === id) { setPreview(false); }
  };
  const title = (d: Draft) => (d.messages[0]?.text || d.text).trim().split('\n')[0].slice(0, 64) || 'New chat draft';
  const copy = async (text = draft.text) => {
    try { await navigator.clipboard.writeText(text); setNotice('Copied.'); }
    catch { setNotice('Clipboard unavailable. Select and copy the draft manually.'); }
  };
  const matchingDrafts = drafts.filter(d => [title(d), d.text, ...d.messages.map(m => m.text)].some(text => text.toLowerCase().includes(query.trim().toLowerCase())));
  const addPreviewMessage = () => {
    if (!draft.text.trim()) return;
    if (editId === null && draft.messages.length >= 30) { setNotice('Preview limit reached. Start a new chat draft.'); return; }
    const attachmentNames = draft.files.map(file => file.name);
    const messages = editId === null
      ? [...draft.messages, { id: nextMessageId.current++, text: draft.text, attachmentNames }]
      : draft.messages.map(message => message.id === editId ? { ...message, text: draft.text } : message);
    patch({messages, text: '', files: [], editId: null});
    setPreview(false);
    setNotice('Updated local preview only. Nothing was sent to an AI provider.');
  };
  const generateImageTurn=async(prompt:string,regenerate=false)=>{
    if(!images||!token||activeStream.current)return;
    if(!prompt.trim()||prompt.length>2000){setNotice('Describe your image using up to 2,000 characters.');return;}
    let history=[...draft.messages];
    if(regenerate)history=history.slice(0,-2);
    else if(editId!==null){const index=history.findIndex(m=>m.id===editId);if(index<0)return;history=history.slice(0,index);}
    if(history.length>=30){setNotice('Start a new chat to create another image.');return;}
    const chatId=draft.id,assistantId=nextMessageId.current++,controller=new AbortController();
    activeStream.current=controller;stickToBottom.current=true;setBusy(true);setNotice('');setImageMode(false);
    patch({messages:[...history,{id:nextMessageId.current++,role:'user',text:prompt,attachmentNames:[],imageTurn:true},{id:assistantId,role:'assistant',text:'',attachmentNames:[],imageTurn:true,status:'streaming'}],text:'',editId:null});
    const update=(change:Partial<PreviewMessage>)=>setDrafts(old=>old.map(d=>d.id===chatId?{...d,messages:d.messages.map(m=>m.id===assistantId?{...m,...change}:m)}:d));
    try{
      const blob=await requestVAiImage(API_BASE_URL,authHeaders(token),prompt,controller.signal);
      if(controller.signal.aborted)throw new Error('Request stopped');
      const url=URL.createObjectURL(blob);imageUrls.current.add(url);
      update({imageUrl:url,status:'complete',text:'Image generated'});
    }catch(error){update({status:'interrupted'});if(!controller.signal.aborted)setNotice(error instanceof Error?error.message:'Image unavailable');}
    finally{if(activeStream.current===controller){activeStream.current=null;setBusy(false);}}
  };
  const generate = async (regenerate = false) => {
    if (!inference || activeStream.current || !token || draft.files.length) return;
    if(groq&&!localMode){
      const imagePrompt=regenerate&&draft.messages.at(-1)?.imageTurn ? draft.messages.at(-2)?.text : !regenerate ? (imageMode?draft.text.trim():imagePromptFromMessage(draft.text)) : undefined;
      if(imagePrompt!==undefined){
        if(!images){setNotice('Image generation is not enabled yet.');return;}
        await generateImageTurn(imagePrompt,regenerate);return;
      }
    }
    let history = [...draft.messages];
    if (regenerate) {
      if (draft.text || editId !== null || history.at(-1)?.role !== 'assistant') return;
      history = history.slice(0, -1);
    } else {
      if (!draft.text.trim()) return;
      if (editId !== null) {
        const index = history.findIndex(m => m.id === editId);
        if (index < 0) return;
        history = history.slice(0, index);
      }
      history.push({ id: nextMessageId.current++, text: draft.text, role: 'user', attachmentNames: [] });
    }
    if (localMode) {
      const latest = history.at(-1)?.text.trim().toLowerCase();
      const questions = model === 'basic' ? basicQuestions : fixtures;
      if (!questions.some(q => q.toLowerCase() === latest)) {
        setNotice('Choose one of the listed internal test questions. General chat is not enabled yet.');
        return;
      }
    }
    const full = history.filter(m => !m.imageTurn && m.text.trim() && m.status !== 'interrupted').map(m => ({ role: m.role ?? 'user', content: m.text }));
    let payload = full;
    if (groq) {
      const windowed = recentVAiContext(full);
      if (!windowed) { setNotice('That message is too long for free chat. Shorten it and try again.'); return; }
      payload = windowed;
      if (payload.some(m => m.content.length > 20000) || payload.reduce((sum,m) => sum + m.content.length,0) > 32000) { setNotice('Chat context limit reached. Start a new chat.'); return; }
    } else if (history.some(m => m.text.length > 20000) || history.length > 31 || history.reduce((sum,m) => sum + m.text.length,0) > 32000) { setNotice('Chat context limit reached. Start a new chat.'); return; }
    stickToBottom.current = true;
    const chatId = draft.id;
    const assistantId = nextMessageId.current++;
    const controller = new AbortController();
    activeStream.current = controller;
    setBusy(true); setNotice(''); setPreview(false);
    patch({ messages: [...history, { id: assistantId, text: '', role: 'assistant', status: 'streaming', attachmentNames: [] }], text: '', editId: null });
    const update = (change: (m: PreviewMessage) => PreviewMessage) => setDrafts(old => old.map(d => d.id === chatId ? { ...d, messages: d.messages.map(m => m.id === assistantId ? change(m) : m) } : d));
    try {
      if (localMode) {
        const latest = history.at(-1)?.text ?? '';
        const answer = await localReply(model as LocalModel, latest, controller.signal);
        if (controller.signal.aborted) throw new Error('Response stopped.');
        update(m => ({...m, text:answer}));
      } else {
        await streamVAi(token, model, payload, controller.signal, text => update(m => ({...m, text: m.text + text})));
      }
      update(m => ({...m, status:'complete'}));
    } catch (error) {
      if (groq && (error instanceof VAiRetryError || error instanceof VAiRequestError)) {
        setDrafts(old=>old.map(d=>d.id===chatId ? {...d,messages:draft.messages,text:draft.text,editId:draft.editId} : d));
        setNotice(error.message); return;
      }
      update(m => ({...m, status:'interrupted'}));
      setNotice(controller.signal.aborted ? 'Response stopped.' : error instanceof Error ? error.message : 'Response interrupted.');
    } finally { if (activeStream.current === controller) { activeStream.current = null; setBusy(false); } }
  };
  if (groq) return (
    <div data-vanta-page="v-ai" className="relative flex h-full min-h-0 w-full flex-col overflow-hidden bg-[var(--background)] text-[var(--text-primary)]" style={{paddingTop:'var(--vanta-edge-safe-top, env(safe-area-inset-top, 0px))',paddingBottom:'var(--vanta-visible-safe-bottom, env(safe-area-inset-bottom, 0px))',paddingLeft:'env(safe-area-inset-left, 0px)',paddingRight:'env(safe-area-inset-right, 0px)'}}>
      <header className="flex min-h-14 shrink-0 items-center gap-1 border-b border-[var(--border)] bg-[var(--header-surface)] px-2">
        <Link href="/discover" aria-label="Back to Discover" className="grid h-11 w-11 shrink-0 place-items-center rounded-full hover:bg-[var(--surface-hover)]"><ArrowLeft size={22}/></Link>
        <div className="flex min-w-0 flex-1 items-center gap-2"><Sparkles size={22} className="shrink-0 text-[#c9a227]"/><h1 className="truncate text-base font-semibold">V-Ai</h1><span className="text-xs text-[var(--text-secondary)]">{localMode?'On-device test':'Free'}</span></div>
        <VAiModelManagerButton/>
        <button ref={drawerToggle} type="button" aria-label="Open chat history" disabled={Boolean(tool)} aria-expanded={showHistory} aria-controls={showHistory?'vai-history':undefined} className="grid h-11 w-11 shrink-0 place-items-center rounded-full hover:bg-[var(--surface-hover)]" onClick={()=>setShowHistory(true)}><Menu size={22}/></button>
        <button type="button" disabled={busy||Boolean(tool)} aria-label="New chat" className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-[#c9a227] disabled:opacity-40" onClick={newChat}><Plus size={24}/></button>
      </header>
      {localMode && <div className="shrink-0 border-b border-[var(--border)] px-3 py-2 text-xs text-[var(--text-secondary)]">
        <label className="flex items-center gap-2">Model <select aria-label="Local AI model" disabled={busy} value={model} onChange={e=>{setModel(e.target.value);newChat();}} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2">{localModels.map(id=><option key={id} value={id}>V-Ai {id.charAt(0).toUpperCase()+id.slice(1)}</option>)}</select></label>
        <p className="mt-1">Internal verification only. No cloud fallback. {model==='basic'?'Built-in help; no generative model.':'Turn off Wi-Fi and mobile data before sending a test question.'}</p>
      </div>}
      {tool ? <section className="min-h-0 flex-1 overflow-y-auto p-3" aria-label="V-Ai tool workspace"><button type="button" className="mb-3 flex min-h-11 items-center gap-2 text-sm" onClick={()=>setTool(null)}><ArrowLeft size={18}/> Back to chat</button>{tool==='document'?<VAiDocumentWorkspace token={token} provider="groq" initialOpen/>:<VAiVoiceWorkspace key={tool} token={token} provider="groq" initialOpen dictation={tool==='dictation'} onTranscript={text=>{patch({text:(draft.text+' '+text).trim().slice(0,3000)});setTool(null);}}/>}</section>:<><div ref={messageArea} data-vai-message-scroll className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain" onScroll={e=>{const el=e.currentTarget;stickToBottom.current=el.scrollHeight-el.scrollTop-el.clientHeight<100;}}>
        <div className="mx-auto flex min-h-full w-full max-w-[820px] flex-col px-4 py-5 sm:px-6">
          {!draft.messages.length ? <div className="flex flex-1 flex-col items-center justify-center py-5 text-center">
            <div className="mb-5 grid h-16 w-16 place-items-center rounded-3xl border border-[#c9a227]/30 bg-[#c9a227]/10"><Sparkles size={34} className="text-[#c9a227]"/></div>
            <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">How can I help you?</h2>
            <p className="mt-2 max-w-sm text-sm text-[var(--text-secondary)]">{localMode?'Choose a test question below. General chat requires additional safety validation.':'Ask a question, explore an idea or create something new.'}</p>
            <div className="mt-6 grid w-full max-w-sm grid-cols-1 gap-2 sm:grid-cols-2">{(localMode ? (model==='basic'?basicQuestions:fixtures).map(q=>({label:q,prompt:q})) : [{label:'Write a caption',prompt:'Help me write a caption for '},{label:'Explain something',prompt:'Explain '},{label:'Brainstorm ideas',prompt:'Give me ideas for '},{label:'Learn something new',prompt:'Teach me about '}]).map(item=><button type="button" key={item.label} className="min-h-11 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-left text-sm hover:bg-[var(--surface-hover)]" onClick={()=>{patch({text:item.prompt});input.current?.focus();}}>{item.label}</button>)}</div>
          </div> : <ol aria-label="V-Ai conversation" className="flex flex-col gap-6">{draft.messages.map(message=><li key={message.id} className={message.role==='assistant'?'min-w-0 break-words':'ml-auto max-w-[86%] min-w-0 break-words rounded-2xl bg-[var(--surface-secondary)] px-4 py-3'}>
            {message.role==='assistant' && <div className="mb-2 flex items-center gap-2 text-sm font-medium"><Sparkles size={17} className="text-[#c9a227]"/>V-Ai</div>}
            {message.imageUrl ? <div className="max-w-md space-y-2"><a href={message.imageUrl} target="_blank" rel="noopener noreferrer" aria-label="View generated image full size"><img src={message.imageUrl} alt="V-Ai generated image" className="w-full rounded-2xl object-contain"/></a><a href={message.imageUrl} download="v-ai-image.png" className="inline-flex min-h-11 items-center text-sm text-[#c9a227]">Save image</a></div> : message.text ? <VAiFormattedText text={message.text}/> : message.status==='streaming' ? <p role="status" className="text-sm text-[var(--text-secondary)]">{message.imageTurn?'Creating image…':'Thinking…'}</p> : null}
            {message.status==='interrupted' && <p className="text-sm text-[var(--text-secondary)]">Response interrupted. {message.id===draft.messages.at(-1)?.id && !busy && <button type="button" className="text-[#c9a227] underline" onClick={()=>void generate(true)}>Retry</button>}</p>}
            {message.text && !message.imageTurn && <div className="mt-1 flex gap-1"><button type="button" aria-label="Copy message" className="grid min-h-10 min-w-10 place-items-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]" onClick={()=>void copy(message.text)}><Copy size={16}/></button>{message.role!=='assistant'&&<button type="button" aria-label="Edit message" disabled={busy||Boolean(draft.text)} className="grid min-h-10 min-w-10 place-items-center rounded-lg text-[var(--text-secondary)] disabled:opacity-40" onClick={()=>{patch({text:message.text,editId:message.id});input.current?.focus();}}><Pencil size={16}/></button>}</div>}
          </li>)}</ol>}
        </div>
      </div>
      <footer data-vai-composer className="shrink-0 border-t border-[var(--border)] bg-[var(--background)] px-3 pt-2 pb-2">
        <div className="mx-auto w-full max-w-[820px]">
          {notice && <div role="status" className="mb-2 text-sm text-[var(--text-secondary)]">{notice}{notice.includes('Privacy Center')&&<Link href="/privacy-center?tab=consent" className="ml-2 text-[#c9a227] underline">Open Privacy Center</Link>}</div>}
          {editId!==null&&<div className="mb-1 flex items-center justify-between text-xs text-[var(--text-secondary)]">Editing message<button type="button" className="min-h-10 text-[#c9a227]" onClick={()=>patch({text:'',editId:null})}>Cancel</button></div>}
          {images&&<div className="mb-1 flex items-center gap-2"><button type="button" disabled={busy} aria-pressed={imageMode} onClick={()=>{setImageMode(v=>!v);input.current?.focus();}} className={'flex min-h-10 items-center gap-2 rounded-xl px-3 text-sm '+(imageMode?'bg-[#c9a227]/15 text-[#c9a227]':'text-[var(--text-secondary)]')}><Image size={18}/>{imageMode?'Image mode on':'Create image'}</button></div>}
          <div className="flex items-end gap-2 rounded-[24px] border border-[var(--border)] bg-[var(--surface-secondary)] p-2">
            {documents&&<button type="button" disabled={busy||!inference} aria-label="Attach documents" onClick={()=>setTool('document')} className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] disabled:opacity-40"><Plus size={22}/></button>}
            <textarea ref={input} rows={1} value={draft.text} maxLength={3000} aria-label="Message draft" placeholder={imageMode?'Describe your image…':'Ask V-Ai anything…'} disabled={busy||!inference} className="min-h-11 max-h-32 min-w-0 flex-1 resize-none bg-transparent px-3 py-3 text-base outline-none" onChange={e=>patch({text:e.target.value})} onKeyDown={e=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)&&!e.nativeEvent.isComposing){e.preventDefault();void generate();}}}/>
            {voice&&!busy&&<button type="button" aria-label="Voice input" disabled={!inference} onClick={()=>setTool('dictation')} className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-[var(--text-secondary)]"><Mic size={20}/></button>}
            {voice&&!busy&&!draft.text.trim()?<button type="button" aria-label="Voice conversation" disabled={!inference} onClick={()=>setTool('voice')} className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[#c9a227] text-black disabled:opacity-35"><AudioLines size={22}/></button>:busy ? <button type="button" aria-label="Stop response" onClick={()=>activeStream.current?.abort()} className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[#c9a227] text-black"><Square size={18}/></button> : <button type="button" aria-label="Send message" disabled={!inference||!draft.text.trim()} onClick={()=>void generate()} className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[#c9a227] text-black disabled:opacity-35"><ArrowUp size={22}/></button>}
          </div>
          <p className="mt-1 text-center text-[11px] leading-4 text-[var(--text-secondary)]">V-Ai can make mistakes.</p>
        </div>
      </footer></>}
      {showHistory&&<div className="absolute inset-0 z-30 flex"><button type="button" tabIndex={-1} aria-label="Dismiss chat history" className="absolute inset-0 bg-black/60" onClick={()=>setShowHistory(false)}/><aside ref={drawer} id="vai-history" role="dialog" aria-modal="true" aria-label="Conversation history" className="relative flex h-full w-[85%] max-w-[340px] flex-col border-r border-[var(--border)] bg-[var(--surface)] p-3" style={{paddingTop:'max(12px,var(--vanta-edge-safe-top,env(safe-area-inset-top,0px)))',paddingBottom:'max(12px,var(--vanta-visible-safe-bottom,env(safe-area-inset-bottom,0px)))'}}>
        <div className="flex items-center justify-between"><h2 className="font-semibold">Your chats</h2><button type="button" data-vanta-back-close aria-label="Close chat history" onClick={()=>setShowHistory(false)} className="grid h-11 w-11 place-items-center rounded-full"><X size={22}/></button></div>
        <button type="button" disabled={busy} className="mt-2 flex min-h-11 items-center gap-2 rounded-xl bg-[#c9a227]/15 px-3 text-sm text-[#c9a227] disabled:opacity-40" onClick={newChat}><Plus size={20}/>New chat</button>
        <label className="mt-3 flex items-center gap-2 rounded-xl border border-[var(--border)] px-3"><Search size={17}/><input type="search" aria-label="Search chat drafts" placeholder="Search chats" className="min-h-11 min-w-0 flex-1 bg-transparent text-base outline-none" value={query} onChange={e=>setQuery(e.target.value)}/></label>
        <div className="mt-3 min-h-0 flex-1 overflow-y-auto">{matchingDrafts.length===0&&<p className="p-2 text-sm text-[var(--text-secondary)]">No matching chats.</p>}{matchingDrafts.map(d=><div key={d.id} className={'flex items-center rounded-xl '+(d.id===activeId?'bg-[var(--surface-secondary)]':'')}><button type="button" disabled={busy} aria-current={d.id===activeId?'true':undefined} className="min-h-12 min-w-0 flex-1 truncate px-3 text-left text-sm" onClick={()=>{setActiveId(d.id);setShowHistory(false);setNotice('');setPreview(false);}}>{title(d)}</button><button type="button" disabled={busy} aria-label={'Delete '+title(d)} className="grid min-h-11 min-w-11 place-items-center text-[var(--text-secondary)]" onClick={()=>remove(d.id)}><Trash2 size={16}/></button></div>)}</div>
        <section aria-label="V-Ai privacy and usage" className="mt-2 space-y-1 border-t border-[var(--border)] pt-3 text-xs text-[var(--text-secondary)]">
          <h3 className="font-medium text-[var(--text-primary)]">Privacy &amp; usage</h3>
          <p>{localMode?'Local test requests stay on this device; only fixed fixture IDs reach the native engine. Chats are session-only. No external inference API.':'Text requests may be sent to Groq. Chats are kept only in this session. Shared free usage limits apply.'}</p>
          {images&&<p>Image prompts go to Cloudflare and safety checks use OpenAI. Save images before leaving.</p>}
          <Link href="/privacy-center?tab=consent" className="inline-flex min-h-11 items-center text-[#c9a227] underline">Manage AI consent</Link>
        </section>
      </aside></div>}
    </div>
  );
  return <div className="grid min-w-0 gap-3 min-[1200px]:grid-cols-[230px_minmax(0,1fr)]">
    <aside aria-label="Conversation history" className={`vc-panel min-w-0 space-y-3 p-3 ${showHistory ? 'block' : 'hidden'} min-[1200px]:block`}>
      <div className="flex items-center justify-between gap-2"><h2 className="font-semibold">Chats</h2><button className={iconButton + " min-[1200px]:hidden"} aria-label="Close chat history" onClick={() => setShowHistory(false)}><X size={18}/></button></div>
      <button className="vc-focus flex min-h-11 w-full items-center gap-2 rounded-lg bg-console-gold-soft px-3 text-sm text-console-gold" onClick={newChat}><Plus size={18}/> New chat</button>
      <label className="flex items-center gap-2 rounded-lg border border-console-border px-2"><Search size={16}/><input className="min-h-11 min-w-0 flex-1 bg-transparent text-sm outline-none" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search chats" aria-label="Search chat drafts"/></label>
      <p className="text-xs text-console-text-3">Session chats only. Chats are cleared when you leave this workspace.</p>
      <div className="max-h-[50vh] space-y-1 overflow-y-auto">
        {matchingDrafts.length === 0 && <p className="p-2 text-xs text-console-text-3">No matching chats.</p>}
        {matchingDrafts.map(d => <div key={d.id} className={`flex min-w-0 items-center rounded-lg ${d.id === draft.id ? 'bg-console-gold-soft' : ''}`}>
          <button className="vc-focus min-h-11 min-w-0 flex-1 truncate px-2 text-left text-sm" aria-current={d.id === draft.id ? 'true' : undefined} disabled={busy} onClick={() => {setActiveId(d.id); setPreview(false); setShowHistory(false); setNotice('');}}>{title(d)}</button>
          <button className={iconButton} aria-label={'Delete ' + title(d)} onClick={() => remove(d.id)}><Trash2 size={15}/></button>
        </div>)}
      </div>
    </aside>
    <section className="vc-panel flex min-w-0 flex-col overflow-hidden">
      <header className="flex flex-wrap items-center gap-2 border-b border-console-border px-3 py-2">
        <button className={iconButton + " min-[1200px]:hidden"} aria-label="Toggle chat history" aria-expanded={showHistory} onClick={() => setShowHistory(v => !v)}><Menu size={20}/></button>
        <Sparkles className="text-console-gold" size={22}/><span className="font-semibold">{groq ? 'Free chat' : 'V-Ai'}</span>
        {!groq && <label className="ml-auto flex items-center gap-2 text-xs text-console-text-2">Model<select className="vc-focus min-h-11 min-w-0 max-w-[180px] rounded-lg border border-console-border bg-console-bg2 px-2" disabled={busy} value={model} onChange={e => setModel(e.target.value)}><option value="auto">{inference ? "Auto" : "Auto (not connected)"}</option><option value="reasoning" disabled={!models.includes("reasoning")}>Reasoning</option></select></label>}
        <button className={iconButton + (groq ? ' ml-auto' : '')} aria-label="New chat" onClick={newChat}><Plus size={20}/></button>
      </header>
      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center gap-3 px-4 py-4 sm:px-6">
        {draft.messages.length === 0 && <div className="text-center"><Sparkles size={42} className="mx-auto mb-3 text-console-gold"/><h2 className="text-xl font-semibold sm:text-2xl">{groq ? 'How can I help you?' : 'What can I help you create?'}</h2><p className="mt-2 text-sm text-console-text-2">{groq ? 'Ask V-Ai a question or get help with an idea.' : 'Your AI workspace for creativity and growth.'}</p></div>}
        <p role="status" className="rounded-lg border border-console-border bg-console-bg2 p-3 text-center text-xs text-console-text-2">{inference ? (groq ? 'Free text chat uses Groq. Chats stay in this page session; shared usage limits apply.' : `Text chat sends your messages to ${provider === 'openai' ? 'OpenAI' : 'the configured AI provider'}. Chats stay in this page session; attachments, research and voice are not connected.`) : 'Workspace preview · AI responses, uploads, research and voice are not connected. Drafts stay in this page session only.'}</p>
        {draft.messages.length === 0 && <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {tools.filter(tool => !groq || Boolean(tool.prompt)).map(({name,icon:Icon,prompt}) => <button key={name} className="vc-focus flex min-h-16 flex-col items-start gap-2 rounded-lg border border-console-border p-3 text-left text-sm disabled:opacity-50" disabled={busy || !prompt} onClick={() => {patch({text: draft.text ? draft.text + '\n' + prompt : prompt}); setPreview(false); input.current?.focus();}}><Icon size={19} className="text-console-gold"/><span>{name}</span>{!prompt && <span className="text-xs text-console-text-3">Coming later</span>}</button>)}
        </div>}
        {draft.messages.length > 0 && <ol aria-label="Local conversation preview" className="space-y-4">{draft.messages.map(message => <li key={message.id} className={(message.role === "assistant" ? "mr-auto " : "ml-auto ") + "max-w-[95%] rounded-2xl border border-console-border bg-console-bg2 p-3 sm:max-w-[85%]"}><p className="mb-2 text-xs text-console-text-3">{message.role === 'assistant' ? 'V-Ai' : inference ? 'You' : 'You · Local preview'}{message.status === 'streaming' ? ' · Responding…' : message.status === 'interrupted' ? ' · Interrupted' : ''}</p><VAiFormattedText text={message.text}/>{message.attachmentNames.length > 0 && <p className="mt-2 break-all text-xs text-console-text-3">Selected files: {message.attachmentNames.join(", ")}</p>}<div className="mt-1 flex justify-end gap-1"><button className={iconButton} aria-label="Copy preview message" onClick={() => void copy(message.text)}><Copy size={16}/></button><button className={iconButton} disabled={busy || message.role === 'assistant' || Boolean(draft.text || draft.files.length)} aria-label="Edit preview message" onClick={() => {patch({text:message.text, editId:message.id}); input.current?.focus();}}><Pencil size={16}/></button></div></li>)}</ol>}
        {preview && draft.text && <div className="rounded-xl border border-console-border p-4"><div className="mb-3 flex items-center justify-between"><span className="text-xs text-console-text-3">Your draft preview</span><button className={iconButton} aria-label="Edit draft" onClick={() => {setPreview(false); input.current?.focus();}}><Pencil size={16}/></button></div><VAiFormattedText text={draft.text}/></div>}
      </div>
      <div className="mx-auto w-full max-w-3xl px-3 pb-4 sm:px-6">
        <div className="rounded-2xl border border-console-border bg-console-bg2 p-3">
          {draft.files.length > 0 && <ul className="mb-2 flex flex-wrap gap-2">{draft.files.map((f,i) => <li key={i} className="flex max-w-full items-center gap-1 rounded-lg border border-console-border px-2 text-xs"><span className="max-w-[150px] truncate">{f.name}</span><button className={iconButton} aria-label={'Remove ' + f.name} onClick={() => patch({files:draft.files.filter((_,j)=>j!==i)})}><X size={14}/></button></li>)}</ul>}
          {editId !== null && <p className="mb-2 text-xs text-console-text-2">Editing local preview message <button className="vc-focus underline" onClick={() => {patch({text:"", files:[], editId:null});}}>Cancel edit</button></p>}
          <textarea disabled={busy} ref={input} value={draft.text} maxLength={20000} onChange={e => patch({text:e.target.value})} placeholder="Ask V-Ai anything…" aria-label="Message draft" rows={3} className="w-full resize-y bg-transparent px-1 py-2 text-sm outline-none"/>
          <input ref={fileInput} type="file" multiple accept=".png,.jpg,.jpeg,.webp,.gif,.avif,.heic,.heif,.bmp,.pdf,.txt,.csv,.docx,.xlsx" className="hidden" onChange={e => {
            const selected = Array.from(e.target.files ?? []);
            const valid = selected.filter(f => f.size > 0 && f.size <= MAX_FILE_BYTES && /\.(png|jpe?g|webp|gif|avif|heic|heif|bmp|pdf|txt|csv|docx|xlsx)$/i.test(f.name));
            const room = MAX_FILES - draft.files.length;
            patch({files:[...draft.files,...valid.slice(0,room)]});
            setNotice(valid.length !== selected.length || valid.length > room ? 'Select supported, nonempty files: up to five, 10 MB each. Nothing was uploaded.' : 'Files selected locally; uploads are not connected.');
            e.target.value='';
          }}/>
          <div className="flex flex-wrap items-center gap-1">
            {!groq && <button className={iconButton} aria-label="Select attachments locally" disabled={inference || busy || editId !== null} onClick={() => fileInput.current?.click()}><Paperclip size={19}/></button>}
            {!groq && <label className="flex items-center gap-1 text-xs text-console-text-2">Tools<select aria-label="AI tool selector" className="min-h-11 max-w-[130px] rounded-lg bg-console-bg2" defaultValue="chat"><option value="chat">Chat</option><option disabled>Image generation</option><option disabled>Deep research</option><option disabled>Voice</option><option disabled>Files</option></select></label>}
            <button className={iconButton} disabled={!draft.text} aria-label="Preview formatting" onClick={() => setPreview(v => !v)}><FileText size={18}/></button>
            <button className={iconButton} disabled={!draft.text} aria-label="Copy draft" onClick={() => void copy()}><Copy size={17}/></button>
            <div className="ml-auto flex gap-1">
              <button className={iconButton} disabled={!inference || busy || Boolean(draft.text) || draft.messages.at(-1)?.role !== "assistant"} onClick={() => void generate(true)} title="Regenerate response" aria-label={inference ? "Regenerate response" : "Regenerate response (unavailable)"}><RotateCcw size={18}/></button>
              <button className={iconButton} disabled={!busy} onClick={() => activeStream.current?.abort()} title="Stop response" aria-label={inference ? "Stop response" : "Stop response (unavailable)"}><Square size={17}/></button>
              <button className="grid h-11 w-11 place-items-center rounded-full bg-console-gold text-console-gold-fg disabled:opacity-50" disabled={!inference || busy || !draft.text.trim() || Boolean(draft.files.length)} onClick={() => void generate()} title={inference ? "Send to V-Ai" : "AI provider not connected"} aria-label={inference ? "Send message" : "Send message (unavailable)"}><ArrowUp size={22}/></button>
            </div>
          </div>
        </div>
        {!inference && <button className="vc-focus mt-2 min-h-11 rounded-lg border border-console-border px-3 text-sm text-console-text-2 disabled:opacity-40" disabled={!draft.text.trim()} onClick={addPreviewMessage}>{editId === null ? "Add to local chat preview" : "Save preview edit"}</button>}
        <p className="mt-2 text-center text-xs text-console-text-3">AI can make mistakes. Check important information.</p>
        {notice && <div role="status" className="mt-2 text-sm text-console-text-2">{notice}{notice.includes('Privacy Center') && <a className="ml-2 text-console-gold underline" href="/privacy-center?tab=consent">Open Privacy Center</a>}</div>}
      </div>
    </section>
  </div>;
}
