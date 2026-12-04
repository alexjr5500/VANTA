import { API_BASE_URL, authHeaders } from './api';
export type StoredMessage = {role:'user'|'assistant';content:string;status:'complete'|'interrupted'};
export type ChatSummary = {id:string;title:string;archived:boolean;revision:number;createdAt:string;updatedAt:string;expiresAt:string};
export type SavedChat = ChatSummary & {messages:StoredMessage[]};
export type Memory = {enabled:boolean;notes:{id:string;content:string;expiresAt:string}[]};
export async function historyRequest<T>(token:string,path:string,method='GET',body?:unknown,signal?:AbortSignal):Promise<T> {
  const response=await fetch(API_BASE_URL+'/api/creator/v-ai'+path,{method,cache:'no-store',signal,headers:{...authHeaders(token),'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
  if(!response.ok){const data=await response.json().catch(()=>({}));throw new Error(typeof data.error==='string'?data.error:'V-Ai history unavailable');}
  if(response.status===204)return undefined as T;
  return response.json();
}
export function chatListPath(query:string,archived:boolean) {
  return '/conversations?'+new URLSearchParams({q:query.trim().slice(0,120),archived:String(archived)}).toString();
}
export function canGenerate(messages:StoredMessage[]) {
  const usable=messages.filter(m=>m.status==='complete'&&m.content.trim());
  return usable.length>0&&usable.length<=31&&usable[0].role==='user'&&usable[usable.length-1].role==='user'&&usable.every(m=>m.content.length<=20000)&&usable.reduce((n,m)=>n+m.content.length,0)<=32000;
}
