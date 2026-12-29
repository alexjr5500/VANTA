import { createHash } from 'node:crypto';

export const VANTA_PLAY_PACKAGE='com.vanta.app';
type Obj=Record<string,unknown>;
const obj=(v:unknown):Obj=>{if(!v||typeof v!=='object'||Array.isArray(v))throw new Error('Invalid Google Play evidence');return v as Obj;};
const sha=(v:string|Buffer)=>createHash('sha256').update(v).digest('hex');
const gpa=(v:unknown):v is string=>typeof v==='string'&&/^GPA\.[0-9]{4}-[0-9]{4}-[0-9]{4}-[0-9]{5}$/.test(v);
const sku=(v:unknown):v is string=>typeof v==='string'&&/^[a-z0-9][a-z0-9._]{0,149}$/.test(v);
const whole=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const money=(v:string):number=>{
  if(!/^-?(?:0|[1-9][0-9]{0,10})(?:\.[0-9]{1,2})?$/.test(v))throw new Error('Invalid exact USD amount in Play report');
  const sign=v.startsWith('-')?-1:1;
  const [units,fraction='']=v.replace(/^-/,'').split('.');
  const cents=sign*(Number(units)*100+Number(fraction.padEnd(2,'0')));
  if(!Number.isSafeInteger(cents))throw new Error('Play amount exceeds safe range');
  return cents;
};
export type PlayCoinBinding=Readonly<{
  // Must come from a future server-owned native order/catalog binding,
  // never the Android client or a guessed catalog SKU.
  orderId:string;googleOrderId:string;productId:string;accountBinding:string;tokenDigest:string;
  quantity:1;grossUsdCents:number;
}>;
function validateBinding(b:PlayCoinBinding){
  if(!/^[A-Za-z0-9._:-]{1,120}$/.test(b.orderId)||!gpa(b.googleOrderId)||!sku(b.productId)||
    !/^[A-Za-z0-9_-]{16,64}$/.test(b.accountBinding)||! /^[0-9a-f]{64}$/.test(b.tokenDigest)||
    b.quantity!==1||!whole(b.grossUsdCents)||b.grossUsdCents<=0)throw new Error('Missing server-owned Play coin binding');
}
export type PlayPurchaseEvidence=Readonly<{
  googleOrderId:string;productId:string;tokenDigest:string;state:'PURCHASED'|'CANCELLED'|'PENDING';
  test:boolean;acknowledged:boolean;consumed:boolean;refundableQuantity:number;
}>;
/** Internal fixed-origin GET client. OAuth tokens supplied by server-side
 * credential provider; never log the URL (purchase token) or response body.
 * No consume, acknowledge, refund, fulfillment, or payout operation. */
export function createGooglePlayPurchaseReader(accessToken:()=>Promise<string>,fetcher:typeof fetch=fetch){
  return async(b:PlayCoinBinding,purchaseToken:string):Promise<PlayPurchaseEvidence>=>{
    validateBinding(b);
    if(typeof purchaseToken!=='string'||purchaseToken.length<10||purchaseToken.length>4096||sha(purchaseToken)!==b.tokenDigest)
      throw new Error('Play token does not match the bound order');
    let purchase:Obj;
    try{
      const token=await accessToken();
      if(typeof token!=='string'||token.length<16||token.length>8192||/\s/.test(token))throw new Error('Invalid token');
      const url='https://androidpublisher.googleapis.com/androidpublisher/v3/applications/'+VANTA_PLAY_PACKAGE+
        '/purchases/productsv2/tokens/'+encodeURIComponent(purchaseToken);
      const response=await fetcher(url,{method:'GET',redirect:'error',signal:AbortSignal.timeout(10000),
        headers:{Authorization:'Bearer '+token,Accept:'application/json'}});
      if(!response.ok)throw new Error('HTTP failure');
      const data=await readBoundedResponse(response,256*1024);
      purchase=obj(JSON.parse(data.toString('utf8')));
    }catch{throw new Error('Google Play purchase evidence retrieval failed');}
    const state=obj(purchase.purchaseStateContext).purchaseState;
    if(state!=='PURCHASED'&&state!=='CANCELLED'&&state!=='PENDING')throw new Error('Unrecognized Play purchase state');
    if(purchase.orderId!==b.googleOrderId||purchase.obfuscatedExternalAccountId!==b.accountBinding||
      !Array.isArray(purchase.productLineItem)||purchase.productLineItem.length!==1)throw new Error('Play purchase binding mismatch');
    const item=obj(purchase.productLineItem[0]),offer=obj(item.productOfferDetails);
    if(item.productId!==b.productId||offer.quantity!==1||!whole(offer.refundableQuantity)||offer.refundableQuantity>1)
      throw new Error('Play product or quantity mismatch');
    const test=purchase.testPurchaseContext!==undefined;
    if(test&&obj(purchase.testPurchaseContext).fopType!=='TEST')throw new Error('Unrecognized Play test purchase context');
    const acknowledged=purchase.acknowledgementState==='ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED';
    const consumed=offer.consumptionState==='CONSUMPTION_STATE_CONSUMED';
    if(state==='PURCHASED'&&(!purchase.purchaseCompletionTime||typeof purchase.purchaseCompletionTime!=='string'||
      !Number.isFinite(Date.parse(purchase.purchaseCompletionTime))||Date.parse(purchase.purchaseCompletionTime)>Date.now()))
      throw new Error('Play completion evidence missing or invalid');
    return {googleOrderId:b.googleOrderId,productId:b.productId,tokenDigest:b.tokenDigest,state,test,
      acknowledged,consumed,refundableQuantity:offer.refundableQuantity};
  };
}
export async function readBoundedResponse(response:Response,max:number):Promise<Buffer>{
  if(!response.body)throw new Error('Missing response body');
  const reader=response.body.getReader(),chunks:Buffer[]=[];let total=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;
    if(total>max)throw new Error('Provider response exceeds limit');chunks.push(Buffer.from(value));}}
  finally{await reader.cancel().catch(()=>undefined);reader.releaseLock();}
  return Buffer.concat(chunks,total);
}
/** Strict bounded CSV parser: handles quoted commas, escaped quotes, embedded
 * CR/LF, UTF-8 and BOM-marked UTF-16. Never accepts partial/malformed rows. */
export function parsePlayReportCsv(bytes:Buffer):string[][]{
  if(bytes.length>32*1024*1024)throw new Error('Play report exceeds limit');
  const encoding=bytes[0]===0xff&&bytes[1]===0xfe?'utf-16le':bytes[0]===0xfe&&bytes[1]===0xff?'utf-16be':'utf-8';
  const data=new TextDecoder(encoding,{fatal:true}).decode(bytes);
  if(data.includes('\u0000'))throw new Error('Invalid Play report encoding');
  const rows:string[][]=[];let row:string[]=[],field='',quoted=false,closed=false;
  const add=()=>{if(field.length>8192||row.length>=128)throw new Error('Play CSV field limit');row.push(field);field='';closed=false;};
  const line=()=>{add();if(row.length!==1||row[0]!==''){rows.push(row);if(rows.length>250001)throw new Error('Play CSV row limit');}row=[];};
  for(let i=0;i<data.length;i++){const ch=data[i];
    if(quoted){if(ch==='"'){if(data[i+1]==='"'){field+='"';i++;}else{quoted=false;closed=true;}}else field+=ch;}
    else if(ch===','){add();}
    else if(ch==='\r'||ch==='\n'){if(ch==='\r'&&data[i+1]==='\n')i++;line();}
    else if(ch==='"'){if(field||closed)throw new Error('Malformed Play CSV quote');quoted=true;}
    else{if(closed)throw new Error('Malformed Play CSV field');field+=ch;}
    if(field.length>8192)throw new Error('Play CSV field limit');
  }
  if(quoted)throw new Error('Incomplete quoted Play CSV');
  if(field||row.length||closed)line();
  if(!rows.length||rows.some(r=>r.length!==rows[0].length))throw new Error('Incomplete Play report rows');
  return rows;
}
export type PlayReportArchive=Readonly<{period:string;generation:string;archiveDigest:string;csv:Buffer}>;
const columns=['Description','Transaction Date','Transaction Time','Transaction Type','Refund Type','Package ID','Product Type',
  'SKU ID','Buyer Currency','Amount (Buyer Currency)','Merchant Currency','Amount (Merchant Currency)'] as const;
const shaHex=(s:string)=>/^[0-9a-f]{64}$/.test(s);
function safeSum(a:number,b:number){const n=a+b;if(!Number.isSafeInteger(n))throw new Error('Play total exceeds safe range');return n;}
function periodNumber(p:string){if(!/^20[0-9]{2}(0[1-9]|1[0-2])$/.test(p))throw new Error('Invalid Play report period');return Number(p.slice(0,4))*12+Number(p.slice(4));}
/** Read-only settlement review. Monthly earnings are not a bank deposit.
 * Do not assume a missing later adjustment is proof of finality. Narrow
 * USD, single unit/one-time SKU cohort only; FX, multiple units, amended
 * reports and unallocated aggregate fees need separate reconciliation. */
export function reconcileGooglePlayEarnings(b:PlayCoinBinding,purchase:PlayPurchaseEvidence,reports:readonly PlayReportArchive[]){
  validateBinding(b);
  if(purchase.googleOrderId!==b.googleOrderId||purchase.productId!==b.productId||purchase.tokenDigest!==b.tokenDigest)
    throw new Error('Play purchase and report binding mismatch');
  if(!['PURCHASED','CANCELLED','PENDING'].includes(purchase.state)||typeof purchase.test!=='boolean'||
    typeof purchase.acknowledged!=='boolean'||typeof purchase.consumed!=='boolean'||
    !whole(purchase.refundableQuantity)||purchase.refundableQuantity>1)throw new Error('Invalid Play purchase evidence state');
  if(!reports.length||reports.length>24)throw new Error('Play monthly evidence required (maximum 24 periods)');
  const sorted=[...reports].sort((a,b)=>a.period.localeCompare(b.period)),seen=new Set<string>();
  let gross=0,fees=0,taxes=0,refunds=0,feeRefunds=0,other=0,chargebacks=0,charges=0,feeRows=0,matched=0,unknown=0;
  let review=purchase.state!=='PURCHASED'||purchase.test||!purchase.acknowledged||!purchase.consumed||purchase.refundableQuantity!==1;
  const sources:{period:string;generation:string;digest:string;csvDigest:string}[]=[];
  for(let i=0;i<sorted.length;i++){
    const report=sorted[i],pn=periodNumber(report.period);
    if(i>0&&pn!==periodNumber(sorted[i-1].period)+1)throw new Error('Duplicate or missing Play report period');
    if(!/^[1-9][0-9]{0,30}$/.test(report.generation)||!shaHex(report.archiveDigest))throw new Error('Invalid Play archive evidence');
    sources.push({period:report.period,generation:report.generation,digest:report.archiveDigest,csvDigest:sha(report.csv)});
    const [header,...rows]=parsePlayReportCsv(report.csv);
    if(new Set(header).size!==header.length||columns.some(c=>!header.includes(c)))throw new Error('Missing or duplicate Play report columns');
    const idx=Object.fromEntries(columns.map(c=>[c,header.indexOf(c)])) as Record<typeof columns[number],number>;
    const value=(row:string[],c:typeof columns[number])=>row[idx[c]];
    for(const r of rows){
      if(value(r,'Description')!==b.googleOrderId)continue;
      if(value(r,'Package ID')!==VANTA_PLAY_PACKAGE||value(r,'SKU ID')!==b.productId||
        value(r,'Product Type')!=='One-time product')throw new Error('Play financial row does not match order');
      matched++;
      // Foreign currency is deliberately not converted or silently omitted.
      if(value(r,'Buyer Currency')!=='USD'||value(r,'Merchant Currency')!=='USD')throw new Error('Play FX evidence requires manual reconciliation');
      const amount=money(value(r,'Amount (Merchant Currency)')),buyer=money(value(r,'Amount (Buyer Currency)'));
      if(amount!==buyer)throw new Error('Play USD amount mismatch');
      const type=value(r,'Transaction Type'),refundType=value(r,'Refund Type');
      const fingerprint=sha(JSON.stringify(columns.map(c=>value(r,c))));
      if(seen.has(fingerprint))throw new Error('Ambiguous repeated Play financial row');seen.add(fingerprint);
      switch(type){
        case 'Charge': if(amount<=0||refundType)throw new Error('Invalid Play charge');charges++;gross=safeSum(gross,amount);break;
        case 'Google fee': if(amount>0||refundType)throw new Error('Invalid Play fee');feeRows++;fees=safeSum(fees,-amount);break;
        case 'Tax': if(amount>0)throw new Error('Invalid Play tax sign');taxes=safeSum(taxes,-amount);break;
        case 'Charge refund': if(amount>=0||!['Full','Partial'].includes(refundType))throw new Error('Invalid Play refund');
          refunds=safeSum(refunds,-amount);review=true;break;
        case 'Google fee refund': if(amount<0)throw new Error('Invalid Play fee refund');feeRefunds=safeSum(feeRefunds,amount);review=true;break;
        case 'Chargeback': if(amount>=0)throw new Error('Invalid Play chargeback sign');chargebacks=safeSum(chargebacks,-amount);review=true;break;
        default: other=safeSum(other,amount);unknown++;review=true; // adjustment/rebill/unknown: no automatic release
      }
    }
  }
  if(charges>1||gross>b.grossUsdCents||refunds>gross||feeRefunds>fees||fees+taxes>gross)throw new Error('Conflicting Play financial totals');
  if(charges!==1||gross!==b.grossUsdCents||feeRows!==1||matched===0)review=true;
  const netReported=safeSum(safeSum(safeSum(gross,-fees),-taxes),-refunds);
  const reportedNetUsdCents=safeSum(safeSum(safeSum(netReported,feeRefunds),-chargebacks),other);
  if(reportedNetUsdCents<=0)review=true;
  const evidence={version:2,provider:'google-play',packageName:VANTA_PLAY_PACKAGE,orderId:b.orderId,
    googleOrderDigest:sha(b.googleOrderId),tokenDigest:b.tokenDigest,productId:b.productId,currency:'USD',sources,
    purchaseState:purchase.state,test:purchase.test,acknowledged:purchase.acknowledged,consumed:purchase.consumed,
    matchedRows:matched,chargeRows:charges,unknownAdjustmentRows:unknown,grossCents:gross,feeCents:fees,taxCents:taxes,
    refundCents:refunds,feeRefundCents:feeRefunds,chargebackCents:chargebacks,otherAdjustmentCents:other,reportedNetUsdCents,
    status:review?'REVIEW_REQUIRED':'REPORT_MATCHED_UNSETTLED',cashEligibleCents:0 as const};
  return {...evidence,fingerprint:sha(JSON.stringify(evidence))};
}

