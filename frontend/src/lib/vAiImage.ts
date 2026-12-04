// Deliberately conservative text-to-image command routing; no model-generated tool URLs.
export function imagePromptFromMessage(text:string):string|undefined {
  const match=text.trim().match(/^(?:please\s+)?(?:generate|create|draw|make)\s+(?:me\s+)?(?:(?:an?|the)\s+)?(?:image|picture|illustration|drawing|artwork|photo)\b\s*(?:(?:of|showing|depicting)\s+|:\s*)?(.*)$/i);
  return match ? match[1].trim() : undefined;
}
export async function requestVAiImage(base:string,headers:HeadersInit,prompt:string,signal:AbortSignal):Promise<Blob>{
  const requestHeaders=new Headers(headers);requestHeaders.set('Content-Type','application/json');
  const response=await fetch(base+'/api/creator/v-ai/images',{method:'POST',headers:requestHeaders,cache:'no-store',redirect:'error',signal,body:JSON.stringify({prompt,size:'1024x1024'})});
  if(!response.ok){const data=await response.json().catch(()=>({}));throw new Error(typeof data.error==='string'?data.error:'Image generation unavailable');}
  if(response.headers.get('content-type')?.split(';')[0]!=='image/png'||!response.body)throw new Error('Invalid image response');
  const reader=response.body.getReader(),chunks:Uint8Array<ArrayBuffer>[]=[];let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>10*1024*1024)throw new Error('Image too large');chunks.push(new Uint8Array(value));}}
  finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
  if(!size)throw new Error('Empty image response');
  return new Blob(chunks,{type:'image/png'});
}
