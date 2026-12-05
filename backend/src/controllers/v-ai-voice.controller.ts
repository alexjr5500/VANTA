import type {Response} from 'express';
import type {AuthRequest} from '../middleware/auth.middleware';
import {authorizeVAi} from './v-ai.controller';
import {moderateVAi,moderateGroq,generateGroq,VAiInstructions,VAiCooldownError,VAiProviderRateLimitError,permittedChat,reserveChat} from '../ai/v-ai-provider';
import {validateVoice,voiceConfig,voiceReservation,VOICE_INSTRUCTIONS,VOICE_OUTPUT} from '../ai/v-ai-voice';
import {readResearchJson} from '../ai/v-ai-research';
import {prisma} from '../prisma';
let active=0;
export async function voiceTurn(req:AuthRequest,res:Response):Promise<void>{
 if(!await authorizeVAi(req,res))return;
 const config=voiceConfig();if(!config){res.status(404).json({error:'Voice mode is not enabled'});return;}
 const input=validateVoice(req.body);if(!input){res.status(400).json({error:'Confirm voice processing and record up to 20 seconds of mono PCM audio'});return;}
 if(active>=2){res.status(429).json({error:'Voice workspace busy'});return;}
 if(res.destroyed||res.writableEnded)return;
 active++;const userId=req.user!.userId,c=new AbortController(),stop=()=>c.abort(),timeout=setTimeout(stop,75000);res.on('close',stop);
 const allowed=async()=>!c.signal.aborted&&await permittedChat(userId)&&!c.signal.aborted;
 try{
  if(!await allowed()){res.status(403).json({error:'AI consent required'});return;}
  const reservedMicros=voiceReservation(config,input.messages),reservation=await reserveChat(userId,config.cap,config.budgetMicros,reservedMicros,config.provider==='groq');
  if(!reservation){res.status(429).json({error:'Daily V-Ai request or estimated spending limit reached'});return;}
  if(!await allowed())throw new Error('Consent withdrawn or cancelled');
  const form=new FormData();form.append('model',config.transcribe);form.append('file',new Blob([new Uint8Array(input.wav)],{type:'audio/wav'}),'recording.wav');
  const groq=config.provider==='groq';
  const transcribed=await readResearchJson(await fetch(groq?'https://api.groq.com/openai/v1/audio/transcriptions':'https://api.openai.com/v1/audio/transcriptions',{method:'POST',redirect:'error',signal:c.signal,headers:{Authorization:'Bearer '+config.key},body:form}));
  const transcript=typeof transcribed?.text==='string'?transcribed.text.trim():'';
  if(!transcript||transcript.length>2000){res.status(422).json({error:'No usable bounded speech was recognized'});return;}
  if(!await allowed())throw new Error('Consent withdrawn or cancelled');
  const messages=[...input.messages,{role:'user' as const,content:transcript}];
  if(groq){
   if(Buffer.byteLength(JSON.stringify(messages),'utf8')>3000){res.status(400).json({error:'Voice conversation context is too long. Start a new conversation.'});return;}
   if(!await moderateGroq(config.key,JSON.stringify(messages),c.signal)){res.status(422).json({error:'Voice input did not pass safety checks'});return;}
   if(!await allowed())throw new Error('Consent withdrawn or cancelled');
   if(input.dictation){res.json({transcript});return;}
   const result=await generateGroq(config.key,messages,VAiInstructions+' Give concise natural spoken answers.',c.signal);
   if(!await allowed())throw new Error('Consent withdrawn or cancelled');
   if(!await moderateGroq(config.key,result.text,c.signal)){res.status(422).json({error:'Voice response did not pass safety checks'});return;}
   if(!await allowed())throw new Error('Consent withdrawn or cancelled');
   await prisma.featureUsage.update({where:{id:reservation.id},data:{metadata:JSON.stringify({reservedMicros,provider:'groq',model:config.model,mode:'voice',audioSeconds:input.seconds})}});
   if(await allowed()&&!res.destroyed)res.json({transcript,answer:result.text});else if(!res.destroyed)res.status(403).json({error:'AI consent required'});
   return;
  }
  if(input.dictation){res.status(400).json({error:'Dictation is not supported by this provider'});return;}
  if(!await moderateVAi(config.key,JSON.stringify(messages),c.signal)){res.status(422).json({error:'Voice conversation did not pass safety checks'});return;}
  if(!await allowed())throw new Error('Consent withdrawn or cancelled');
  const data=await readResearchJson(await fetch('https://api.openai.com/v1/responses',{method:'POST',redirect:'error',signal:c.signal,headers:{Authorization:'Bearer '+config.key,'Content-Type':'application/json'},body:JSON.stringify({model:config.model,instructions:VOICE_INSTRUCTIONS,input:messages,store:false,stream:false,max_output_tokens:VOICE_OUTPUT})}));
  if(data?.status!=='completed'||!Array.isArray(data.output))throw new Error('Incomplete voice response');
  const answer=data.output.filter((o:any)=>o.type==='message'&&o.role==='assistant'&&o.status==='completed'&&Array.isArray(o.content)).flatMap((o:any)=>o.content).filter((p:any)=>p.type==='output_text'&&typeof p.text==='string').map((p:any)=>p.text).join('\n').trim();
  if(!answer||answer.length>2000)throw new Error('Invalid voice response');
  if(!await allowed())throw new Error('Consent withdrawn or cancelled');
  if(!await moderateVAi(config.key,answer,c.signal)){res.status(422).json({error:'Voice response did not pass safety checks'});return;}
  const usage=data.usage,valid=Number.isSafeInteger(usage?.input_tokens)&&usage.input_tokens>=0&&Number.isSafeInteger(usage?.output_tokens)&&usage.output_tokens>=0;
  await prisma.featureUsage.update({where:{id:reservation.id},data:{metadata:JSON.stringify({reservedMicros,model:config.model,mode:'voice',audioSeconds:input.seconds,...(valid?{inputTokens:usage.input_tokens,outputTokens:usage.output_tokens}:{})})}});
  if(!await allowed()){if(!res.destroyed)res.status(403).json({error:'AI consent required'});return;}
  if(!res.destroyed)res.json({transcript,answer});
 }catch(error){if(!res.destroyed&&!res.headersSent&&(error instanceof VAiCooldownError||error instanceof VAiProviderRateLimitError)){res.status(429).json({error:'V-Ai voice capacity is temporarily limited. Try again later.'});return;}if(!res.destroyed&&!res.headersSent)res.status(c.signal.aborted?504:503).json({error:'V-Ai could not complete the voice turn'});}
 finally{active--;clearTimeout(timeout);res.off('close',stop);c.abort();}
}
