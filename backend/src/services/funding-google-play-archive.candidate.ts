import {createHash} from 'node:crypto';
import {readBoundedResponse, type PlayReportArchive} from './funding-google-play-evidence.candidate';
const yauzl=require('yauzl');
const maxArchive=16*1024*1024,maxCsv=32*1024*1024;

/** Reads one CSV file from a bounded monthly Google ZIP, never extracts to disk.
 * Additional files, nested paths, ambiguous corrections and ZIP bombs fail
 * closed for an operator review. */
export function readPlayEarningsZip(bytes:Buffer):Promise<Buffer>{
  if(bytes.length===0||bytes.length>maxArchive)return Promise.reject(new Error('Play archive size invalid'));
  return new Promise((resolve,reject)=>{
    yauzl.fromBuffer(bytes,{lazyEntries:true,validateEntrySizes:true,strictFileNames:true},(error:Error,zip:any)=>{
      if(error||!zip){reject(new Error('Invalid Play earnings archive'));return;}
      let data:Buffer|null=null,seen=0,ended=false;
      const fail=()=>{if(ended)return;ended=true;zip.close();reject(new Error('Invalid or ambiguous Play earnings archive'));};
      zip.on('error',fail);
      zip.on('end',()=>{
        if(ended)return;
        if(seen!==1||!data){fail();return;}
        ended=true;resolve(data);
      });
      zip.on('entry',(entry:any)=>{
        if(++seen!==1||typeof entry.fileName!=='string'||!/^[-A-Za-z0-9_. ]+\.csv$/i.test(entry.fileName)||
          entry.fileName.startsWith('.')||entry.uncompressedSize<=0||entry.uncompressedSize>maxCsv||
          !Number.isSafeInteger(entry.uncompressedSize)||(entry.generalPurposeBitFlag&1)!==0){fail();return;}
        zip.openReadStream(entry,(err:Error,stream:any)=>{
          if(err||!stream){fail();return;}
          const chunks:Buffer[]=[];let total=0;
          stream.on('error',fail);
          stream.on('data',(chunk:Buffer)=>{total+=chunk.length;if(total>maxCsv||total>entry.uncompressedSize){stream.destroy();fail();return;}chunks.push(chunk);});
          stream.on('end',()=>{if(ended)return;if(total!==entry.uncompressedSize){fail();return;}data=Buffer.concat(chunks,total);zip.readEntry();});
        });
      });
      zip.readEntry();
    });
  });
}

/** Authenticated report reader for the documented Play Console developer
 * bucket. Separate OAuth storage.read_only credential provider; operator pins
 * bucket ID, no user URL/redirects, exact GCS object generation, bounded bytes.
 * The report proves reported accounting, not receipt of bank cash. */
export function createGooglePlayEarningsArchiveReader(bucket:string,accessToken:()=>Promise<string>,fetcher:typeof fetch=fetch){
  if(!/^pubsite_prod_rev_[0-9]{6,30}$/.test(bucket))throw new Error('Pinned Play developer report bucket required');
  return async(period:string):Promise<PlayReportArchive>=>{
    if(!/^20[0-9]{2}(0[1-9]|1[0-2])$/.test(period))throw new Error('Invalid Play earnings month');
    const month=new Date().toISOString().slice(0,7).replace('-','');
    if(period>=month)throw new Error('Use a completed Play earnings reporting month');
    const name='earnings/earnings_'+period+'.zip';
    const url='https://storage.googleapis.com/storage/v1/b/'+encodeURIComponent(bucket)+'/o/'+encodeURIComponent(name);
    try{
      const token=await accessToken();
      if(typeof token!=='string'||token.length<16||token.length>8192||/\s/.test(token))throw new Error('Invalid token');
      const get=async(uri:string,accept:string)=>{
        const response=await fetcher(uri,{method:'GET',redirect:'error',signal:AbortSignal.timeout(20000),
          headers:{Authorization:'Bearer '+token,Accept:accept}});
        if(!response.ok)throw new Error('Report request failed');return response;
      };
      const metadata=JSON.parse((await readBoundedResponse(await get(url,'application/json'),128*1024)).toString('utf8'));
      if(metadata.name!==name||metadata.bucket!==bucket||typeof metadata.generation!=='string'||
        !/^[1-9][0-9]{0,30}$/.test(metadata.generation)||typeof metadata.size!=='string'||! /^[1-9][0-9]{0,10}$/.test(metadata.size)||
        Number(metadata.size)>maxArchive||Number(metadata.size)<=0||typeof metadata.md5Hash!=='string'||
        !/^[A-Za-z0-9+/]{22}==$/.test(metadata.md5Hash))throw new Error('Invalid Play report metadata');
      const media=new URL(url);media.searchParams.set('alt','media');media.searchParams.set('generation',metadata.generation);
      const response=await get(media.href,'application/octet-stream');
      const generationHeader=response.headers.get('x-goog-generation');
      if(generationHeader&&generationHeader!==metadata.generation)throw new Error('Play report generation mismatch');
      const bytes=await readBoundedResponse(response,maxArchive);
      if(bytes.length!==Number(metadata.size)||createHash('md5').update(bytes).digest('base64')!==metadata.md5Hash)
        throw new Error('Play report download integrity mismatch');
      return {period,generation:metadata.generation,archiveDigest:createHash('sha256').update(bytes).digest('hex'),
        csv:await readPlayEarningsZip(bytes)};
    }catch{throw new Error('Google Play earnings archive retrieval failed; manual review required');}
  };
}
