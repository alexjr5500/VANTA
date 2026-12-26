import {createHash} from 'node:crypto';
import {crc32} from 'node:zlib';
import {createGooglePlayPurchaseReader,parsePlayReportCsv,reconcileGooglePlayEarnings,
  type PlayCoinBinding,type PlayPurchaseEvidence,type PlayReportArchive} from '../services/funding-google-play-evidence.candidate';
import {createGooglePlayEarningsArchiveReader,readPlayEarningsZip} from '../services/funding-google-play-archive.candidate';
const sha=(s:string|Buffer)=>createHash('sha256').update(s).digest('hex');
const purchaseToken='synthetic-purchase-token-for-ci',access='synthetic-oauth-token-for-ci';
const b:PlayCoinBinding={orderId:'internal-ci',googleOrderId:'GPA.1234-1234-1234-12345',productId:'vanta_coins_ci',
  accountBinding:'synthetic_owner_hash_ci',tokenDigest:sha(purchaseToken),quantity:1,grossUsdCents:1000};
const evidence:PlayPurchaseEvidence={googleOrderId:b.googleOrderId,productId:b.productId,tokenDigest:b.tokenDigest,
  state:'PURCHASED',test:false,acknowledged:true,consumed:true,refundableQuantity:1};
const header=['Description','Transaction Date','Transaction Time','Tax Type','Transaction Type','Refund Type','Product Title','Package ID',
  'Product Type','SKU ID','Buyer Country','Buyer Postcode','Buyer Currency','Amount (Buyer Currency)','Merchant Currency','Amount (Merchant Currency)'];
const row=(type:string,amount:string,refundType='',overrides:Record<string,string>={})=>{
  const values:Record<string,string>={'Description':b.googleOrderId,'Transaction Date':'Nov 30, 2025','Transaction Time':'12:00:00 PM PST',
    'Tax Type':'','Transaction Type':type,'Refund Type':refundType,'Product Title':'Coins, "CI"','Package ID':'com.vanta.app',
    'Product Type':'One-time product','SKU ID':b.productId,'Buyer Country':'US','Buyer Postcode':'private-postcode',
    'Buyer Currency':'USD','Amount (Buyer Currency)':amount,'Merchant Currency':'USD','Amount (Merchant Currency)':amount,...overrides};
  return header.map(n=>values[n]);
};
const csv=(rows:string[][])=>Buffer.from([header,...rows].map(r=>r.map(v=>'"'+v.replace(/"/g,'""')+'"').join(',')).join('\r\n'),'utf8');
const report=(rows:string[][],period='202511',generation='12345'):PlayReportArchive=>{
  const data=csv(rows);return {period,generation,archiveDigest:sha(data),csv:data};
};
function purchaseFixture(){
  const data:Record<string,any>={orderId:b.googleOrderId,obfuscatedExternalAccountId:b.accountBinding,
    purchaseStateContext:{purchaseState:'PURCHASED'},acknowledgementState:'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
    purchaseCompletionTime:'2025-11-30T23:00:00Z',productLineItem:[{productId:b.productId,productOfferDetails:{
      quantity:1,refundableQuantity:1,consumptionState:'CONSUMPTION_STATE_CONSUMED'}}]};
  const calls:string[]=[];
  const fetcher:typeof fetch=async(input,init)=>{
    const url=new URL(String(input));expect(url.origin).toBe('https://androidpublisher.googleapis.com');
    expect(url.pathname).toBe('/androidpublisher/v3/applications/com.vanta.app/purchases/productsv2/tokens/'+purchaseToken);
    expect(init?.method).toBe('GET');expect(init?.redirect).toBe('error');
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer '+access);
    calls.push(url.pathname);return new Response(JSON.stringify(data));
  };
  return {data,calls,read:createGooglePlayPurchaseReader(async()=>access,fetcher)};
}
// Minimal stored-entry ZIP fixture, no external dependency and no file writes.
function zip(entries:{name:string;bytes:Buffer}[]){
  const locals:Buffer[]=[],directory:Buffer[]=[];let offset=0;
  for(const e of entries){
    const n=Buffer.from(e.name),crc=crc32(e.bytes),len=e.bytes.length;
    const local=Buffer.alloc(30);local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);
    local.writeUInt32LE(crc,14);local.writeUInt32LE(len,18);local.writeUInt32LE(len,22);local.writeUInt16LE(n.length,26);
    const item=Buffer.concat([local,n,e.bytes]);locals.push(item);
    const central=Buffer.alloc(46);central.writeUInt32LE(0x02014b50,0);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);
    central.writeUInt32LE(crc,16);central.writeUInt32LE(len,20);central.writeUInt32LE(len,24);
    central.writeUInt16LE(n.length,28);central.writeUInt32LE(offset,42);directory.push(Buffer.concat([central,n]));offset+=item.length;
  }
  const center=Buffer.concat(directory),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);
  end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);end.writeUInt32LE(center.length,12);end.writeUInt32LE(offset,16);
  return Buffer.concat([...locals,center,end]);
}
describe('Google Play read-only reconciliation candidate',()=>{
  test('authenticated GET checks pinned VANTA package, one unit, order, account and token digest; no raw token evidence',async()=>{
    const f=purchaseFixture(),result=await f.read(b,purchaseToken);expect(result).toEqual(evidence);
    expect(JSON.stringify(result)).not.toContain(purchaseToken);expect(f.calls).toHaveLength(1);
    await expect(f.read(b,'wrong-token')).rejects.toThrow(/token does not match/);
    f.data.obfuscatedExternalAccountId='foreign';
    await expect(f.read(b,purchaseToken)).rejects.toThrow(/binding mismatch/);
    f.data.obfuscatedExternalAccountId=b.accountBinding;f.data.productLineItem[0].productOfferDetails.quantity=2;
    await expect(f.read(b,purchaseToken)).rejects.toThrow(/quantity mismatch/);
  });
  test('tests, pending, cancelled and unconsumed purchases cannot become cash-backed',async()=>{
    const f=purchaseFixture();f.data.testPurchaseContext={fopType:'TEST'};
    const earn=report([row('Charge','10.00'),row('Google fee','-1.50')]);
    expect(reconcileGooglePlayEarnings(b,await f.read(b,purchaseToken),[earn])).toMatchObject({status:'REVIEW_REQUIRED',cashEligibleCents:0});
    delete f.data.testPurchaseContext;f.data.purchaseStateContext.purchaseState='PENDING';
    expect(reconcileGooglePlayEarnings(b,await f.read(b,purchaseToken),[earn]).status).toBe('REVIEW_REQUIRED');
    f.data.purchaseStateContext.purchaseState='CANCELLED';
    expect(reconcileGooglePlayEarnings(b,await f.read(b,purchaseToken),[earn]).status).toBe('REVIEW_REQUIRED');
    f.data.purchaseStateContext.purchaseState='PURCHASED';
    f.data.productLineItem[0].productOfferDetails.consumptionState='CONSUMPTION_STATE_YET_TO_BE_CONSUMED';
    expect(reconcileGooglePlayEarnings(b,await f.read(b,purchaseToken),[earn]).status).toBe('REVIEW_REQUIRED');
  });
  test('parses quoted CSV headers in any order, UTF-16 BOM and exact USD gross, fees and taxes; never cash eligible',()=>{
    const a=report([row('Charge','10.00'),row('Google fee','-1.50'),row('Tax','-0.25'),
      row('Charge','999.00','',{Description:'GPA.9999-9999-9999-99999'})]);
    const decoded=parsePlayReportCsv(a.csv);expect(decoded[1][6]).toBe('Coins, "CI"');
    const utf16=Buffer.concat([Buffer.from([0xff,0xfe]),Buffer.from(a.csv.toString('utf8'),'utf16le')]);
    expect(parsePlayReportCsv(utf16)).toEqual(decoded);
    const result=reconcileGooglePlayEarnings(b,evidence,[a]);
    expect(result).toMatchObject({grossCents:1000,feeCents:150,taxCents:25,reportedNetUsdCents:825,
      matchedRows:3,status:'REPORT_MATCHED_UNSETTLED',cashEligibleCents:0});
    expect(JSON.stringify(result)).not.toMatch(/private-postcode|synthetic_owner_hash_ci|GPA\.1234/);
    const reverse=Buffer.from(decoded.map(r=>[...r].reverse().map(v=>'"'+v.replace(/"/g,'""')+'"').join(',')).join('\n'));
    expect(reconcileGooglePlayEarnings(b,evidence,[{...a,csv:reverse}]).reportedNetUsdCents).toBe(825);
  });
  test('later refunds, fee refunds, chargebacks and unknown adjustments require review without double-counting rows',()=>{
    const first=report([row('Charge','10.00'),row('Google fee','-1.50')]);
    const second=report([row('Charge refund','-2.00','Partial'),row('Google fee refund','0.30'),
      row('Chargeback','-3.00'),row('Adjustment','-0.10')],'202512','12346');
    const r=reconcileGooglePlayEarnings(b,evidence,[second,first]);
    expect(r).toMatchObject({refundCents:200,feeRefundCents:30,chargebackCents:300,otherAdjustmentCents:-10,
      unknownAdjustmentRows:1,reportedNetUsdCents:370,status:'REVIEW_REQUIRED',cashEligibleCents:0});
    expect(reconcileGooglePlayEarnings(b,evidence,[first,second]).fingerprint).toBe(r.fingerprint);
    expect(()=>reconcileGooglePlayEarnings(b,evidence,[first,report([row('Charge','10.00')],'202512')])).toThrow(/repeated|Conflicting/);
    expect(()=>reconcileGooglePlayEarnings(b,evidence,[first,{...second,period:'202601'}])).toThrow(/missing/);
  });
  test('rejects malformed CSV, wrong package/SKU, unsupported FX, invalid cents and overrefund',()=>{
    const bad=(r:string[])=>reconcileGooglePlayEarnings(b,evidence,[report([r])]);
    expect(()=>parsePlayReportCsv(Buffer.from('a,b\n"not closed'))).toThrow(/Incomplete/);
    expect(()=>parsePlayReportCsv(Buffer.from('a,b\n1'))).toThrow(/Incomplete/);
    expect(()=>bad(row('Charge','10.00','',{'Package ID':'com.other'}))).toThrow(/does not match/);
    expect(()=>bad(row('Charge','10.00','',{'Merchant Currency':'NGN'}))).toThrow(/FX/);
    expect(()=>bad(row('Charge','10.001'))).toThrow(/exact USD/);
    expect(()=>bad(row('Charge refund','-11.00','Full'))).toThrow(/Conflicting/);
    expect(reconcileGooglePlayEarnings(b,evidence,[report([row('Charge','10.00')])]).status).toBe('REVIEW_REQUIRED');
  });
  test('pinned archive GET uses exact GCS object generation and checks digest/length before extracting single CSV',async()=>{
    const data=csv([row('Charge','10.00'),row('Google fee','-1.50')]),bytes=zip([{name:'earnings.csv',bytes:data}]);
    const bucket='pubsite_prod_rev_1234567890',name='earnings/earnings_202511.zip';
    const metadata={name,bucket,generation:'123456',size:String(bytes.length),md5Hash:createHash('md5').update(bytes).digest('base64')};
    const calls:string[]=[];
    const read=createGooglePlayEarningsArchiveReader(bucket,async()=>access,async(input,opts)=>{
      const u=new URL(String(input));expect(u.origin).toBe('https://storage.googleapis.com');
      expect(decodeURIComponent(u.pathname)).toBe('/storage/v1/b/'+bucket+'/o/'+name);
      expect(opts?.method).toBe('GET');expect(opts?.redirect).toBe('error');
      expect(new Headers(opts?.headers).get('Authorization')).toBe('Bearer '+access);
      calls.push(u.search);if(u.searchParams.get('alt')==='media'){
        expect(u.searchParams.get('generation')).toBe(metadata.generation);
        return new Response(new Uint8Array(bytes),{headers:{'x-goog-generation':metadata.generation}});
      }
      return new Response(JSON.stringify(metadata));
    });
    const r=await read('202511');expect(r).toMatchObject({period:'202511',generation:'123456',archiveDigest:sha(bytes),csv:data});
    expect(calls).toHaveLength(2);expect((await readPlayEarningsZip(bytes))).toEqual(data);
    metadata.md5Hash=Buffer.alloc(16).toString('base64');
    await expect(read('202511')).rejects.toThrow(/retrieval failed/);
    await expect(readPlayEarningsZip(zip([{name:'earnings.csv',bytes:data},{name:'extra.csv',bytes:data}]))).rejects.toThrow(/ambiguous/);
    await expect(readPlayEarningsZip(zip([{name:'../earnings.csv',bytes:data}]))).rejects.toThrow();
  });
  test('safe network errors never disclose tokens or provider response bodies',async()=>{
    const read=createGooglePlayPurchaseReader(async()=>access,async()=>new Response(access+purchaseToken,{status:403}));
    await expect(read(b,purchaseToken)).rejects.toThrow(/^Google Play purchase evidence retrieval failed$/);
    const get=createGooglePlayEarningsArchiveReader('pubsite_prod_rev_1234567890',async()=>access,async()=>new Response(access,{status:401}));
    await expect(get('202511')).rejects.toThrow(/^Google Play earnings archive retrieval failed; manual review required$/);
  });
});
