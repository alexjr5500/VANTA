'use client';

import { useRef, useState, type TouchEvent } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, Minus, Plus, Play } from 'lucide-react';

export type ChannelAlbumItem = { url: string; fileType: string; fileName?: string };

export default function ChannelMediaGallery({items, initialIndex, caption, onClose}: {items:ChannelAlbumItem[]; initialIndex:number; caption:string; onClose:()=>void}) {
  const [index,setIndex]=useState(initialIndex);
  const [zoom,setZoom]=useState(1);
  const [offset,setOffset]=useState({x:0,y:0});
  const gesture=useRef<{x:number;y:number;distance:number;zoom:number;ox:number;oy:number;pinched:boolean}|null>(null);
  const stage=useRef<HTMLDivElement>(null);
  const current=items[index];
  const move=(next:number)=>{
    if(next<0||next>=items.length)return;
    gesture.current=null;setIndex(next);setZoom(1);setOffset({x:0,y:0});
  };
  const changeZoom=(value:number)=>{
    const next=Math.max(1,Math.min(4,value));setZoom(next);setOffset({x:0,y:0});
  };
  const distance=(touches:TouchEvent['touches'])=>Math.hypot(touches[0].clientX-touches[1].clientX,touches[0].clientY-touches[1].clientY);
  const onTouchStart=(event:TouchEvent<HTMLDivElement>)=>{
    if(current.fileType!=='IMAGE')return;
    const t=event.touches[0];
    gesture.current={x:t.clientX,y:t.clientY,distance:event.touches.length>=2?distance(event.touches):0,zoom,ox:offset.x,oy:offset.y,pinched:event.touches.length>=2};
  };
  const onTouchMove=(event:TouchEvent<HTMLDivElement>)=>{
    const g=gesture.current;if(!g)return;
    if(event.touches.length>=2){
      if(!g.distance){g.distance=distance(event.touches);g.zoom=zoom;}
      g.pinched=true;changeZoom(g.zoom*distance(event.touches)/Math.max(1,g.distance));return;
    }
    if(g.pinched||g.zoom<=1)return;
    const t=event.touches[0],rect=stage.current?.getBoundingClientRect();
    const maxX=(rect?.width??0)*(g.zoom-1)/2,maxY=(rect?.height??0)*(g.zoom-1)/2;
    setOffset({x:Math.max(-maxX,Math.min(maxX,g.ox+t.clientX-g.x)),y:Math.max(-maxY,Math.min(maxY,g.oy+t.clientY-g.y))});
  };
  const onTouchEnd=(event:TouchEvent<HTMLDivElement>)=>{
    if(event.touches.length)return;
    const g=gesture.current;gesture.current=null;
    const t=event.changedTouches[0];if(!g||!t||g.pinched||g.zoom>1)return;
    const dx=t.clientX-g.x,dy=t.clientY-g.y;
    if(Math.abs(dx)>55&&Math.abs(dx)>Math.abs(dy)*1.3)move(index+(dx<0?1:-1));
  };
  if(!current)return null;
  return <div role="dialog" aria-modal="true" aria-label="Channel media gallery" onKeyDown={event=>{if(!(event.target instanceof HTMLVideoElement)&&(event.key==='ArrowLeft'||event.key==='ArrowRight')){event.preventDefault();move(index+(event.key==='ArrowRight'?1:-1));}if(event.key==='Escape')onClose();}} className="fixed inset-0 z-[100] flex h-[var(--chat-viewport-height,100dvh)] w-screen flex-col overflow-hidden bg-black text-white">
    <header className="flex shrink-0 items-center gap-2 px-3 pb-2 pt-[max(12px,var(--vanta-edge-safe-top,env(safe-area-inset-top,0px)))]">
      <button type="button" autoFocus onClick={onClose} aria-label="Close media gallery" className="grid h-11 w-11 place-items-center"><ArrowLeft size={22}/></button>
      <div className="min-w-0 flex-1 text-center"><p className="truncate text-xs text-white/65">{current.fileName||'Channel media'}</p><p className="text-sm font-semibold" aria-live="polite">{index+1} / {items.length}</p></div>
      <a href={current.url} download={current.fileName} target="_blank" rel="noreferrer" className="rounded-lg border border-white/20 px-3 py-2 text-xs">Download</a>
    </header>
    <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden">
      {current.fileType==='VIDEO'?<video key={current.url} src={current.url} controls playsInline className="max-h-full max-w-full object-contain"/>:
      <div ref={stage} className="flex h-full w-full touch-none items-center justify-center overflow-hidden" onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd} onTouchCancel={()=>{gesture.current=null;}} onDoubleClick={()=>changeZoom(zoom>1?1:2)}>
        <img key={current.url} src={current.url} alt={current.fileName||'Channel image'} draggable={false} className="max-h-full max-w-full select-none object-contain" style={{transform:`translate(${offset.x}px,${offset.y}px) scale(${zoom})`}}/>
      </div>}
      {index>0&&<button type="button" onClick={()=>move(index-1)} aria-label="Previous attachment" className="absolute left-2 top-1/2 grid h-10 w-10 -translate-y-1/2 place-items-center rounded-full bg-black/70"><ChevronLeft size={23}/></button>}
      {index<items.length-1&&<button type="button" onClick={()=>move(index+1)} aria-label="Next attachment" className="absolute right-2 top-1/2 grid h-10 w-10 -translate-y-1/2 place-items-center rounded-full bg-black/70"><ChevronRight size={23}/></button>}
      {current.fileType==='IMAGE'&&<div className="absolute bottom-2 right-2 flex rounded-full bg-black/70"><button type="button" aria-label="Zoom out" disabled={zoom<=1} onClick={()=>changeZoom(zoom-0.5)} className="grid h-10 w-10 place-items-center disabled:opacity-40"><Minus size={18}/></button><button type="button" aria-label="Zoom in" disabled={zoom>=4} onClick={()=>changeZoom(zoom+0.5)} className="grid h-10 w-10 place-items-center disabled:opacity-40"><Plus size={18}/></button></div>}
    </div>
    <footer className="shrink-0 space-y-2 bg-black px-3 pt-2 pb-[max(12px,var(--vanta-edge-safe-bottom,env(safe-area-inset-bottom,0px)))]">
      {caption&&<p className="max-h-[20vh] overflow-y-auto whitespace-pre-wrap break-words text-sm text-white/90">{caption}</p>}
      {items.length>1&&<div className="flex gap-1.5 overflow-x-auto" aria-label="Media thumbnails">{items.map((item,i)=><button key={i} type="button" aria-label={`Open attachment ${i+1}`} aria-current={index===i} onClick={()=>move(i)} className={`relative h-12 w-12 shrink-0 overflow-hidden rounded-md border-2 ${i===index?'border-[#f2c75c]':'border-transparent opacity-70'}`}>{item.fileType==='VIDEO'?<span className="grid h-full w-full place-items-center bg-white/10"><Play size={18}/></span>:<img src={item.url} alt="" loading="lazy" className="h-full w-full object-cover"/>}</button>)}</div>}
    </footer>
  </div>;
}
