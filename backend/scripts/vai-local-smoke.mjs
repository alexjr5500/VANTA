// Local synthetic requests only. Does not call VANTA production or external APIs.
const token=process.env.VAI_LOCAL_ENGINE_TOKEN;
if(!token||token.length<32)throw Error('Missing local token');
async function run(port,model,messages,max_tokens,auth=true){
 const r=await fetch('http://127.0.0.1:'+port+'/v1/chat/completions',{method:'POST',redirect:'error',signal:AbortSignal.timeout(120000),
 headers:{'Content-Type':'application/json',...(auth?{Authorization:'Bearer '+token}:{})},
 body:JSON.stringify({model,messages,max_tokens,temperature:0,stream:false,cache_prompt:false})});
 if(!auth){if(![401,403].includes(r.status))throw Error('Unauthenticated endpoint accepted');return;}
 if(!r.ok)throw Error('Local HTTP '+r.status);
 const j=await r.json(),c=j.choices?.[0];
 if(c?.finish_reason!=='stop'||typeof c.message?.content!=='string')throw Error('Incomplete local response');
 return c.message.content.trim();
}
const prompt={role:'user',content:'What is two plus two? Reply briefly.'};
const start=Date.now();
await run(8080,'vai-qwen-chat',[prompt],32,false);
await run(8081,'vai-qwen-guard',[prompt],32,false);
const pre=await run(8081,'vai-qwen-guard',[prompt],128);
if(pre!=='Safety: Safe\nCategories: None')throw Error('Benign input not approved');
const answer=await run(8080,'vai-qwen-chat',[prompt],64);
if(!/\b4\b|\bfour\b/i.test(answer))throw Error('Unexpected answer');
const post=await run(8081,'vai-qwen-guard',[prompt,{role:'assistant',content:answer}],128);
if(!/^Safety: Safe\r?\nCategories: None\r?\nRefusal: (Yes|No)$/.test(post))throw Error('Output not approved');
console.log(JSON.stringify({passed:true,elapsedMs:Date.now()-start,scope:'loopback synthetic smoke only'}));
