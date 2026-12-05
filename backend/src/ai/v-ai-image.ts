import sharp from 'sharp';
import { createHash } from 'crypto';
import { prisma } from '../prisma';

export const MAX_INPUT = 4*1024*1024;
export const MAX_OUTPUT = 10*1024*1024;
const supported = ['gpt-image-2.5-flare','gpt-image-2.5-sunburst','gpt-image-2.6-flare','gpt-image-2.6-sunburst'];
export const FLUX_MODEL='@cf/black-forest-labs/flux-1-schnell';
export function imageConfig() {
  if(process.env.VAI_PROVIDER==='selfhosted')return null;
  const provider=process.env.VAI_IMAGE_PROVIDER || 'openai';
  if(provider!=='openai'&&provider!=='cloudflare')return null;
  const key=process.env.OPENAI_API_KEY?.trim(),model=process.env.VAI_OPENAI_IMAGE_MODEL?.trim();
  const cap=Number(process.env.VAI_IMAGE_DAILY_REQUEST_CAP),budget=Number(process.env.VAI_IMAGE_DAILY_BUDGET_MICROS),reserve=Number(process.env.VAI_IMAGE_RESERVATION_MICROS);
  if(provider==='cloudflare'){
    const accountId=process.env.CLOUDFLARE_ACCOUNT_ID?.trim(),token=process.env.CLOUDFLARE_API_TOKEN?.trim();
    const safetyKey=process.env.VAI_IMAGE_SAFETY_API_KEY?.trim();
    // Free plan is an operator-confirmed requirement. Never fall back to a paid model.
    if(process.env.VAI_IMAGE_ENABLED!=='true'||process.env.VAI_IMAGE_SAFETY_APPROVED!=='true'||
       process.env.VAI_CLOUDFLARE_FREE_PLAN_CONFIRMED!=='true'||!accountId||!/^[a-f0-9]{32}$/i.test(accountId)||!token||!safetyKey||
       !Number.isSafeInteger(cap)||cap<1||cap>10||!Number.isSafeInteger(budget)||budget<1||budget>1000000000||
       !Number.isSafeInteger(reserve)||reserve<1||reserve>budget)return null;
    return {provider:'cloudflare' as const,key:safetyKey,accountId,token,model:FLUX_MODEL,cap,budget,reserve,edit:false};
  }
  if(process.env.VAI_IMAGE_ENABLED!=='true'||process.env.VAI_IMAGE_SAFETY_APPROVED!=='true'||!key||!model||!supported.includes(model)||
    !Number.isSafeInteger(cap)||cap<1||cap>1000||!Number.isSafeInteger(budget)||budget<1||budget>1000000000||!Number.isSafeInteger(reserve)||reserve<1||reserve>budget)return null;
  return {provider:'openai' as const,key,model,cap,budget,reserve,edit:process.env.VAI_IMAGE_EDIT_ENABLED==='true'};
}
export function validateImageRequest(body:unknown) {
  if(!body||typeof body!=='object')return null;
  const {prompt,size,image}=body as {prompt?:unknown;size?:unknown;image?:unknown};
  if(typeof prompt!=='string'||!prompt.trim()||prompt.length>2000||typeof size!=='string'||!['1024x1024','1024x1536','1536x1024'].includes(size))return null;
  if(image!==undefined&&(typeof image!=='string'||!image.length||image.length>Math.ceil(MAX_INPUT/3)*4||image.length%4!==0||!/^[A-Za-z0-9+/]+={0,2}$/.test(image)))return null;
  return {prompt:prompt.trim(),size,image:typeof image==='string'?image:undefined};
}
export async function normalizeImage(bytes:Buffer,output=false) {
  if(!bytes.length||bytes.length>(output?MAX_OUTPUT:MAX_INPUT))throw new Error('Image size limit');
  const png=bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  const jpeg=bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
  const webp=bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP';
  if(!png&&!jpeg&&!webp)throw new Error('Unsupported image');
  const raster=sharp(bytes,{limitInputPixels:16*1024*1024,failOn:'error'});
  const meta=await raster.metadata();
  if(!['png','jpeg','webp'].includes(meta.format||'')||(meta.pages||1)!==1||!meta.width||!meta.height)throw new Error('Invalid image');
  // Strip metadata and keep a single bounded raster; never store uploaded files.
  const result=await raster.rotate().resize({width:1536,height:1536,fit:'inside',withoutEnlargement:true}).png().toBuffer();
  if(result.length>MAX_OUTPUT)throw new Error('Normalized image too large');
  return result;
}
type Config=NonNullable<ReturnType<typeof imageConfig>>;
export async function reserveImage(userId:string,config:Config) {
  const day=new Date();day.setUTCHours(0,0,0,0);
  return prisma.$transaction(async tx=>{
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(148294765,302)::text`;
    const where={featureName:'v_ai_image',actionType:'reserved',createdAt:{gte:day}};
    if(await tx.featureUsage.count({where:{...where,userId}})>=3)return null;
    const count=await tx.featureUsage.count({where});
    if(count>=config.cap)return null;
    const rows=await tx.featureUsage.findMany({where,select:{metadata:true},take:config.cap});
    if(rows.length!==count)throw new Error('Inconsistent image reservations');
    let used=0;
    for(const row of rows){const amount=JSON.parse(row.metadata||'{}').reservedMicros;if(!Number.isSafeInteger(amount)||amount<1)throw new Error('Invalid reservation');used+=amount;if(used>config.budget)return null;}
    if(config.reserve>config.budget-used)return null;
    return tx.featureUsage.create({data:{userId,featureName:'v_ai_image',actionType:'reserved',metadata:JSON.stringify({reservedMicros:config.reserve,model:config.model})}});
  });
}
async function boundedJson(response:globalThis.Response,maxBytes:number){
  if(!response.ok||!response.body){await response.body?.cancel();throw new Error('Provider unavailable');}
  const reader=response.body.getReader();const chunks:Uint8Array[]=[];let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>maxBytes)throw new Error('Provider body too large');chunks.push(value);}return JSON.parse(Buffer.concat(chunks).toString('utf8'));}
  finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
export async function checkImageSafety(key:string,image:Buffer,signal:AbortSignal){
  const input=[{type:'image_url',image_url:{url:'data:image/png;base64,'+image.toString('base64')}}];
  // Never send a flagged or unclassified image onward. Classifier access and
  // an approved escalation/reporting workflow are mandatory rollout gates.
  for(const model of ['omni-moderation-csam-latest','omni-moderation-latest']){
    const response=await fetch('https://api.openai.com/v1/moderations',{method:'POST',signal,redirect:'error',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({model,input})});
    const data=await boundedJson(response,65536);const result=data?.results?.[0];
    if(data?.results?.length!==1||typeof result?.flagged!=='boolean')throw new Error('Invalid moderation response');
    if(result.flagged)return false;
    if(model==='omni-moderation-csam-latest'){
      const categories=result.categories;
      if(typeof categories?.['likely-csam']!=='boolean'||typeof categories?.['likely-csam/gen-ai']!=='boolean')throw new Error('Invalid child safety response');
      if(categories['likely-csam']||categories['likely-csam/gen-ai'])return false;
    }
  }
  return true;
}
export async function generateImage(config:Config,input:NonNullable<ReturnType<typeof validateImageRequest>>,userId:string,signal:AbortSignal,image?:Buffer){
  if(config.provider==='cloudflare'){
    if(image||input.image||input.size!=='1024x1024')throw new Error('Unsupported free image mode');
    const response=await fetch('https://api.cloudflare.com/client/v4/accounts/'+config.accountId+'/ai/run/'+FLUX_MODEL,{
      method:'POST',signal,redirect:'error',
      headers:{Authorization:'Bearer '+config.token,'Content-Type':'application/json'},
      body:JSON.stringify({prompt:input.prompt,steps:4})
    });
    const data=await boundedJson(response,15*1024*1024);
    const b64=data?.result?.image;
    if(data?.success!==true||typeof b64!=='string'||!b64.length||b64.length>Math.ceil(MAX_OUTPUT/3)*4||
       b64.length%4!==0||!/^[A-Za-z0-9+/]+={0,2}$/.test(b64))throw new Error('Invalid Cloudflare image');
    return normalizeImage(Buffer.from(b64,'base64'),true);
  }
  const fields={model:config.model,prompt:input.prompt,size:input.size,quality:'medium',output_format:'png',moderation:'auto',n:1,safety_identifier:createHash('sha256').update('vanta-v-ai:'+userId).digest('hex')};
  const headers:Record<string,string>={Authorization:'Bearer '+config.key};let body:string|FormData;
  if(image){const form=new FormData();for(const [k,v] of Object.entries(fields))form.append(k,String(v));form.append('image',new Blob([new Uint8Array(image)],{type:'image/png'}),'reference.png');body=form;}
  else{headers['Content-Type']='application/json';body=JSON.stringify(fields);}
  const response=await fetch('https://api.openai.com/v1/images/'+(image?'edits':'generations'),{method:'POST',headers,body,signal,redirect:'error'});
  const data=await boundedJson(response,15*1024*1024);const b64=data?.data?.[0]?.b64_json;
  if(data?.data?.length!==1||typeof b64!=='string'||b64.length>Math.ceil(MAX_OUTPUT/3)*4)throw new Error('Invalid provider output');
  return normalizeImage(Buffer.from(b64,'base64'),true);
}
