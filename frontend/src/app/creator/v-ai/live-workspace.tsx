'use client';
import {useEffect,useRef,useState} from 'react';
import {Mic,MicOff,PhoneOff,Volume2} from 'lucide-react';
import {io,type Socket} from 'socket.io-client';
import {SOCKET_BASE_URL} from '@/lib/api';
import {mapMediaError} from '@/lib/mediaPermissions';
const button='vc-button vc-focus inline-flex min-h-11 max-w-full flex-wrap items-center gap-2 text-sm disabled:opacity-40';
type Session={socket:Socket;stream:MediaStream;context:AudioContext;node:AudioWorkletNode;timer?:ReturnType<typeof setTimeout>;ready:boolean};
type Playing={audio:HTMLAudioElement;url:string;item:string;ms:number;timer:ReturnType<typeof setInterval>};
export default function VAiLiveWorkspace({token}:{token:string}){
 const [open,setOpen]=useState(false),[confirmed,setConfirmed]=useState(false),[voice,setVoice]=useState('marin'),[state,setState]=useState('idle'),[notice,setNotice]=useState(''),[muted,setMuted]=useState(false),[turns,setTurns]=useState<{role:string;text:string}[]>([]);
 const alive=useRef(true),generation=useRef(0),session=useRef<Session|null>(null),playing=useRef<Playing|null>(null),starting=useRef(false);
 const stopPlayback=(report=true)=>{
  const p=playing.current;playing.current=null;if(!p)return;
  if(report&&session.current?.socket.connected)session.current.socket.emit('live:played',{item:p.item,ms:Math.min(p.ms,Math.floor(p.audio.currentTime*1000))});
  clearInterval(p.timer);p.audio.pause();p.audio.src='';URL.revokeObjectURL(p.url);
 };
 const stop=(message='')=>{
  generation.current++;starting.current=false;stopPlayback();const s=session.current;session.current=null;
  if(s){clearTimeout(s.timer);s.node.port.onmessage=null;s.node.disconnect();s.stream.getTracks().forEach(t=>t.stop());void s.context.close().catch(()=>{});if(s.socket.connected)s.socket.emit('live:end');s.socket.disconnect();}
  if(alive.current){setState('idle');setMuted(false);if(message)setNotice(message);}
 };
 useEffect(()=>{alive.current=true;const hidden=()=>{if(document.hidden)stop('Voice stopped when the app was hidden.');};document.addEventListener('visibilitychange',hidden);window.addEventListener('pagehide',hidden);return()=>{alive.current=false;stop();document.removeEventListener('visibilitychange',hidden);window.removeEventListener('pagehide',hidden);};},[]);
 const start=async()=>{
  if(!confirmed||starting.current||session.current)return;starting.current=true;const id=++generation.current;setNotice('');setTurns([]);setState('connecting');let stream:MediaStream|undefined,context:AudioContext|undefined;
  try{
   if(!window.isSecureContext||!navigator.mediaDevices?.getUserMedia||!window.AudioContext||!window.AudioWorkletNode)throw new DOMException('Audio unavailable','NotSupportedError');
   context=new AudioContext();await context.resume();stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true},video:false});
   if(id!==generation.current||!alive.current||document.hidden)throw new Error('Cancelled');
   if(context.sampleRate<24000||context.sampleRate>192000)throw new DOMException('Audio rate unsupported','NotSupportedError');
   await context.audioWorklet.addModule('/vai-live-recorder.js');if(id!==generation.current||!alive.current||document.hidden)throw new Error('Cancelled');
   const node=new AudioWorkletNode(context,'vai-live-recorder',{channelCount:1,channelCountMode:'explicit',numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1]});
   const socket=io(SOCKET_BASE_URL+'/v-ai-live',{auth:{token},transports:['websocket'],forceNew:true,reconnection:false,autoConnect:false,timeout:10000});
   const s:Session={socket,stream,context,node,ready:false};session.current=s;starting.current=false;
   const active=()=>alive.current&&session.current===s&&id===generation.current;
   socket.on('connect',()=>{if(active())socket.emit('live:start',{confirmed:true,voice});});
   socket.on('connect_error',()=>{if(active())stop('Live voice connection unavailable.');});
   socket.on('disconnect',()=>{if(active())stop('Live voice disconnected.');});
   socket.on('live:ended',(v:{reason?:string})=>{if(active())stop(typeof v?.reason==='string'?v.reason:'Voice ended');});
   socket.on('live:ready',()=>{if(!active())return;s.ready=true;setState('listening');clearTimeout(s.timer);s.timer=setTimeout(()=>{if(active())stop('Session time limit reached.');},120000);});
   socket.on('live:state',(v:string)=>{if(active()&&(v==='listening'||v==='thinking'))setState(v);});
   socket.on('live:interrupt',()=>{if(active()){stopPlayback();setState('listening');}});
   socket.on('live:transcript',(v:{role:string;text:string})=>{if(active()&&['user','assistant'].includes(v?.role)&&typeof v.text==='string'&&v.text.length<=2000)setTurns(old=>[...old.slice(-11),v]);});
   socket.on('live:reply',(v:{item:string;audio:ArrayBuffer;ms:number})=>{
    if(!active()||typeof v?.item!=='string'||!Number.isFinite(v.ms)||v.ms<=0||v.ms>15000||!(v.audio instanceof ArrayBuffer)||v.audio.byteLength>720044||v.audio.byteLength<44)return;
    stopPlayback();const url=URL.createObjectURL(new Blob([v.audio],{type:'audio/wav'}));const audio=new Audio(url);
    const p:Playing={audio,url,item:v.item,ms:v.ms,timer:setInterval(()=>{if(active()&&playing.current===p&&socket.connected)socket.emit('live:played',{item:p.item,ms:Math.min(p.ms,Math.floor(audio.currentTime*1000))});},100)};
    playing.current=p;audio.onended=()=>{if(playing.current===p){stopPlayback();if(active())setState('listening');}};
    audio.onerror=()=>{if(playing.current===p){stopPlayback();if(active())setNotice('Audio playback unavailable.');}};
    void audio.play().then(()=>{if(active()&&playing.current===p)setState('speaking');}).catch(()=>{if(active()&&playing.current===p){setNotice('Tap Play voice reply to hear audio.');setState('listening');}});
   });
   node.port.onmessage=e=>{if(!active()||!s.ready||!socket.connected||!(e.data instanceof Int16Array))return;const bytes=new Uint8Array(e.data.length*2),view=new DataView(bytes.buffer);for(let i=0;i<e.data.length;i++)view.setInt16(i*2,e.data[i],true);socket.volatile.emit('live:audio',btoa(String.fromCharCode(...bytes)));};
   node.onprocessorerror=()=>{if(active())stop('Microphone processing failed.');};
   stream.getAudioTracks().forEach(t=>{t.onended=()=>{if(active())stop('Microphone disconnected.');};});
   context.createMediaStreamSource(stream).connect(node);node.connect(context.destination);s.timer=setTimeout(()=>{if(active())stop('Voice connection timed out.');},20000);socket.connect();
  }catch(e){stream?.getTracks().forEach(t=>t.stop());void context?.close().catch(()=>{});if(id===generation.current&&alive.current){starting.current=false;setState('idle');setNotice(mapMediaError(e,'microphone').message);}}
 };
 const busy=state!=='idle';
 return <section className="vc-panel space-y-3 p-3">
  <button className={button} aria-expanded={open} onClick={()=>{if(open){stop();setTurns([]);setConfirmed(false);}setOpen(!open);}}><Mic size={18}/> Live voice</button>
  {open&&<div className="space-y-3">
   <p className="text-xs text-console-text-2">Continuous microphone audio is sent through VANTA to OpenAI during this session, including background sounds. V-Ai uses a synthetic voice. Replies are checked before playback, so there may be a delay. Up to 2 minutes and six replies. No automatic voice history; provider retention may apply. Do not record others without permission.</p>
   <label className="flex gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={e=>{setConfirmed(e.target.checked);if(!e.target.checked){stop();setTurns([]);}}}/>I consent to continuous microphone processing during this session.</label>
   <label className="flex gap-2 text-sm">Voice <select disabled={busy} value={voice} onChange={e=>setVoice(e.target.value)} className="rounded-lg border border-console-border bg-console-bg2 p-2">{['marin','cedar','alloy','coral'].map(v=><option key={v}>{v}</option>)}</select></label>
   <div className="flex h-16 justify-center items-center gap-1" aria-hidden="true">{[12,28,42,56,32,48,20,30,12].map((h,i)=><span key={i} style={{height:h,animationDelay:(i*70)+'ms'}} className={'w-1.5 rounded-full bg-console-gold '+(state==='listening'||state==='speaking'?'motion-safe:animate-pulse':'opacity-30')}/>)}</div>
   <p role="status" className="text-center text-sm">{state==='idle'?'Ready':muted?'Microphone muted':state==='connecting'?'Connecting…':state==='thinking'?'Checking and preparing reply…':state==='speaking'?'V-Ai speaking':'Listening — speak naturally'}</p>
   <div className="flex flex-wrap gap-2"><button className={button+' text-console-gold'} disabled={!confirmed||busy} onClick={()=>void start()}><Mic size={16}/> Start live voice</button><button className={button} disabled={!busy||state==='connecting'} onClick={()=>{const s=session.current;if(s){s.stream.getAudioTracks().forEach(t=>{t.enabled=muted;});setMuted(!muted);}}}><MicOff size={16}/>{muted?'Unmute':'Mute'}</button><button className={button} disabled={!busy} onClick={()=>stop('Voice ended.')}><PhoneOff size={16}/> End</button><button className={button} disabled={!playing.current} onClick={()=>{const p=playing.current;if(p)void p.audio.play().then(()=>setState('speaking')).catch(()=>setNotice('Playback unavailable.'));}}><Volume2 size={16}/> Play voice reply</button></div>
   <div className="max-h-48 space-y-2 overflow-auto overscroll-contain break-words text-sm">{turns.map((v,i)=><p key={i}><strong>{v.role==='user'?'You':'V-Ai'}:</strong> {v.text}</p>)}</div>{notice&&<p role="status" className="text-sm">{notice}</p>}
  </div>}
 </section>;
}
