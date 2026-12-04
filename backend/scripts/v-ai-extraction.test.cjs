const {test}=require('node:test');
const assert=require('node:assert/strict');
const {crc32}=require('node:zlib');
const {validateExtraction,extractVAiDocument}=require('../dist/ai/v-ai-extraction');
function zip(entries){
 const local=[],central=[];let offset=0;
 for(const [name,content] of Object.entries(entries)){
  const n=Buffer.from(name),data=Buffer.from(content),crc=crc32(data);
  const a=Buffer.alloc(30);a.writeUInt32LE(0x04034b50);a.writeUInt16LE(20,4);a.writeUInt32LE(crc,14);a.writeUInt32LE(data.length,18);a.writeUInt32LE(data.length,22);a.writeUInt16LE(n.length,26);
  const b=Buffer.alloc(46);b.writeUInt32LE(0x02014b50);b.writeUInt16LE(20,4);b.writeUInt16LE(20,6);b.writeUInt32LE(crc,16);b.writeUInt32LE(data.length,20);b.writeUInt32LE(data.length,24);b.writeUInt16LE(n.length,28);b.writeUInt32LE(offset,42);
  local.push(a,n,data);central.push(b,n);offset+=a.length+n.length+data.length;
 }
 const c=Buffer.concat(central),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(Object.keys(entries).length,8);end.writeUInt16LE(Object.keys(entries).length,10);end.writeUInt32LE(c.length,12);end.writeUInt32LE(offset,16);return Buffer.concat([...local,c,end]);
}
function pdf(){
 const stream='BT /F1 12 Tf 20 100 Td (VANTA PDF fixture) Tj ET';
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>','<< /Length '+stream.length+' >>\nstream\n'+stream+'\nendstream'];
 let body='%PDF-1.4\n';const offsets=[0];objects.forEach((o,i)=>{offsets.push(Buffer.byteLength(body));body+=(i+1)+' 0 obj\n'+o+'\nendobj\n';});
 const xref=Buffer.byteLength(body);body+='xref\n0 '+offsets.length+'\n0000000000 65535 f \n'+offsets.slice(1).map(x=>String(x).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';return Buffer.from(body);
}
const run=(name,bytes)=>{const input=validateExtraction({name,data:bytes.toString('base64')});assert.ok(input);return extractVAiDocument(input,new AbortController().signal);};
test('real PDF worker extracts text and page reference',async()=>assert.match(await run('a.pdf',pdf()),/Page 1:.*VANTA PDF fixture/));
test('real DOCX worker extracts paragraphs without executing embedded data',async()=>assert.equal(await run('a.docx',zip({'word/document.xml':'<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:t>VANTA Word fixture</w:t></w:r></w:p></w:body></w:document>'})),'Paragraph 1: VANTA Word fixture'));
test('real XLSX worker resolves worksheets and cached cell values',async()=>{
 const b=zip({'xl/workbook.xml':'<workbook xmlns:r="urn:r"><sheets><sheet name="Sales" r:id="rId1"/></sheets></workbook>','xl/_rels/workbook.xml.rels':'<Relationships><Relationship Id="rId1" Type="urn:x/worksheet" Target="worksheets/sheet1.xml"/></Relationships>','xl/worksheets/sheet1.xml':'<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Sales</t></is></c><c r="B1"><f>1+2</f><v>3</v></c></row></sheetData></worksheet>'});
 assert.match(await run('a.xlsx',b),/Sheet "Sales" row 1: A1=Sales \| B1=\[cached formula value\] 3/);
});
test('rejects DTDs, macros, malformed input and cancelled work',async()=>{
 await assert.rejects(run('a.docx',zip({'word/document.xml':'<!DOCTYPE document [<!ENTITY x "bad">]><document><p><t>&x;</t></p></document>'})));
 await assert.rejects(run('a.docx',zip({'word/document.xml':'<document><p><t>Safe</t></p></document>','word/vbaProject.bin':'macro'})));
 assert.equal(validateExtraction({name:'a.pdf',data:Buffer.from('bad').toString('base64')}),null);
 const input=validateExtraction({name:'a.pdf',data:pdf().toString('base64')});const c=new AbortController();c.abort();await assert.rejects(extractVAiDocument(input,c.signal));
});
