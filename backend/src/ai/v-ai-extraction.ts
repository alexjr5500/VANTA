import {Worker} from 'node:worker_threads';
import {join} from 'node:path';
export const MAX_BINARY_BYTES=2*1024*1024;
export function validateExtraction(body:unknown){
 if(!body||typeof body!=='object')return null;
 const {name,data}=body as {name?:unknown;data?:unknown};
 if(typeof name!=='string'||name.length>200||typeof data!=='string'||!data.length||data.length>Math.ceil(MAX_BINARY_BYTES/3)*4||data.length%4!==0||!/^[A-Za-z0-9+/]+={0,2}$/.test(data))return null;
 const kind=name.match(/\.(pdf|docx|xlsx)$/i)?.[1].toLowerCase();if(!kind)return null;
 const bytes=Buffer.from(data,'base64');if(!bytes.length||bytes.length>MAX_BINARY_BYTES||bytes.toString('base64')!==data)return null;
 if(kind==='pdf'?bytes.toString('ascii',0,5)!=='%PDF-':bytes.readUInt8(0)!==80||bytes.length<4||bytes.readUInt8(1)!==75||bytes.readUInt8(2)!==3||bytes.readUInt8(3)!==4)return null;
 return {kind,bytes};
}
export function extractVAiDocument(input:NonNullable<ReturnType<typeof validateExtraction>>,signal:AbortSignal):Promise<string>{
 return new Promise((resolve,reject)=>{
  if(signal.aborted){reject(new Error('Cancelled'));return;}
  const worker=new Worker(join(__dirname,'v-ai-extraction-worker.js'),{workerData:input,env:{},resourceLimits:{maxOldGenerationSizeMb:128,maxYoungGenerationSizeMb:24,stackSizeMb:4}});
  let settled=false;
  const finish=(error:Error|null,text?:string)=>{if(settled)return;settled=true;clearTimeout(timer);signal.removeEventListener('abort',cancel);void worker.terminate().catch(()=>{});if(error)reject(error);else resolve(text!);};
  const cancel=()=>finish(new Error('Cancelled'));
  const timer=setTimeout(()=>finish(new Error('Extraction timeout')),15000);
  signal.addEventListener('abort',cancel,{once:true});
  worker.on('error',()=>finish(new Error('Extraction failed')));
  worker.on('exit',()=>finish(new Error('Extraction interrupted')));
  worker.on('message',m=>{if(typeof m?.text==='string'&&m.text.trim()&&m.text.length<=12000&&m.text.split('\n').length<=500)finish(null,m.text);else finish(new Error('Unsupported document or extraction limit'));});
 });
}
