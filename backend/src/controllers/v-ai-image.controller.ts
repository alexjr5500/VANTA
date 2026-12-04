import type {Response} from 'express';
import type {AuthRequest} from '../middleware/auth.middleware';
import {authorizeVAi} from './v-ai.controller';
import {permittedChat,moderateVAi} from '../ai/v-ai-provider';
import {imageConfig,validateImageRequest,normalizeImage,reserveImage,checkImageSafety,generateImage} from '../ai/v-ai-image';
import {prisma} from '../prisma';

let active=0;
export async function createVAiImage(req:AuthRequest,res:Response):Promise<void>{
  if(!await authorizeVAi(req,res))return;
  const config=imageConfig();
  if(!config){res.status(503).json({error:'V-Ai images are not enabled'});return;}
  const input=validateImageRequest(req.body);
  if(!input){res.status(400).json({error:'Invalid image request'});return;}
  if(config.provider==='cloudflare'&&(input.image||input.size!=='1024x1024')){res.status(400).json({error:'Free images support square text-to-image generation only'});return;}
  if(input.image&&!config.edit){res.status(403).json({error:'Image editing is not enabled'});return;}
  if(active>=2){res.status(429).json({error:'Image workspace busy'});return;}
  active++;
  const userId=req.user!.userId,abort=new AbortController(),stop=()=>abort.abort();
  res.on('close',stop);const timer=setTimeout(stop,120000);
  try{
    if(!await permittedChat(userId)){res.status(403).json({error:'Enable AI features in Privacy Center first'});return;}
    const reservation=await reserveImage(userId,config);
    if(!reservation){res.status(429).json({error:'Daily image request or estimated spending limit reached'});return;}
    if(!await moderateVAi(config.key,input.prompt,abort.signal)){res.status(422).json({error:'Image prompt did not pass safety checks'});return;}
    let image:Buffer|undefined;
    if(input.image){
      try{image=await normalizeImage(Buffer.from(input.image,'base64'));}catch{res.status(400).json({error:'Invalid reference image'});return;}
      if(!await checkImageSafety(config.key,image,abort.signal)){res.status(422).json({error:'Reference image did not pass safety checks'});return;}
    }
    if(abort.signal.aborted)throw new Error('Cancelled');
    if(!await permittedChat(userId)){res.status(403).json({error:'AI consent required'});return;}
    const result=await generateImage(config,input,userId,abort.signal,image);
    if(!await checkImageSafety(config.key,result,abort.signal)){res.status(422).json({error:'Generated image did not pass safety checks'});return;}
    if(abort.signal.aborted)throw new Error('Cancelled');
    if(!await permittedChat(userId)){res.status(403).json({error:'AI consent required'});return;}
    await prisma.featureUsage.update({where:{id:reservation.id},data:{metadata:JSON.stringify({reservedMicros:config.reserve,model:config.model,completed:true,operation:image?'edit':'generate'})}});
    if(abort.signal.aborted||res.destroyed)return;
    res.setHeader('Content-Type','image/png');res.setHeader('Cache-Control','private, no-store, no-transform');res.setHeader('X-Content-Type-Options','nosniff');res.status(200).send(result);
  }catch{if(!res.destroyed&&!res.headersSent)res.status(abort.signal.aborted?504:503).json({error:'V-Ai could not complete the image request'});}
  finally{active--;clearTimeout(timer);res.off('close',stop);abort.abort();}
}
