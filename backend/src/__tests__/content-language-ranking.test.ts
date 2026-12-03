import {captionLanguageHint,preferenceScore,prioritizeLanguages} from '../services/content-language-ranking';
jest.mock('../prisma',()=>({prisma:{}}));
describe('content language preference ranking',()=>{
  test('recognizes strong caption hints and leaves ambiguous content unknown',()=>{
    expect(captionLanguageHint('Bonjour, nous sommes dans les rues avec vous')).toBe('fr');
    expect(captionLanguageHint('This is the story from your friends and family')).toBe('en');
    expect(captionLanguageHint('今日はとてもいい天気ですね')).toBe('ja');
    expect(captionLanguageHint('hello')).toBeNull();
    expect(captionLanguageHint('https://example.com #hello @someone')).toBeNull();
    expect(captionLanguageHint('مرحبا بكم في هذا المكان الجميل')).toBeNull();
  });
  test('preserves every item and relative order when scores tie',()=>{
    const items=['unknown caption','This is the story from your friends and family','Bonjour, nous sommes dans les rues avec vous','another unknown'];
    expect(prioritizeLanguages(items,['fr'],x=>x)).toEqual([items[2],items[0],items[1],items[3]]);
    expect(prioritizeLanguages(items,[],x=>x)).toEqual(items);
  });
  test('declared languages are weak fallback and never override a known nonmatching caption',()=>{
    expect(preferenceScore('', '["fr"]',['fr'])).toBe(1);
    expect(preferenceScore('This is the story from your friends and family','["fr"]',['fr'])).toBe(0);
    expect(preferenceScore('', 'invalid',['fr'])).toBe(0);
  });
});
