import { randomUUID } from 'crypto';
export function wiseSandboxEnabled(){return process.env.NODE_ENV!=='production'&&process.env.VANTA_WISE_SANDBOX_ENABLED==='true'&&/^[0-9]+$/.test(process.env.VANTA_WISE_SANDBOX_PROFILE_ID||'')&&!!process.env.VANTA_WISE_SANDBOX_TOKEN;}
export function validateWiseQuote(data:Record<string,any>,sourceCents:number,target:string){
 if(data.sourceCurrency!=='USD'||data.targetCurrency!==target||typeof data.id!=='string'||!data.id||!Array.isArray(data.paymentOptions)||!Number.isFinite(data.rate)||data.rate<=0)throw new Error('Quote currency or rate mismatch');
 const expiry=Date.parse(data.rateExpirationTime||'');
 if(!Number.isFinite(expiry)||expiry<=Date.now())throw new Error('Quote expired');
 const options=data.paymentOptions.filter((p:any)=>p.disabled===false&&p.payOut==='BANK_TRANSFER'&&p.payIn==='BALANCE'&&typeof p.sourceAmount==='number'&&Math.round(p.sourceAmount*100)===sourceCents&&typeof p.targetAmount==='number'&&Number.isFinite(p.targetAmount)&&p.targetAmount>0&&typeof p.fee?.total==='number'&&Number.isFinite(p.fee.total)&&p.fee.total>=0&&p.fee.total<=sourceCents/100);
 if(options.length!==1)throw new Error('No unambiguous eligible payout quote');
 const p=options[0];return {quoteId:data.id,sourceCurrency:'USD',targetCurrency:target,sourceAmount:p.sourceAmount,targetAmount:p.targetAmount,fee:p.fee.total,rate:data.rate,expiresAt:new Date(expiry).toISOString(),mode:'sandbox',funded:false};
}
export async function getWiseSandboxPayoutQuote(sourceCents:number,target:string){
 if(!wiseSandboxEnabled()||!Number.isSafeInteger(sourceCents)||sourceCents<2000||sourceCents>100000||! /^[A-Z]{3}$/.test(target))throw new Error('Payout quote unavailable');
 const url='https://api.wise-sandbox.com/2026Q4/profiles/'+process.env.VANTA_WISE_SANDBOX_PROFILE_ID+'/quotes';
 const response=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),headers:{Authorization:'Bearer '+process.env.VANTA_WISE_SANDBOX_TOKEN,'Content-Type':'application/json','X-External-Correlation-Id':randomUUID()},body:JSON.stringify({sourceCurrency:'USD',targetCurrency:target,sourceAmount:sourceCents/100,payOut:'BANK_TRANSFER'})});
 if(!response.ok)throw new Error('Sandbox quote unavailable');
 return validateWiseQuote(await response.json(),sourceCents,target);
}
