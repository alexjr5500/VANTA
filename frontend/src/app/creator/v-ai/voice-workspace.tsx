'use client';
import {useEffect,useRef,useState} from 'react';
import {Mic,Square,Volume2,VolumeX,Trash2} from 'lucide-react';
import {API_BASE_URL,authHeaders} from '@/lib/api';
import {mapMediaError} from '@/lib/mediaPermissions';
type Turn={role:'user'|'assistant';content:string};
type Capture={stream:MediaStream;context:AudioContext;node:AudioWorkletNode;chunks:Int16Array[];samples:number;timer:ReturnType<typeof setTimeout>;finishTimer?:ReturnType<typeof setTimeout>;finish:()=>void};
const button='vc-focus inline-flex min-h-11 items-center gap-2 rounded-lg border border-console-border px-3 text-sm disabled:opacity-40';
function wavBase64(chunks:Int16Array[],count:number,rate:number){
 const buffer=new ArrayBuffer(44+count*2),v=new DataView(buffer);
 const tag=(at:number,s:string)=>{for(let i=0;i<s.length;i++)v.setUint8(at+i,s.charCodeAt(i));};
 tag(0,'RIFF');v.setUint32(4,36+count*2,true);tag(8,'WAVE');tag(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,'data');v.setUint32(40,count*2,true);
 let offset=44;for(const block of chunks)for(const sample of block){v.setInt16(offset,sample,true);offset+=2;}
 const bytes=new Uint8Array(buffer);let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(binary);
}
function release(cap:Capture){clearTimeout(cap.timer);clearTimeout(cap.finishTimer);cap.node.port.onmessage=null;cap.node.disconnect();cap.stream.getTracks().forEach(t=>t.stop());void cap.context.close().catch(()=>{});}
export default function VAiVoiceWorkspace({token,provider='openai',dictation=false,initialOpen=false,onTranscript}:{token:string;provider?:'groq'|'openai';dictation?:boolean;initialOpen?:boolean;onTranscript?:(text:string)=>void}){
 const [open,setOpen]=useState(initialOpen),[consent,setConsent]=useState(false),[state,setState]=useState<'idle'|'starting'|'recording'|'thinking'>('idle'),[notice,setNotice]=useState(''),[turns,setTurns]=useState<Turn[]>([]),[level,setLevel]=useState(0),[seconds,setSeconds]=useState(0),[voices,setVoices]=useState<SpeechSynthesisVoice[]>([]),[voice,setVoice]=useState(''),[mute,setMute]=useState(false);
 const capture=useRef<Capture|null>(null),pending=useRef<AbortController|null>(null),generation=useRef(0),alive=useRef(true),history=useRef<Turn[]>([]),spoken=useRef<SpeechSynthesisUtterance|null>(null);
 const stopSpeech=()=>{if(spoken.current&&typeof window!=='undefined'&&'speechSynthesis' in window)window.speechSynthesis.cancel();spoken.current=null;};
 const cancel=()=>{generation.current++;pending.current?.abort();pending.current=null;if(capture.current){release(capture.current);capture.current=null;}stopSpeech();if(alive.current){setState('idle');setLevel(0);setSeconds(0);}};
 useEffect(()=>{alive.current=true;const refresh=()=>{if('speechSynthesis' in window)setVoices(window.speechSynthesis.getVoices().filter(v=>v.localService));};refresh();window.speechSynthesis?.addEventListener('voiceschanged',refresh);const hidden=()=>{if(document.hidden)cancel();};document.addEventListener('visibilitychange',hidden);window.addEventListener('pagehide',cancel);return()=>{alive.current=false;cancel();window.speechSynthesis?.removeEventListener('voiceschanged',refresh);document.removeEventListener('visibilitychange',hidden);window.removeEventListener('pagehide',cancel);};},[]);
 const speak=(text:string)=>{stopSpeech();if(mute||!('speechSynthesis' in window))return;const selected=window.speechSynthesis.getVoices().find(v=>v.localService&&v.voiceURI===voice);if(!selected){setNotice('Choose an installed device-local voice to hear responses.');return;}const u=new SpeechSynthesisUtterance(text);u.voice=selected;u.lang=selected.lang;spoken.current=u;u.onend=u.onerror=()=>{if(spoken.current===u)spoken.current=null;};window.speechSynthesis.speak(u);};
 const send=async(cap:Capture,id:number)=>{if(capture.current!==cap||generation.current!==id)return;capture.current=null;release(cap);setLevel(0);if(cap.samples<cap.context.sampleRate/10){setState('idle');setNotice('Recording was too short.');return;}setState('thinking');const c=new AbortController();pending.current=c;
  try{const previous=dictation?[]:history.current.slice(-2);const audio=wavBase64(cap.chunks,cap.samples,cap.context.sampleRate);const r=await fetch(API_BASE_URL+'/api/creator/v-ai/voice/turn',{method:'POST',signal:c.signal,cache:'no-store',headers:{...authHeaders(token),'Content-Type':'application/json'},body:JSON.stringify({audio,confirmed:true,history:previous,...(dictation?{mode:'dictation'}:{})})});const d=await r.json().catch(()=>({}));if(!r.ok||typeof d.transcript!=='string'||(!dictation&&typeof d.answer!=='string'))throw new Error(typeof d.error==='string'?d.error:'Voice turn failed');if(generation.current!==id||!alive.current)return;if(dictation){onTranscript?.(d.transcript);return;}const next:Turn[]=[...previous,{role:'user',content:d.transcript},{role:'assistant',content:d.answer}];history.current=next;setTurns(next);speak(d.answer);}
  catch(e){if(generation.current===id&&alive.current)setNotice(e instanceof Error?e.message:'Voice turn failed');}
  finally{if(pending.current===c)pending.current=null;if(generation.current===id&&alive.current)setState('idle');}
 };
 const start=async()=>{if(!consent||state!=='idle'||capture.current||pending.current)return;const id=++generation.current;stopSpeech();setNotice('');setState('starting');let stream:MediaStream|undefined,ctx:AudioContext|undefined;
  try{
   if(!navigator.mediaDevices?.getUserMedia||!window.AudioContext||!window.AudioWorkletNode)throw new DOMException('Audio capture unavailable','NotSupportedError');
   stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true},video:false});if(generation.current!==id||!alive.current||document.hidden)throw new Error('Cancelled');
   ctx=new AudioContext();if(ctx.sampleRate<8000||ctx.sampleRate>48000||!ctx.audioWorklet)throw new DOMException('Audio capture unavailable','NotSupportedError');
   await ctx.audioWorklet.addModule('/vai-voice-recorder.js');await ctx.resume();if(generation.current!==id||!alive.current||document.hidden)throw new Error('Cancelled');
   const source=ctx.createMediaStreamSource(stream),node=new AudioWorkletNode(ctx,'vai-voice-recorder',{channelCount:1,channelCountMode:'explicit',numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1]});
   const cap:Capture={stream,context:ctx,node,chunks:[],samples:0,timer:setTimeout(()=>{},0),finish:()=>{}};clearTimeout(cap.timer);capture.current=cap;
   cap.finish=()=>{if(cap.finishTimer)return;node.port.postMessage('finish');cap.finishTimer=setTimeout(()=>{if(capture.current===cap){cancel();setNotice('Recording could not finish safely.');}},2000);};
   node.port.onmessage=e=>{if(capture.current!==cap||generation.current!==id)return;if(e.data.samples instanceof Int16Array){const block=e.data.samples as Int16Array;if(cap.samples+block.length>ctx!.sampleRate*20){cancel();return;}cap.chunks.push(block);cap.samples+=block.length;let sum=0;for(const v of block)sum+=Math.abs(v);setLevel(Math.min(1,sum/(block.length*6000)));setSeconds(Math.floor(cap.samples/ctx!.sampleRate));}if(e.data.done)void send(cap,id);};
   stream.getAudioTracks().forEach(t=>{t.onended=()=>{if(capture.current===cap){cancel();setNotice('Microphone disconnected.');}};});
   node.onprocessorerror=()=>{if(capture.current===cap){cancel();setNotice('Microphone processing failed.');}};
   source.connect(node);node.connect(ctx.destination);cap.timer=setTimeout(cap.finish,20000);setSeconds(0);setState('recording');
  }catch(e){if(capture.current&&generation.current===id){release(capture.current);capture.current=null;}stream?.getTracks().forEach(t=>t.stop());if(ctx&&ctx.state!=='closed')void ctx.close().catch(()=>{});if(generation.current===id&&alive.current){setState('idle');setNotice(mapMediaError(e,'microphone').message);}}
 };
 const clear=()=>{cancel();history.current=[];setTurns([]);setConsent(false);setNotice('');};
 return <section className="vc-panel space-y-3 p-3"><button className={button} aria-expanded={open} onClick={()=>{if(open)clear();setOpen(!open);}}><Mic size={18}/> {dictation?'Voice input':'Voice conversation'}</button>{open&&<div className="space-y-3">
 <p className="text-xs text-console-text-2">Record up to 20 seconds per turn. VANTA sends the recording to {provider==='groq'?'Groq':'OpenAI'} for transcription{dictation?'': ' and recent voice turns for a moderated answer'}. Voice turns stay in this workspace and are not saved to history. Audio may be retained by the provider under its policies. Spoken playback is synthetic and uses an installed device-local voice. This is turn-based, not continuous live calling.</p>
 <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={consent} onChange={e=>{setConsent(e.target.checked);if(!e.target.checked)clear();}}/>I consent to processing my microphone recording for V-Ai.</label>
 {!dictation&&<label className="block text-sm">Device-local voice<select className="mt-1 block w-full rounded-lg border border-console-border bg-console-bg2 p-2" value={voice} onChange={e=>{stopSpeech();setVoice(e.target.value);}}><option value="">Select a voice</option>{voices.map(v=><option key={v.voiceURI} value={v.voiceURI}>{v.name} ({v.lang})</option>)}</select></label>}
 <div className="flex items-center justify-center gap-1 py-3" aria-hidden="true">{[.4,.8,.6,1,.7,.9,.4].map((n,i)=><span key={i} className="w-2 rounded-full bg-console-gold" style={{height:8+(state==='recording'?level:0)*36*n}}/>)}</div>
 <p className="text-center text-sm" role="status">{state==='recording'?'Recording · '+seconds+'/20 seconds':state==='starting'?'Requesting microphone…':state==='thinking'?'Processing recording…':'Ready to record'}</p>
 <div className="flex flex-wrap gap-2"><button className={button+' text-console-gold'} disabled={!consent||state!=='idle'} onClick={()=>void start()}><Mic size={16}/> Record</button><button className={button} disabled={state!=='recording'} onClick={()=>capture.current?.finish()}><Square size={16}/> Send recording</button><button className={button} onClick={()=>{cancel();setNotice('Stopped. A submitted request may still be billed.');}}>Stop</button><button className={button} aria-pressed={mute} onClick={()=>{stopSpeech();setMute(!mute);}}>{mute?<VolumeX size={16}/>:<Volume2 size={16}/>} {mute?'Unmute playback':'Mute playback'}</button><button className={button} onClick={clear}><Trash2 size={16}/> End conversation</button></div>
 {!dictation&&!voices.length&&<p className="text-xs text-console-text-2">No device-local voice available. Text answers still work.</p>}
 {turns.map((t,i)=><div key={i} className="rounded-lg border border-console-border p-2 text-sm whitespace-pre-wrap break-words"><strong>{t.role==='user'?'You':'V-Ai'}</strong><p>{t.content}</p>{t.role==='assistant'&&<button className={button} onClick={()=>speak(t.content)}>Read aloud</button>}</div>)}
 {notice&&<p role="status" className="text-sm">{notice}</p>}
 </div>}</section>;
}
