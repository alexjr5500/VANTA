import type {Response} from 'express';
import type {AuthRequest} from '../middleware/auth.middleware';
import {authorizeVAi} from './v-ai.controller';
import {moderateVAi,permittedChat,reserveChat} from '../ai/v-ai-provider';
import {researchConfig,validateResearch,limits,researchReservation,parseResearch,readResearchJson,RESEARCH_INSTRUCTIONS} from '../ai/v-ai-research';
import {prisma} from '../prisma';

let active=0;
export async function runVAiResearch(req:AuthRequest,res:Response):Promise<void>{
 if(!await authorizeVAi(req,res))return;
 const config=researchConfig();
 if(!config){res.status(404).json({error:'Web research is not enabled'});return;}
 const input=validateResearch(req.body);
 if(!input){res.status(400).json({error:'Enter a public research question and confirm public web processing'});return;}
 if(input.mode==='deep'&&!config.deepModel){res.status(403).json({error:'Deep research is not enabled'});return;}
 if(active>=2){res.status(429).json({error:'Research workspace busy'});return;}
 if(res.destroyed||res.writableEnded)return;
 active++;const userId=req.user!.userId,limit=limits(input.mode),controller=new AbortController(),stop=()=>controller.abort();
 res.on('close',stop);const timeout=setTimeout(stop,limit.timeout);
 try{
  if(!await permittedChat(userId)){res.status(403).json({error:'Enable AI features in Privacy Center first'});return;}
  const reservedMicros=researchReservation(config,input.mode,input.query);
  const reservation=await reserveChat(userId,config.cap,config.budgetMicros,reservedMicros);
  if(!reservation){res.status(429).json({error:'Daily V-Ai request or estimated spending limit reached'});return;}
  if(!await moderateVAi(config.key,input.query,controller.signal)){res.status(422).json({error:'Research request did not pass safety checks'});return;}
  if(!await permittedChat(userId)){res.status(403).json({error:'AI consent required'});return;}
  if(controller.signal.aborted)throw new Error('Cancelled');
  const model=input.mode==='deep'?config.deepModel!:config.webModel;
  const provider=await fetch('https://api.openai.com/v1/responses',{method:'POST',redirect:'error',signal:controller.signal,headers:{Authorization:'Bearer '+config.key,'Content-Type':'application/json'},body:JSON.stringify({
   model,instructions:RESEARCH_INSTRUCTIONS+(input.mode==='deep'?' Compare multiple reliable sources where useful, and give a structured synthesis.':' Answer concisely.'),
   input:[{role:'user',content:input.query}],store:false,stream:false,background:false,max_output_tokens:limit.output,
   tools:[{type:'web_search',external_web_access:true,search_context_size:limit.context}],tool_choice:'required',max_tool_calls:limit.calls
  })});
  const data=await readResearchJson(provider);
  const result=parseResearch(data,limit.calls);
  const text=result.parts.map(p=>p.text).join('')+'\n'+result.sources.map(s=>s.title+' '+s.url).join('\n');
  if(!await moderateVAi(config.key,text,controller.signal)){res.status(422).json({error:'Research response did not pass safety checks'});return;}
  if(!await permittedChat(userId)){res.status(403).json({error:'AI consent required'});return;}
  if(controller.signal.aborted)throw new Error('Cancelled');
  const usage=data.usage;
  const validUsage=Number.isSafeInteger(usage?.input_tokens)&&usage.input_tokens>=0&&Number.isSafeInteger(usage?.output_tokens)&&usage.output_tokens>=0;
  await prisma.featureUsage.update({where:{id:reservation.id},data:{metadata:JSON.stringify({reservedMicros,model,mode:input.mode,searchCalls:result.searchCalls,...(validUsage?{inputTokens:usage.input_tokens,outputTokens:usage.output_tokens,estimatedActualMicros:Math.ceil(usage.input_tokens*config.inputRate+usage.output_tokens*config.outputRate+result.searches*10000)}:{})})}});
  if(controller.signal.aborted||res.destroyed)return;
  res.setHeader('Cache-Control','private, no-store');res.json({...result,mode:input.mode});
 }catch{if(!res.destroyed&&!res.headersSent)res.status(controller.signal.aborted?504:503).json({error:'V-Ai could not complete a cited web research response'});}
 finally{active--;clearTimeout(timeout);res.off('close',stop);controller.abort();}
}
