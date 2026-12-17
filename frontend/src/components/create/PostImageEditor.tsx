'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Crop as CropIcon, RotateCw, SlidersHorizontal, Sparkles, Type, Pencil, Undo2, X } from 'lucide-react';
import { cropFromPoints, exportImageEdit, FILTERS, fullCrop, initialImageEdit, renderImageEdit, type ImageEdit, type Point } from '@/lib/postImageEdit';

type Tool = 'Crop' | 'Adjust' | 'Filters' | 'Text' | 'Draw';
const tools = [{ name: 'Crop', icon: CropIcon }, { name: 'Adjust', icon: SlidersHorizontal },
  { name: 'Filters', icon: Sparkles }, { name: 'Text', icon: Type }, { name: 'Draw', icon: Pencil }] as const;
const colors = ['#ffffff', '#000000', '#c9a227', '#ff453a', '#30d158', '#32ade6'];
const control = 'min-h-11 rounded-lg border border-[var(--border)] px-3 text-sm font-medium disabled:opacity-40';

export default function PostImageEditor({ file, onCancel, onSave }: {
  file: File; onCancel: () => void; onSave: (file: File) => void;
}) {
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [edit, setEdit] = useState(initialImageEdit);
  const [history, setHistory] = useState<ImageEdit[]>([]);
  const [tool, setTool] = useState<Tool>('Crop');
  const [color, setColor] = useState('#ffffff');
  const [brush, setBrush] = useState(2);
  const [text, setText] = useState('');
  const [textSize, setTextSize] = useState(7);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [renderError, setRenderError] = useState('');
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const focus = useRef<HTMLButtonElement>(null);
  const pointer = useRef<{ id: number; start: Point; before: ImageEdit } | null>(null);
  const saving = useRef(false);
  const alive = useRef(false);
  const previousFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    alive.current = true;
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    focus.current?.focus({ preventScroll: true });
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { if (alive.current) setImage(img); };
    img.onerror = () => { if (alive.current) setError('This image cannot be decoded. Keep the original or select another photo.'); };
    img.src = url;
    return () => { alive.current = false; img.onload = null; img.onerror = null; URL.revokeObjectURL(url); previousFocus.current?.focus({ preventScroll: true }); };
  }, [file]);

  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault(); event.stopPropagation();
      if (!saving.current) onCancel();
    };
    document.addEventListener('keydown', escape, true);
    return () => document.removeEventListener('keydown', escape, true);
  }, [onCancel]);

  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const measure = () => setStageSize({ width: Math.max(0, element.clientWidth - 16), height: Math.max(0, element.clientHeight - 16) });
    measure();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    observer?.observe(element);
    window.addEventListener('resize', measure);
    return () => { observer?.disconnect(); window.removeEventListener('resize', measure); };
  }, []);

  // The crop tool shows the whole rotated image plus an adjustable crop frame;
  // all other tools display the exact composition that will be exported.
  useEffect(() => {
    if (!image || !canvas.current) return;
    try {
      const preview = tool === 'Crop' ? { ...edit, crop: fullCrop(), strokes: [], texts: [] } : edit;
      renderImageEdit(canvas.current, image, preview, 1000);
      setRenderError('');
    } catch (err) { setRenderError(err instanceof Error ? err.message : 'Unable to render preview.'); }
  }, [image, edit, tool]);

  const remember = (before: ImageEdit) => setHistory(previous => [...previous.slice(-29), before]);
  const change = (patch: Partial<ImageEdit>) => { remember(edit); setEdit(previous => ({ ...previous, ...patch })); };
  const undo = () => {
    const last = history[history.length - 1];
    if (last) { setEdit(last); setHistory(previous => previous.slice(0, -1)); }
  };
  const point = (event: React.PointerEvent<HTMLCanvasElement>): Point => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)) };
  };
  const start = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (busy || pointer.current || !['Crop', 'Draw', 'Text'].includes(tool)) return;
    const p = point(event);
    if (tool === 'Text') {
      if (!text.trim() || edit.texts.length >= 20) return;
      change({ texts: [...edit.texts, { ...p, text: text.trim(), color, size: textSize / 100 }] });
      setText(''); return;
    }
    if (tool === 'Draw' && edit.strokes.length >= 100) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    pointer.current = { id: event.pointerId, start: p, before: edit };
    if (tool === 'Draw') setEdit(previous => ({ ...previous, strokes: [...previous.strokes, { points: [p], color, width: brush / 100 }] }));
  };
  const move = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const active = pointer.current;
    if (!active || active.id !== event.pointerId) return;
    const p = point(event);
    if (tool === 'Crop') setEdit(previous => ({ ...previous, crop: cropFromPoints(active.start, p) }));
    else if (tool === 'Draw') setEdit(previous => {
      const strokes = previous.strokes.slice();
      const last = strokes[strokes.length - 1];
      if (!last || last.points.length >= 2000) return previous;
      strokes[strokes.length - 1] = { ...last, points: [...last.points, p] };
      return { ...previous, strokes };
    });
  };
  const end = (event: React.PointerEvent<HTMLCanvasElement>, cancel = false) => {
    const active = pointer.current;
    if (!active || active.id !== event.pointerId) return;
    pointer.current = null;
    if (cancel) setEdit(active.before);
    else remember(active.before);
  };
  const save = async () => {
    if (!image || saving.current || renderError || pointer.current) return;
    saving.current = true; setBusy(true); setError('');
    try {
      const output = await exportImageEdit(image, file, edit);
      if (alive.current) onSave(output);
    } catch (err) { if (alive.current) setError(err instanceof Error ? err.message : 'Unable to save.'); }
    finally { saving.current = false; if (alive.current) setBusy(false); }
  };
  const aspectCrop = (ratio: number) => {
    if (!image) return;
    const rotated = edit.turns % 2 ? image.naturalHeight / image.naturalWidth : image.naturalWidth / image.naturalHeight;
    const width = Math.min(1, ratio / rotated);
    const height = Math.min(1, rotated / ratio);
    change({ crop: { x: (1 - width) / 2, y: (1 - height) / 2, width, height } });
  };
  const rotatedRatio = image ? (edit.turns % 2 ? image.naturalHeight / image.naturalWidth : image.naturalWidth / image.naturalHeight) : 1;
  const ratio = tool === 'Crop' ? rotatedRatio : rotatedRatio * edit.crop.width / edit.crop.height;
  const displayWidth = Math.min(stageSize.width, stageSize.height * ratio);
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="Edit post image" className="fixed inset-x-0 top-0 bottom-[var(--vanta-kb,0px)] z-[350] flex min-h-0 flex-col bg-[var(--background)] text-[var(--text-primary)]"
      onKeyDown={event => {
        if (event.key !== 'Tab') return;
        const elements = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled)'));
        const first = elements[0], last = elements[elements.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }}>
      <header className="flex shrink-0 items-center gap-2 px-3 pt-[max(4px,var(--vanta-edge-safe-top,env(safe-area-inset-top)))]">
        <button ref={focus} type="button" onClick={onCancel} disabled={busy} aria-label="Cancel image editing" className="grid h-12 w-12 place-items-center"><X size={25} /></button>
        <h2 className="flex-1 text-base font-semibold">Edit photo</h2>
        <button type="button" onClick={undo} disabled={busy || !history.length} aria-label="Undo edit" className="grid h-11 w-11 place-items-center disabled:opacity-35"><Undo2 size={22} /></button>
        <button type="button" onClick={save} disabled={busy || !image || !!renderError} className="min-h-10 rounded-full bg-theme-accent-base px-5 font-bold text-black disabled:opacity-40">{busy ? 'Saving…' : 'Save'}</button>
      </header>
      <div ref={stage} className="flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-black p-2">
        {image ? <div className="relative shrink-0 overflow-hidden" style={{ width: displayWidth, height: displayWidth / ratio }}>
          <canvas ref={canvas} aria-label="Image preview. Drag to crop or draw; tap to place text." className="block h-full w-full touch-none object-fill"
            onPointerDown={start} onPointerMove={move} onPointerUp={event => end(event)} onPointerCancel={event => end(event, true)} onLostPointerCapture={event => end(event, true)} />
          {tool === 'Crop' && <div className="pointer-events-none absolute border-2 border-theme-accent-base shadow-[0_0_0_999px_rgba(0,0,0,0.48)]" style={{ left: edit.crop.x * 100 + '%', top: edit.crop.y * 100 + '%', width: edit.crop.width * 100 + '%', height: edit.crop.height * 100 + '%' }}>
            <div className="absolute inset-0 grid grid-cols-3 grid-rows-3">{Array.from({ length: 9 }, (_, i) => <span key={i} className="border border-white/25" />)}</div>
          </div>}
        </div> : <p className="text-sm text-white/70">{error ? 'Preview unavailable' : 'Opening photo…'}</p>}
      </div>
      {(error || renderError) && <p role="alert" className="shrink-0 px-3 py-2 text-sm text-red-500">{error || renderError}</p>}
      <div className="max-h-[34dvh] shrink-0 space-y-2 overflow-y-auto border-t border-[var(--border)] px-3 py-3">
        {tool === 'Crop' && <>
          <p className="text-xs opacity-75">Drag a crop rectangle, or choose an aspect ratio.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={() => change({ turns: (edit.turns + 1) % 4, crop: fullCrop() })} className={control}><RotateCw size={17} className="mr-1 inline" />Rotate</button>
            <button type="button" disabled={busy} onClick={() => change({ crop: fullCrop() })} className={control}>Original</button>
            {[1, 4/5, 16/9].map((ratio, i) => <button type="button" key={ratio} disabled={busy || !image} onClick={() => aspectCrop(ratio)} className={control}>{['1:1', '4:5', '16:9'][i]}</button>)}
          </div>
        </>}
        {tool === 'Adjust' && (['brightness', 'contrast'] as const).map(key =>
          <label key={key} className="flex items-center gap-3 text-sm"><span className="w-20 capitalize">{key}</span>
            <input aria-label={key} type="range" min="50" max="150" value={edit[key]} disabled={busy}
              onPointerDown={() => remember(edit)} onKeyDown={event => { if (event.key.startsWith('Arrow')) remember(edit); }}
              onChange={event => setEdit(previous => ({ ...previous, [key]: Number(event.target.value) }))} className="min-w-0 flex-1 accent-theme-accent-base" />
            <span className="w-10 tabular-nums">{edit[key]}%</span></label>)}
        {tool === 'Filters' && <div className="flex flex-wrap gap-2">{(Object.keys(FILTERS) as Array<keyof typeof FILTERS>).map(filter => <button type="button" key={filter} disabled={busy} aria-pressed={edit.filter === filter} onClick={() => change({ filter })} className={control + (edit.filter === filter ? ' bg-theme-accent-base text-black' : '')}>{filter}</button>)}</div>}
        {(tool === 'Draw' || tool === 'Text') && <>
          <div className="flex flex-wrap items-center gap-2">{colors.map(value => <button key={value} type="button" disabled={busy} aria-label={'Colour ' + value} aria-pressed={value === color} onClick={() => setColor(value)} className="h-9 w-9 rounded-full border-2" style={{ background: value, borderColor: value === color ? 'rgb(var(--theme-accent-base-rgb))' : '#777' }} />)}</div>
          {tool === 'Draw' ? <><label className="flex items-center gap-3 text-sm">Brush size <input type="range" min="1" max="6" value={brush} onChange={event => setBrush(Number(event.target.value))} className="flex-1 accent-theme-accent-base" /></label><p className="text-xs opacity-75">Draw on the photo. Undo removes the last stroke.</p></> :
            <><textarea aria-label="Overlay text" maxLength={180} rows={2} value={text} onChange={event => setText(event.target.value)} placeholder="Type text, then tap the photo to place it" className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2 text-sm" />
              <label className="flex items-center gap-3 text-sm">Text size <input type="range" min="3" max="15" value={textSize} onChange={event => setTextSize(Number(event.target.value))} className="flex-1 accent-theme-accent-base" /></label>
              <button type="button" disabled={busy || !text.trim() || edit.texts.length >= 20} onClick={() => { change({ texts: [...edit.texts, { x: .5, y: .5, text: text.trim(), color, size: textSize / 100 }] }); setText(''); }} className={control}>Add centered text</button></>}
        </>}
      </div>
      <footer className="flex shrink-0 justify-around gap-1 border-t border-[var(--border)] px-2 pt-2 pb-[max(8px,var(--vanta-edge-safe-bottom,env(safe-area-inset-bottom)))]">
        {tools.map(({ name, icon: Icon }) => <button type="button" key={name} disabled={busy} aria-pressed={tool === name} onClick={() => setTool(name)} className={'flex min-h-12 min-w-0 flex-1 flex-col items-center justify-center gap-1 text-xs ' + (tool === name ? 'text-theme-accent-base' : 'text-[var(--text-primary)]')}><Icon size={22} />{name}</button>)}
        <button type="button" disabled={busy} onClick={() => change(initialImageEdit())} className="px-1 text-xs font-semibold text-theme-accent-base">Reset</button>
      </footer>
    </div>, document.body);
}
