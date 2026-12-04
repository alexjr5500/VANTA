'use client';
import { useRef, useState } from 'react';
import { ArrowUp, AudioLines, Copy, FileText, Globe, Image, Menu, Paperclip, Pencil, Plus, RotateCcw, Search, Sparkles, Square, Trash2, X } from 'lucide-react';
import { VAiFormattedText } from './format';

type PreviewMessage = { id: number; text: string; attachmentNames: string[] };
type Draft = { id: number; text: string; files: File[]; messages: PreviewMessage[] };
const emptyDraft = (id: number): Draft => ({ id, text: '', files: [], messages: [] });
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
export default function VAiWorkspace() {
  const [drafts, setDrafts] = useState<Draft[]>(() => [initialDraft()]);
  const [activeId, setActiveId] = useState(1);
  const [query, setQuery] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const [preview, setPreview] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [notice, setNotice] = useState('');
  const [model, setModel] = useState('auto');
  const nextId = useRef(2);
  const nextMessageId = useRef(1);
  const input = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const draft = drafts.find(d => d.id === activeId) ?? drafts[0];
  const patch = (change: Partial<Draft>) => setDrafts(old => old.map(d => d.id === draft.id ? { ...d, ...change } : d));
  const newChat = () => {
    if (drafts.length >= 30) { setNotice('Remove a draft before creating another.'); return; }
    const id = nextId.current++;
    setDrafts(old => [emptyDraft(id), ...old]);
    setActiveId(id); setPreview(false); setEditId(null); setShowHistory(false); setNotice('');
  };
  const remove = (id: number) => {
    const remaining = drafts.filter(d => d.id !== id);
    if (!remaining.length) {
      const replacement = emptyDraft(nextId.current++);
      setDrafts([replacement]); setActiveId(replacement.id);
    } else { setDrafts(remaining); if (activeId === id) setActiveId(remaining[0].id); }
    if (activeId === id) { setPreview(false); setEditId(null); }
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
    patch({messages, text: '', files: []});
    setEditId(null); setPreview(false);
    setNotice('Updated local preview only. Nothing was sent to an AI provider.');
  };
  return <div className="grid min-w-0 gap-3 min-[1200px]:grid-cols-[230px_minmax(0,1fr)]">
    <aside aria-label="Conversation history" className={`vc-panel min-w-0 space-y-3 p-3 ${showHistory ? 'block' : 'hidden'} min-[1200px]:block`}>
      <div className="flex items-center justify-between gap-2"><h2 className="font-semibold">Chats</h2><button className={iconButton + " min-[1200px]:hidden"} aria-label="Close chat history" onClick={() => setShowHistory(false)}><X size={18}/></button></div>
      <button className="vc-focus flex min-h-11 w-full items-center gap-2 rounded-lg bg-console-gold-soft px-3 text-sm text-console-gold" onClick={newChat}><Plus size={18}/> New chat</button>
      <label className="flex items-center gap-2 rounded-lg border border-console-border px-2"><Search size={16}/><input className="min-h-11 min-w-0 flex-1 bg-transparent text-sm outline-none" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search chats" aria-label="Search chat drafts"/></label>
      <p className="text-xs text-console-text-3">Session drafts only. Saved conversations arrive with AI connectivity.</p>
      <div className="max-h-[50vh] space-y-1 overflow-y-auto">
        {matchingDrafts.length === 0 && <p className="p-2 text-xs text-console-text-3">No matching chats.</p>}
        {matchingDrafts.map(d => <div key={d.id} className={`flex min-w-0 items-center rounded-lg ${d.id === draft.id ? 'bg-console-gold-soft' : ''}`}>
          <button className="vc-focus min-h-11 min-w-0 flex-1 truncate px-2 text-left text-sm" aria-current={d.id === draft.id ? 'true' : undefined} onClick={() => {setActiveId(d.id); setPreview(false); setEditId(null); setShowHistory(false); setNotice('');}}>{title(d)}</button>
          <button className={iconButton} aria-label={'Delete ' + title(d)} onClick={() => remove(d.id)}><Trash2 size={15}/></button>
        </div>)}
      </div>
    </aside>
    <section className="vc-panel flex min-w-0 flex-col overflow-hidden">
      <header className="flex flex-wrap items-center gap-2 border-b border-console-border px-3 py-2">
        <button className={iconButton + " min-[1200px]:hidden"} aria-label="Toggle chat history" aria-expanded={showHistory} onClick={() => setShowHistory(v => !v)}><Menu size={20}/></button>
        <Sparkles className="text-console-gold" size={22}/><span className="font-semibold">V-Ai</span>
        <label className="ml-auto flex items-center gap-2 text-xs text-console-text-2">Model<select className="vc-focus min-h-11 min-w-0 max-w-[180px] rounded-lg border border-console-border bg-console-bg2 px-2" value={model} onChange={e => setModel(e.target.value)}><option value="auto">Auto (not connected)</option><option value="fast" disabled>Fast — upcoming</option><option value="reasoning" disabled>Reasoning — upcoming</option></select></label>
        <button className={iconButton} aria-label="New chat" onClick={newChat}><Plus size={20}/></button>
      </header>
      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center gap-5 px-4 py-8 sm:px-6">
        {draft.messages.length === 0 && <div className="text-center"><Sparkles size={42} className="mx-auto mb-3 text-console-gold"/><h2 className="text-xl font-semibold sm:text-2xl">What can I help you create?</h2><p className="mt-2 text-sm text-console-text-2">Your AI workspace for creativity and growth.</p></div>}
        <p role="status" className="rounded-lg border border-console-border bg-console-bg2 p-3 text-center text-xs text-console-text-2">Workspace preview · AI responses, uploads, research and voice are not connected. Drafts stay in this page session only.</p>
        {draft.messages.length === 0 && <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {tools.map(({name,icon:Icon,prompt}) => <button key={name} className="vc-focus flex min-h-16 flex-col items-start gap-2 rounded-lg border border-console-border p-3 text-left text-sm disabled:opacity-50" disabled={!prompt} onClick={() => {patch({text: draft.text ? draft.text + '\n' + prompt : prompt}); setPreview(false); input.current?.focus();}}><Icon size={19} className="text-console-gold"/><span>{name}</span>{!prompt && <span className="text-xs text-console-text-3">Coming later</span>}</button>)}
        </div>}
        {draft.messages.length > 0 && <ol aria-label="Local conversation preview" className="space-y-4">{draft.messages.map(message => <li key={message.id} className="ml-auto max-w-[95%] rounded-2xl border border-console-border bg-console-bg2 p-3 sm:max-w-[85%]"><p className="mb-2 text-xs text-console-text-3">You · Local preview</p><VAiFormattedText text={message.text}/>{message.attachmentNames.length > 0 && <p className="mt-2 break-all text-xs text-console-text-3">Selected files: {message.attachmentNames.join(", ")}</p>}<div className="mt-1 flex justify-end gap-1"><button className={iconButton} aria-label="Copy preview message" onClick={() => void copy(message.text)}><Copy size={16}/></button><button className={iconButton} disabled={Boolean(draft.text || draft.files.length)} aria-label="Edit preview message" onClick={() => {setEditId(message.id); patch({text:message.text}); input.current?.focus();}}><Pencil size={16}/></button></div></li>)}</ol>}
        {preview && draft.text && <div className="rounded-xl border border-console-border p-4"><div className="mb-3 flex items-center justify-between"><span className="text-xs text-console-text-3">Your draft preview</span><button className={iconButton} aria-label="Edit draft" onClick={() => {setPreview(false); input.current?.focus();}}><Pencil size={16}/></button></div><VAiFormattedText text={draft.text}/></div>}
      </div>
      <div className="mx-auto w-full max-w-3xl px-3 pb-4 sm:px-6">
        <div className="rounded-2xl border border-console-border bg-console-bg2 p-3">
          {draft.files.length > 0 && <ul className="mb-2 flex flex-wrap gap-2">{draft.files.map((f,i) => <li key={i} className="flex max-w-full items-center gap-1 rounded-lg border border-console-border px-2 text-xs"><span className="max-w-[150px] truncate">{f.name}</span><button className={iconButton} aria-label={'Remove ' + f.name} onClick={() => patch({files:draft.files.filter((_,j)=>j!==i)})}><X size={14}/></button></li>)}</ul>}
          {editId !== null && <p className="mb-2 text-xs text-console-text-2">Editing local preview message <button className="vc-focus underline" onClick={() => {setEditId(null); patch({text:"", files:[]});}}>Cancel edit</button></p>}
          <textarea ref={input} value={draft.text} maxLength={20000} onChange={e => patch({text:e.target.value})} placeholder="Ask V-Ai anything…" aria-label="Message draft" rows={3} className="w-full resize-y bg-transparent px-1 py-2 text-sm outline-none"/>
          <input ref={fileInput} type="file" multiple accept=".png,.jpg,.jpeg,.webp,.gif,.avif,.heic,.heif,.bmp,.pdf,.txt,.csv,.docx,.xlsx" className="hidden" onChange={e => {
            const selected = Array.from(e.target.files ?? []);
            const valid = selected.filter(f => f.size > 0 && f.size <= MAX_FILE_BYTES && /\.(png|jpe?g|webp|gif|avif|heic|heif|bmp|pdf|txt|csv|docx|xlsx)$/i.test(f.name));
            const room = MAX_FILES - draft.files.length;
            patch({files:[...draft.files,...valid.slice(0,room)]});
            setNotice(valid.length !== selected.length || valid.length > room ? 'Select supported, nonempty files: up to five, 10 MB each. Nothing was uploaded.' : 'Files selected locally; uploads are not connected.');
            e.target.value='';
          }}/>
          <div className="flex flex-wrap items-center gap-1">
            <button className={iconButton} aria-label="Select attachments locally" disabled={editId !== null} onClick={() => fileInput.current?.click()}><Paperclip size={19}/></button>
            <label className="flex items-center gap-1 text-xs text-console-text-2">Tools<select aria-label="AI tool selector" className="min-h-11 max-w-[130px] rounded-lg bg-console-bg2" defaultValue="chat"><option value="chat">Chat</option><option disabled>Image generation</option><option disabled>Deep research</option><option disabled>Voice</option><option disabled>Files</option></select></label>
            <button className={iconButton} disabled={!draft.text} aria-label="Preview formatting" onClick={() => setPreview(v => !v)}><FileText size={18}/></button>
            <button className={iconButton} disabled={!draft.text} aria-label="Copy draft" onClick={() => void copy()}><Copy size={17}/></button>
            <div className="ml-auto flex gap-1">
              <button className={iconButton} disabled title="Available when AI is connected" aria-label="Regenerate response (unavailable)"><RotateCcw size={18}/></button>
              <button className={iconButton} disabled title="No active response" aria-label="Stop response (unavailable)"><Square size={17}/></button>
              <button className="grid h-11 w-11 place-items-center rounded-full bg-console-gold text-console-gold-fg opacity-50" disabled title="AI provider not connected" aria-label="Send message (unavailable)"><ArrowUp size={22}/></button>
            </div>
          </div>
        </div>
        <button className="vc-focus mt-2 min-h-11 rounded-lg border border-console-border px-3 text-sm text-console-text-2 disabled:opacity-40" disabled={!draft.text.trim()} onClick={addPreviewMessage}>{editId === null ? "Add to local chat preview" : "Save preview edit"}</button>
        <p className="mt-2 text-center text-xs text-console-text-3">AI can make mistakes. Check important information.</p>
        {notice && <p role="status" className="mt-2 text-xs text-console-text-2">{notice}</p>}
      </div>
    </section>
  </div>;
}
