import {prisma} from '../prisma';

const supported=new Set(['en','fr','es','pt','ar','de','it','tr','ru','hi','ur','bn','id','vi','th','zh','zh-TW','ja','ko']);
export async function viewerContentLanguages(userId?:string):Promise<string[]>{
  if(!userId)return [];
  const settings=await prisma.userSettings.findUnique({where:{userId},select:{contentLanguages:true}});
  return (settings?.contentLanguages??[]).filter(code=>supported.has(code)).sort();
}
/** Conservative local text hints. Never treat an ambiguous script, empty caption, or unknown language as English. */
export function captionLanguageHint(value:unknown):string|null{
  if(typeof value!=='string')return null;
  const text=value.slice(0,1000).replace(/https?:\/\/\S+|[@#]\S+/g,' ').normalize('NFC');
  if((text.match(/\p{L}/gu)??[]).length<8)return null;
  const scripts:[string,RegExp][]=[['ja',/[\p{Script=Hiragana}\p{Script=Katakana}]/u],['ko',/\p{Script=Hangul}/u],['th',/\p{Script=Thai}/u],['bn',/\p{Script=Bengali}/u]];
  const found=scripts.filter(([,regex])=>regex.test(text));
  if(found.length===1)return found[0][0];
  if(found.length>1)return null;
  // Shared scripts do not distinguish languages (e.g. Russian/Ukrainian, Arabic/Urdu, Chinese/Japanese).
  if(/[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u.test(text))return null;
  const tokens=new Set(text.toLowerCase().match(/\p{L}+/gu)??[]);
  const hints:Record<string,string[]>={en:['the','and','with','this','your','are','from'],fr:['les','des','dans','avec','pour','vous','nous'],es:['los','las','del','para','con','que','una'],pt:['não','uma','você','dos','das','pelo','pela'],de:['und','der','die','das','mit','für','nicht'],it:['della','delle','sono','gli','degli','anche','questo'],tr:['bir','için','çok','değil','olan','gibi','ile'],id:['yang','dengan','untuk','tidak','dari','adalah','ini'],vi:['những','chúng','được','không','trong','của','một']};
  const scores=Object.entries(hints).map(([code,words])=>({code,score:words.filter(word=>tokens.has(word)).length})).sort((a,b)=>b.score-a.score);
  return scores[0].score>=3&&scores[0].score>scores[1].score?scores[0].code:null;
}
export function preferenceScore(text:unknown,declared:unknown,languages:readonly string[]):number{
  if(!languages.length)return 0;
  const hint=captionLanguageHint(text);
  if(hint)return languages.includes(hint)?2:0;
  // Creator-declared languages are only a weak fallback, not a content label.
  if(typeof declared!=='string')return 0;
  try{const list:unknown=JSON.parse(declared);return Array.isArray(list)&&list.some(code=>typeof code==='string'&&languages.includes(code))?1:0;}catch{return 0;}
}
export function prioritizeLanguages<T>(items:readonly T[],languages:readonly string[],text:(item:T)=>unknown,declared:(item:T)=>unknown=()=>null):T[]{
  if(!languages.length)return [...items];
  return items.map(item=>({item,score:preferenceScore(text(item),declared(item),languages)})).sort((a,b)=>b.score-a.score).map(row=>row.item);
}
