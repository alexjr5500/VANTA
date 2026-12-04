import {validateResearch,parseResearch,safeSourceUrl,researchConfig,limits,researchReservation} from '../ai/v-ai-research';
jest.mock('../prisma',()=>({prisma:{}}));
const source={type:'url_citation',start_index:0,end_index:5,url:'https://www.example.com/facts',title:'Facts'};
const response=(annotations:any[]=[source])=>({status:'completed',output:[{type:'web_search_call',status:'completed',action:{type:'search'}},{type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:'Fact. More text.',annotations}]}]});
test('public processing confirmation and mode are mandatory',()=>{
 expect(validateResearch({query:'Fact',mode:'search',publicWeb:true})).toEqual({query:'Fact',mode:'search'});
 expect(validateResearch({query:'Fact',mode:'search'})).toBeNull();
 expect(validateResearch({query:'x'.repeat(2001),mode:'deep',publicWeb:true})).toBeNull();
 expect(validateResearch({query:'Fact',mode:'custom',publicWeb:true})).toBeNull();
});
test('provider citation annotations produce inline source markers',()=>{
 const result=parseResearch(response(),1);
 expect(result.sources).toEqual([{url:source.url,title:'Facts'}]);
 expect(result.parts[0]).toEqual({text:'Fact.',citations:[1]});
 expect(result.searchCalls).toBe(1);
});
test('no unsafe links, uncited answer, absent search or excess calls',()=>{
 for(const url of ['javascript:alert(1)','https://user:pass@example.com','https://127.0.0.1','http://host.internal','https://example.com:8080'])expect(safeSourceUrl(url)).toBeNull();
 expect(()=>parseResearch(response([{...source,url:'javascript:alert(1)'}]),1)).toThrow();
 expect(()=>parseResearch(response([]),1)).toThrow();
 const d=response();d.output.unshift(d.output[0]);expect(()=>parseResearch(d,1)).toThrow();
 expect(()=>parseResearch({...response(),status:'incomplete'},1)).toThrow();
});
test('web and deep flags fail closed and reserve estimated search costs',()=>{
 const old={...process.env};
 try{Object.assign(process.env,{VAI_INFERENCE_ENABLED:'true',OPENAI_API_KEY:'test',VAI_OPENAI_MODEL:'chat',VAI_DAILY_REQUEST_CAP:'25',VAI_DAILY_BUDGET_MICROS:'1000000',VAI_MAX_INPUT_USD_PER_MILLION:'2',VAI_MAX_OUTPUT_USD_PER_MILLION:'10',VAI_WEB_ENABLED:'false',VAI_WEB_MODEL:'web',VAI_WEB_INPUT_USD_PER_MILLION:'3',VAI_WEB_OUTPUT_USD_PER_MILLION:'15',VAI_WEB_RESERVATION_MICROS:'100000',VAI_DEEP_RESEARCH_ENABLED:'true',VAI_DEEP_RESEARCH_MODEL:'deep',VAI_DEEP_RESERVATION_MICROS:'300000'});
 expect(researchConfig()).toBeNull();process.env.VAI_WEB_ENABLED='true';const c=researchConfig()!;
 expect(c.deepModel).toBe('deep');expect(limits('deep').calls).toBe(4);expect(researchReservation(c,'search','test')).toBeGreaterThan(100000);expect(researchReservation(c,'deep','test')).toBeGreaterThan(300000);
 }finally{process.env=old;}
});
