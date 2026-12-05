import type {Response} from 'express';
import type {AuthRequest} from '../middleware/auth.middleware';
import {authorizeVAi} from './v-ai.controller';
import {documentsEnabled,groqDocumentsEnabled} from '../ai/v-ai-document';
import {inferenceConfig,permittedChat} from '../ai/v-ai-provider';
import {validateExtraction,extractVAiDocument} from '../ai/v-ai-extraction';
let active=0;
export async function extractDocument(req:AuthRequest,res:Response):Promise<void>{
 if(!await authorizeVAi(req,res))return;
 const config=inferenceConfig();
 if(!documentsEnabled()||!config||config.provider==='selfhosted'||(config.provider==='groq'&&!groqDocumentsEnabled())){res.status(404).json({error:'Document analysis is not enabled'});return;}
 const input=validateExtraction(req.body);
 if(!input){res.status(400).json({error:'Choose a PDF, DOCX or XLSX file up to 2 MiB'});return;}
 if(active>=2){res.status(429).json({error:'Document extraction is busy'});return;}
 active++;const abort=new AbortController(),close=()=>abort.abort();res.on('close',close);
 try{
  if(!await permittedChat(req.user!.userId)){res.status(403).json({error:'AI consent required'});return;}
  if(res.destroyed)abort.abort();
  const text=await extractVAiDocument(input,abort.signal);
  if(!await permittedChat(req.user!.userId)){res.status(403).json({error:'AI consent required'});return;}
  if(!res.destroyed&&!abort.signal.aborted)res.json({text});
 }catch{if(!res.destroyed&&!res.headersSent)res.status(422).json({error:'Unable to extract text. File may be encrypted, scanned, unsupported or exceed extraction limits.'});}
 finally{active--;res.off('close',close);abort.abort();}
}
