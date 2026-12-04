import type {Server,Socket} from 'socket.io';
import type {EventEmitter} from 'node:events';
import {createHmac} from 'node:crypto';
import {authenticateSocket} from '../security/webSocketSecurity';
import {registerSessionNamespace} from '../security/socketSessionLifecycle';
import {verificationService} from '../services/verification.service';
import {prisma} from '../prisma';
import {moderateVAi,permittedChat,reserveChat} from './v-ai-provider';
import {liveConfig,validStart,decodeLivePCM,liveWav,LiveInputBudget,liveSession,LIVE_SECONDS,LIVE_MAX_TURNS,LIVE_RATE} from './v-ai-live';
type Provider=EventEmitter&{send(s:string):void;terminate():void;readyState:number;bufferedAmount:number};
const WS=require('ws') as new(url:string,opts:object)=>Provider;
const owners=new Set<string>();
export function registerVAiLive(io:Server){
 const ns=io.of('/v-ai-live');registerSessionNamespace(ns);
 ns.use((socket,next)=>{if(typeof socket.handshake.auth?.token!=='string'||socket.handshake.query?.token)return next(new Error('Authentication required'));return authenticateSocket(socket,next);});
 ns.on('connection',(socket:Socket)=>{
  const userId=(socket as Socket&{userId?:string}).userId;
  let started=false,closed=false,owns=false,ready=false,provider:Provider|undefined,reservationId:string|undefined;
  let deadline:ReturnType<typeof setTimeout>|undefined,checkTimer:ReturnType<typeof setInterval>|undefined,setupTimer:ReturnType<typeof setTimeout>|undefined;
  const abort=new AbortController(),budget=new LiveInputBudget();
  let epoch=0,turns=0,outputBytes=0,queued=0,checking=false,chain=Promise.resolve();
  let current:{epoch:number;item:string;answer:string;audio:Buffer[];bytes:number}|null=null;
  let last:{item:string;ms:number;played:number}|null=null;
  const pending=new Map<string,number>();
  const send=(event:object)=>{if(closed||!provider||provider.readyState!==1||provider.bufferedAmount>256*1024)throw new Error('Voice transport unavailable');provider.send(JSON.stringify(event));};
  const end=(reason:string)=>{
   if(closed)return;closed=true;ready=false;abort.abort();clearTimeout(deadline);clearTimeout(setupTimer);clearInterval(checkTimer);provider?.terminate();
   if(owns&&userId)owners.delete(userId);current=null;last=null;pending.clear();
   if(socket.connected){socket.emit('live:ended',{reason});socket.disconnect(false);}
   if(reservationId)void prisma.featureUsage.update({where:{id:reservationId},data:{metadata:JSON.stringify({reservedMicros:reserved,mode:'live_voice',turns,outputAudioSeconds:outputBytes/(LIVE_RATE*2)})}}).catch(()=>{});
  };
  let reserved=0;
  const allowed=async()=>{
   if(closed||!userId||process.env.VAI_ENABLED!=='true'||!liveConfig())return false;
   const [access,global,flag,consent]=await Promise.all([verificationService.checkCreatorStudioAccess(userId),prisma.aIFeatureFlag.findUnique({where:{featureKey:'global_ai_disabled'}}),prisma.aIFeatureFlag.findUnique({where:{featureKey:'v_ai'}}),permittedChat(userId)]);
   return !closed&&access.allowed&&global?.enabled!==true&&flag?.enabled!==false&&consent;
  };
  const interrupt=()=>{
   epoch++;socket.emit('live:interrupt');
   // Provider VAD automatically cancels generation. Drop unheard audio and
   // truncate prior playback to the bounded client-reported played duration.
   if(last){const l=last;last=null;send({type:'conversation.item.truncate',item_id:l.item,content_index:0,audio_end_ms:Math.min(l.ms,l.played)});}
  };
  socket.once('disconnect',()=>end('Disconnected'));
  setupTimer=setTimeout(()=>end('Start timed out'),10000);
  socket.on('live:end',()=>end('Ended'));
  socket.on('live:played',(value:unknown)=>{
   if(!last||!value||typeof value!=='object')return;
   const v=value as {item?:unknown;ms?:unknown};
   if(v.item===last.item&&typeof v.ms==='number'&&Number.isFinite(v.ms))last.played=Math.max(last.played,Math.min(last.ms,Math.max(0,Math.floor(v.ms))));
  });
  socket.on('live:audio',(value:unknown)=>{
   if(!ready||closed)return;
   const pcm=decodeLivePCM(value);if(!pcm||!budget.take(pcm.length)){end('Audio limit reached');return;}
   try{send({type:'input_audio_buffer.append',audio:value});}catch{end('Voice transport unavailable');}
  });
  socket.on('live:start',async(value:unknown)=>{
   if(started||closed){end('Invalid session start');return;}started=true;
   const config=liveConfig();
   if(!config||!userId||!validStart(value)||owners.has(userId)||owners.size>=2){end('Live voice unavailable');return;}
   owns=true;owners.add(userId);reserved=config.reserve;
   try{
    if(!await allowed()){end('AI consent or creator access required');return;}
    const reservation=await reserveChat(userId,config.cap,config.budgetMicros,config.reserve);
    if(!reservation){end('Daily request or estimated budget limit reached');return;}
    reservationId=reservation.id;if(closed)return;
    if(!await allowed()){end('AI consent withdrawn');return;}
    clearTimeout(setupTimer);deadline=setTimeout(()=>end('Session time limit reached'),LIVE_SECONDS*1000);
    checkTimer=setInterval(async()=>{if(checking)return;checking=true;try{if(!await allowed())end('AI consent or access withdrawn');}catch{end('Access verification unavailable');}finally{checking=false;}},2000);
    const safety=createHmac('sha256',config.key).update('vanta-live:'+userId).digest('hex');
    provider=new WS('wss://api.openai.com/v1/realtime?model='+encodeURIComponent(config.liveModel),{headers:{Authorization:'Bearer '+config.key,'OpenAI-Safety-Identifier':safety},maxPayload:512*1024,handshakeTimeout:10000,followRedirects:false,perMessageDeflate:false});
    provider.on('error',()=>end('Voice provider unavailable'));provider.on('close',()=>end('Voice provider disconnected'));
    provider.on('message',(raw:Buffer)=>{
     if(closed)return;let e:any;
     try{e=JSON.parse(raw.toString());if(e.type==='input_audio_buffer.speech_started'){interrupt();socket.emit('live:state','listening');}}catch{end('Invalid provider event');return;}
     if(++queued>256){end('Voice event limit reached');return;}
     const eventEpoch=epoch;
     chain=chain.then(async()=>{
      queued--;if(closed)return;
      switch(e.type){
       case 'error':throw new Error('Provider error');
       case 'session.created':send({type:'session.update',session:liveSession(value.voice,config.transcription)});break;
       case 'session.updated':{
        const vad=e.session?.audio?.input?.turn_detection;
        if(ready||vad?.type!=='server_vad'||vad.create_response!==false||vad.interrupt_response!==true||e.session?.audio?.output?.voice!==value.voice||e.session?.audio?.input?.transcription?.model!==config.transcription)throw new Error('Provider configuration mismatch');
        if(!await allowed())throw new Error('Consent withdrawn');ready=true;socket.emit('live:ready',{seconds:LIVE_SECONDS});break;
       }
       case 'input_audio_buffer.speech_started':if(current&&current.epoch!==epoch){current.audio=[];current.answer='';current.bytes=0;}break;
       case 'input_audio_buffer.speech_stopped':
        if(typeof e.item_id!=='string'||pending.size>=3)throw new Error('Invalid speech item');
        pending.set(e.item_id,eventEpoch);socket.emit('live:state','thinking');break;
       case 'conversation.item.input_audio_transcription.failed':throw new Error('Speech recognition failed');
       case 'conversation.item.input_audio_transcription.completed':{
        const turnEpoch=pending.get(e.item_id);pending.delete(e.item_id);
        if(turnEpoch===undefined)throw new Error('Unexpected transcript');
        const text=typeof e.transcript==='string'?e.transcript.trim():'';
        if(!text||text.length>2000)throw new Error('Invalid transcript');
        if(!await moderateVAi(config.key,text,abort.signal)||!await allowed())throw new Error('Input blocked');
        if(turnEpoch!==epoch){send({type:'conversation.item.delete',item_id:e.item_id});break;}
        if(current){throw new Error('Overlapping generation');}
        if(++turns>LIVE_MAX_TURNS){end('Session turn limit reached');return;}
        current={epoch:turnEpoch,item:'',answer:'',audio:[],bytes:0};
        socket.emit('live:transcript',{role:'user',text});send({type:'response.create',response:{output_modalities:['audio'],max_output_tokens:384}});break;
       }
       case 'response.output_audio.delta':{
        if(!current)throw new Error('Unexpected audio');if(current.epoch!==epoch)break;
        const b=decodeLivePCM(e.delta,384000);if(!b||typeof e.item_id!=='string'||(current.item&&current.item!==e.item_id))throw new Error('Invalid audio');
        current.item=e.item_id;current.bytes+=b.length;outputBytes+=b.length;
        if(current.bytes>LIVE_RATE*2*15||outputBytes>LIVE_RATE*2*60)throw new Error('Output audio limit');
        current.audio.push(b);break;
       }
       case 'response.output_audio_transcript.delta':
        if(!current)throw new Error('Unexpected transcript');if(current.epoch===epoch){if(typeof e.delta!=='string'||(current.answer+=e.delta).length>2000)throw new Error('Output transcript limit');}break;
       case 'response.done':{
        const r=current;current=null;if(!r)throw new Error('Unexpected response');
        if(r.epoch!==epoch||e.response?.status==='cancelled'){
         // A cancelled response must never leave unheard assistant content in context.
         const item=r.item||e.response?.output?.find((o:any)=>o.type==='message'&&o.role==='assistant')?.id;
         if(typeof item==='string')send({type:'conversation.item.delete',item_id:item});
         break;
        }
        if(e.response?.status!=='completed'||!r.answer.trim()||!r.bytes||!r.item)throw new Error('Incomplete response');
        if(!await moderateVAi(config.key,r.answer,abort.signal)||!await allowed())throw new Error('Output blocked');
        if(r.epoch!==epoch){send({type:'conversation.item.delete',item_id:r.item});break;}
        last={item:r.item,ms:Math.floor(r.bytes/(LIVE_RATE*2)*1000),played:0};
        socket.emit('live:transcript',{role:'assistant',text:r.answer});
        // Binary Socket.IO attachment avoids base64 expansion beyond message limit.
        socket.emit('live:reply',{item:r.item,audio:liveWav(Buffer.concat(r.audio)),ms:last.ms});break;
       }
      }
     }).catch(()=>end('Voice safety or provider verification failed'));
    });
   }catch{end('Voice session unavailable');}
  });
 });
}
