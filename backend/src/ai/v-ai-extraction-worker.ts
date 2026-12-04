import {parentPort,workerData} from 'node:worker_threads';
import {posix} from 'node:path';
const yauzl=require('yauzl');
const {SaxesParser}=require('saxes');
const MAX_ENTRY=2*1024*1024,MAX_ARCHIVE=16*1024*1024,MAX_TEXT=12000;
type Node={name:string;attrs:Record<string,string>;children:Node[];text:string};
function xml(buf:Buffer):Node{
 const source=new TextDecoder('utf-8',{fatal:true}).decode(buf);
 const root:Node={name:'',attrs:{},children:[],text:''};const stack=[root];let count=0;
 const p=new SaxesParser({xmlns:false});
 p.on('doctype',()=>{throw new Error('DTD not supported');});
 p.on('error',(e:Error)=>{throw e;});
 p.on('opentag',(tag:any)=>{
  if(++count>50000||stack.length>80)throw new Error('XML complexity limit');
  const n:Node={name:tag.name.split(':').at(-1),attrs:tag.attributes,children:[],text:''};
  stack.at(-1)!.children.push(n);stack.push(n);
 });
 const append=(v:string)=>{stack.at(-1)!.text+=v;};
 p.on('text',append);p.on('cdata',append);p.on('closetag',()=>stack.pop());p.write(source).close();
 if(root.children.length!==1)throw new Error('Invalid XML');
 return root.children[0];
}
function descendants(n:Node,name:string):Node[]{
 const result:Node[]=[];for(const c of n.children){if(c.name===name)result.push(c);else result.push(...descendants(c,name));}return result;
}
const child=(n:Node,name:string)=>n.children.find(c=>c.name===name);
function joinedText(n:Node){return descendants(n,'t').map(t=>t.text).join('');}
function collect(){
 const lines:string[]=[];let chars=0;
 return {add(line:string){const safe=line.replace(/[\u0000-\u001F\u007F-\u009F]/g,' ').trim();if(!safe)return;chars+=safe.length+1;if(chars>MAX_TEXT||lines.length>=500)throw new Error('Extracted text exceeds limit');lines.push(safe);},finish(){if(!lines.length)throw new Error('No extractable text');return lines.join('\n');}};
}
function readArchive(bytes:Buffer):Promise<Map<string,Buffer>>{
 return new Promise((resolve,reject)=>{
  yauzl.fromBuffer(bytes,{lazyEntries:true,validateEntrySizes:true,strictFileNames:true},(err:Error,zip:any)=>{
   if(err)return reject(err);
   const files=new Map<string,Buffer>(),seen=new Set<string>();let count=0,total=0;
   const fail=(e:Error)=>{try{zip.close();}catch{}reject(e);};
   zip.on('error',fail);zip.on('end',()=>resolve(files));
   zip.on('entry',(entry:any)=>{
    const name=entry.fileName;total+=entry.uncompressedSize;
    if(++count>500||total>MAX_ARCHIVE||seen.has(name)||/vbaProject\.bin$/i.test(name)||entry.generalPurposeBitFlag&1){fail(new Error('Unsupported archive'));return;}
    seen.add(name);
    if(!/^(word\/document\.xml|xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml))$/.test(name)){zip.readEntry();return;}
    if(entry.uncompressedSize>MAX_ENTRY){fail(new Error('XML size limit'));return;}
    zip.openReadStream(entry,(e:Error,stream:any)=>{
     if(e){fail(e);return;}
     const chunks:Buffer[]=[];let length=0;
     stream.on('error',fail);stream.on('data',(chunk:Buffer)=>{length+=chunk.length;if(length>MAX_ENTRY){stream.destroy();fail(new Error('XML size limit'));return;}chunks.push(chunk);});
     stream.on('end',()=>{files.set(name,Buffer.concat(chunks));zip.readEntry();});
    });
   });zip.readEntry();
  });
 });
}
function required(files:Map<string,Buffer>,name:string){const b=files.get(name);if(!b)throw new Error('Missing Office component');return xml(b);}
async function office(bytes:Buffer,kind:string){
 const files=await readArchive(bytes);const out=collect();
 if(kind==='docx'){
  const root=required(files,'word/document.xml');
  if(root.name!=='document')throw new Error('Not a Word document');
  let i=0;for(const p of descendants(root,'p')){i++;const t=joinedText(p);if(t.trim())out.add('Paragraph '+i+': '+t);}
 }else{
  const wb=required(files,'xl/workbook.xml'),rels=required(files,'xl/_rels/workbook.xml.rels');
  if(wb.name!=='workbook'||rels.name!=='Relationships')throw new Error('Not a workbook');
  const shared=files.has('xl/sharedStrings.xml')?descendants(required(files,'xl/sharedStrings.xml'),'si').map(joinedText):[];
  const mappings=new Map<string,string>();
  for(const r of descendants(rels,'Relationship')){
   if(!r.attrs.Type?.endsWith('/worksheet')||r.attrs.TargetMode==='External')continue;
   const raw=r.attrs.Target||'';
   const target=raw.startsWith('/')?raw.slice(1):posix.normalize('xl/'+raw);
   if(/^xl\/worksheets\/[^/]+\.xml$/.test(target))mappings.set(r.attrs.Id,target);
  }
  const sheets=descendants(wb,'sheet');
  if(!sheets.length||sheets.length>12)throw new Error('Workbook sheet limit');
  for(const sheet of sheets){
   const key=sheet.attrs['r:id']||Object.entries(sheet.attrs).find(([k])=>k.endsWith(':id'))?.[1];
   const target=key&&mappings.get(key);if(!target)throw new Error('Unsupported worksheet relationship');
   const root=required(files,target);if(root.name!=='worksheet')throw new Error('Invalid sheet');
   for(const row of descendants(root,'row')){
    const values:string[]=[];
    for(const cell of row.children.filter(c=>c.name==='c')){
     const ref=cell.attrs.r;if(!/^[A-Z]{1,3}[1-9][0-9]{0,6}$/.test(ref||''))throw new Error('Invalid cell reference');
     const type=cell.attrs.t,v=child(cell,'v')?.text||'';
     let value=v;
     if(type==='s'){if(!/^\d+$/.test(v)||Number(v)>=shared.length)throw new Error('Invalid shared string');value=shared[Number(v)];}
     else if(type==='inlineStr')value=child(cell,'is')?joinedText(child(cell,'is')!):'';
     else if(type==='b')value=v==='1'?'TRUE':v==='0'?'FALSE':v;
     const formula=child(cell,'f');if(formula)value=value?'[cached formula value] '+value:'[formula without cached value]';
     if(value)values.push(ref+'='+value);
    }
    if(values.length)out.add('Sheet '+JSON.stringify(sheet.attrs.name||'Unnamed')+' row '+(row.attrs.r||'?')+': '+values.join(' | '));
   }
  }
 }
 return out.finish();
}
async function pdf(bytes:Buffer){
 if(bytes.toString('ascii',0,5)!=='%PDF-')throw new Error('Not a PDF');
 // Node 22 supports synchronous require of ESM without top-level await; native
 // dynamic import via a .mjs shim avoids CommonJS transpilation assumptions.
 const load= new Function('specifier','return import(specifier)') as (s:string)=>Promise<any>;
 const pdfjs=await load('pdfjs-dist/legacy/build/pdf.mjs');
 const task=pdfjs.getDocument({data:new Uint8Array(bytes),isEvalSupported:false,useSystemFonts:false,disableFontFace:true,useWorkerFetch:false,disableAutoFetch:true,disableStream:true,stopAtErrors:true});
 try{
  const doc=await task.promise;if(doc.numPages>30)throw new Error('PDF page limit');
  const out=collect();
  for(let i=1;i<=doc.numPages;i++){
   const page=await doc.getPage(i),content=await page.getTextContent();
   let line='';for(const item of content.items){if(typeof item.str!=='string')continue;line+=(line?' ':'')+item.str;if(line.length>MAX_TEXT)throw new Error('PDF text limit');if(item.hasEOL){out.add('Page '+i+': '+line);line='';}}
   if(line.trim())out.add('Page '+i+': '+line);page.cleanup();
  }
  return out.finish();
 }finally{await task.destroy();}
}
(async()=>{const bytes=Buffer.from(workerData.bytes);const kind=workerData.kind;const text=kind==='pdf'?await pdf(bytes):await office(bytes,kind);parentPort!.postMessage({text});})().catch(()=>parentPort!.postMessage({error:true}));
